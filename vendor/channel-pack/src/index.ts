/**
 * Channel Pack —— **只保留华为云 CodeArts 一条渠道**的宿主半身。
 *
 * 本目录原是 Jet（iJetLi）那套多渠渠道包（MIT，出处见 NOTICE.md），
 * 在 dsh-our-free-model 中被吸收并裁剪。本次进一步裁到**只剩 CodeArts**：
 * WorkBuddy / CodeBuddy / LobsterAI / Qoder / Qoder CN / TRAE / Cline / Loomy /
 * Raccoon / MiniMax / ZCode / Gemini / OpenCode 的适配器、登录流程、积分协议、
 * 凭据刷新与本机 OpenAI 网关**全部移除**。
 *
 * 因此本模块现在只做四件事：
 *   1. 注册 `codearts` 的 LLM 适配器（推理；`registerCodeArtsLlm`）；
 *   2. 挂载 CodeArts 账号池 + 登录服务（OAuth / ticket 回退 + refresh_token 续期）；
 *   3. 每 30 分钟静默续期的调度器；
 *   4. 通过 `connection.fetch` 暴露管理 RPC（账号 / 积分 / 模型开关 / 备份 / 用量）。
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Schema from '@deepseek-ai/schemastery'
import { registerCodeArtsLlm, PROVIDER as CODEARTS_PROVIDER } from './llm-adapter.js'
import { CODEARTS_CREDENTIAL_REF, CodeArtsAuth } from './service.js'
import type { CodeArtsCredential } from './types.js'
import { AccountPool } from './account-pool.js'
import { settingsOf, suppressAutoSettingsPage } from './settings-compat.js'
import { registerChannelPackRpc } from './channel-pack-rpc.js'
import { configureDeadModelStore, withDeadModelPruning } from './dead-model-store.js'
import {
  attachTokenLedgerStore,
} from './token-ledger.js'
import { createTokenLedgerStore } from './token-ledger-store.js'
import { createChannelFetch, type ChannelOutlet } from './channel-fetch.js'
import { attachDirectFetch, createDirectFetch, type SignedChannelOutlet } from './direct-fetch.js'

export const name = 'channel-pack'
// `connection` 刻意不列入静态 inject：它只由 Web bundle 提供，headless/CLI
// profile 里并不存在。静态 inject 会让本插件在那些 profile 里永久 pending。
export const inject = ['credentials', 'commands', 'llm']

/**
 * 本插件的配置项。
 *
 * 现在没有任何可配置项（渠道只剩 CodeArts，登录与开关都在页面里），
 * 但仍必须导出**一个合法的 schemastery schema**：`SettingsForms.describe()` 会对
 * 每个注册项调用 `schema.toJSON()`，传入裸对象或函数会让它抛
 * `TypeError: ... .toJSON is not a function`，进而拖垮整个设置页。
 */
export const Config = Schema.object({})

/** 图片附件桥接：把持久化图片读成原始字节供适配器内联。 */
export function makeReadImage(ctx: Context) {
  return async (attachment: unknown): Promise<{ data: Uint8Array; mediaType: string }> => {
    const attachments = ctx.get('attachments') as
      { readImage?: (ref: never) => Promise<{ data: Uint8Array; ref: { mediaType: string } }> } | undefined
    if (attachments?.readImage === undefined) {
      throw new Error(
        'channel-pack: 附件服务（attachments）不可用，无法把图片内联进请求；'
        + '请确认当前 profile 已装载 @deepseek-ai/dsh-attachment-local。',
      )
    }
    const stored = await attachments.readImage(attachment as never)
    return { data: stored.data, mediaType: stored.ref.mediaType }
  }
}

export function apply(ctx: Context, config: { outlet?: SignedChannelOutlet } = {}): void {
  const network = createChannelFetch({ outlet: config.outlet })
  const signedNetwork = createDirectFetch({ outlet: config.outlet })
  const detachSignedNetwork = attachDirectFetch(signedNetwork.fetch)
  ctx.effect(() => () => { detachSignedNetwork(); void signedNetwork.close() })
  ctx.effect(() => () => { void network.close() })
  // 本插件自带设置页，关闭 0.1.7 起由 Config schema 反渲染的自动表单。
  suppressAutoSettingsPage(ctx)

  // 老契约（≤0.1.6）下仍在用的 provider 配置命名空间；只登记 CodeArts。
  const settings = settingsOf(ctx)
  if (settings?.register !== undefined) {
    try {
      settings.register('llm-codearts', Config)
    } catch (error) {
      ctx.logger.warn(`[channel-pack] settings namespace "llm-codearts" 注册失败: ${String(error)}`)
    }
  }

  const service = new CodeArtsAuth(ctx, { fetcher: signedNetwork.fetch })
  const pool = new AccountPool(ctx)

  // 「已失效模型」剔除：注入 ctx 只为把日志接进 DSH logger 并复用同一份 home
  // 解析。必须在任何 registerXxxLlm 之前调用。
  configureDeadModelStore(ctx)

  // ===== Token 账本持久化 =====
  // ⚠️ dispose **必须用返回的 disposer**（不能无条件 detach）：插件 fiber 重启时
  // 新 apply 与旧 fiber 的异步 dispose 交错执行，无条件摘会把新实例刚挂上的
  // 后端摘空 ⇒ 落盘停摆且历史视图恒为空。
  const tokenLedgerStore = createTokenLedgerStore(ctx)
  const detachTokenLedger = attachTokenLedgerStore(tokenLedgerStore)
  ctx.effect(() => () => {
    try {
      tokenLedgerStore.flush()
    } finally {
      detachTokenLedger()
    }
  }, 'token-ledger-persistence')

  // ===== 华为云 CodeArts 服务 =====
  /**
   * 轮询游标：上一次选中的账号 id（空串 = 还没选过，从手动顺序的第一个开始）。
   *
   * 多账号默认行为是「固定用排第一的那个，直到它被限流」—— 其余账号全程闲置。
   * 这里改成**每笔请求换一个账号**（round-robin）：把流量均匀铺开，代价是单个
   * 账号的日额度会更快用完，换来的是多账号总吞吐更稳、不会一个账号撞满
   * 而另一个还满血。
   *
   * ⚠️ 游标只存在本进程内：热重载/重启后从头开始，这是刻意的 —— 持久化一个
   * 「上一笔用的是谁」既没意义（下次启动本来就要重新平衡），又会多一份要迁移的
   * 磁盘状态。
   *
   * ⚠️ 只影响**新请求的起始账号**；请求内部的换号重试仍由适配器的
   * `rateLimitTried` 接管，两条路径互不干扰（它们都基于同一套候选过滤）。
   */
  let rotationCursor = ''
  const codearts = registerCodeArtsLlm(ctx, {
    credentialRef: credentialRef(CODEARTS_CREDENTIAL_REF),
    resolveCredential: async () => {
      const available = await pool.getNextAvailableAccount('codearts', '', rotationCursor)
      if (available) rotationCursor = available.entry.id
      return available?.credential as CodeArtsCredential | undefined
    },
    refresh: async () => {
      // 续期走「轮转到的下一个账号」，与请求选号同一套游标：这样多账号时
      // 不会每次都只续期排第一的那个（早先固定取第一个会让其余账号的
      // refresh_token 一直没人管，最终过期）。
      const available = await pool.getNextAvailableAccount('codearts', '', rotationCursor)
      if (available) {
        rotationCursor = available.entry.id
        await service.refreshAccountCredential(available.entry.credentialRef, pool, available.entry.id)
      }
    },
    fetchRemoteModels: () => service.refreshModels(pool),
    accountPool: pool,
  })

  // ===== 多账号静默续期调度 =====
  const REFRESH_INTERVAL_MS = 30 * 60 * 1000

  async function refreshAllCredentials(): Promise<void> {
    try {
      await service.refreshAll(pool)
    } catch (error) {
      ctx.logger?.warn?.(
        `[channel-pack] codearts 批量续期失败：${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  // 启动时只要账号池非空，就安排首轮续期 + 定期续期。
  //
  // ⚠️ 判据是「**池里有账号**」而不是「有 refreshable 的账号」：后者是上次判定
  // 的快照，可能因一次瞬时失败被永久写成 false，而它存在的意义恰是去修正误标。
  // ⚠️ 仍然**不看 enabled**：停用只影响自动选号，不该让凭据停止续期。
  pool.listAllAccounts().then(accounts => {
    if (accounts.length === 0) return
    void refreshAllCredentials()
    const refreshTimer = setInterval(() => void refreshAllCredentials(), REFRESH_INTERVAL_MS)
    refreshTimer.unref?.()
    ctx.effect(() => () => {
      clearInterval(refreshTimer)
      service.stop()
    }, 'channel-pack: multi-account refresh scheduler')
  }).catch((error: unknown) => {
    ctx.logger?.warn?.(
      `[channel-pack] 多账号续期调度器启动失败（本次会话不会自动续期）：`
      + `${error instanceof Error ? error.message : String(error)}`,
    )
  })

  // ===== Channel Pack RPC 注册 =====
  const pruned = <T extends object>(provider: string, adapter: T): T => {
    try {
      return withDeadModelPruning([provider], adapter)
    } catch (error) {
      ctx.logger.warn(`[channel-pack] ${provider} 的失效模型剔除包装失败，使用原适配器: ${String(error)}`)
      return adapter
    }
  }
  const modelAdapters: Record<string, { listAllModels(): readonly { id: string; name: string }[] }> = {
    [CODEARTS_PROVIDER]: pruned(CODEARTS_PROVIDER, codearts),
  }

  registerChannelPackRpc(ctx, pool, modelAdapters, {
    fetcher: network.fetch,
    codearts: service,
    codeartsFetcher: signedNetwork.fetch,
  })
  ctx.provide('accountPool', pool)
}
