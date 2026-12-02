/**
 * Channel Pack 管理 API —— **只服务华为云 CodeArts 一条渠道**。
 *
 * 使用 DSH 的 `connection.fetch.register()` 模式注册 HTTP POST 端点，
 * 通道名 channel-pack → 路径 /api/channel-pack。
 *
 * 保留的方法：account.list / account.create / account.update / account.delete /
 * account.reorder / account.refresh / account.test / account.reset /
 * account.resetAll / login.poll /
 * credits.status / credits.claimAll / credits.balances /
 * model.list / model.setDisabled / model.setClearDead(clearDead) /
 * model.setDisabledMany / model.setAllDisabled /
 * provider.status / provider.setEnabled / provider.getOrder / provider.setOrder /
 * backup.export / backup.import / backup.status /
 * usage.tokenLedger / usage.tokenLedgerHistory / usage.autoCheckin
 *
 * 其余渠道（WorkBuddy / CodeBuddy / LobsterAI / Qoder / Qoder CN / TRAE / Cline /
 * Loomy / Raccoon / MiniMax / ZCode / Gemini / OpenCode）的实现与端点已随之移除：
 * 本插件现在只做 CodeArts。移除后各 provider 的枚举表（`isSupportedProvider`）
 * 也同步裁到只剩 codearts，未知 provider 一律得 `unsupported provider`。
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { isSupportedProvider } from './channel-pack-store.js'
import { directFetch } from './direct-fetch.js'
import { CodeArtsAuth } from './service.js'
import type {
  CodeArtsCredential,
  ProviderAccountEntry,
  RpcBackupExportResponse,
  RpcBackupImportRequest,
  RpcBackupImportResponse,
  RpcBackupStatusResponse,
  RpcCreditsBalancesResponse,
  RpcCreditsClaimAllRequest,
  RpcCreditsClaimAllResponse,
  RpcCreditsClaimSummary,
  RpcCreditsStatusResponse,
  RpcCreateAccountRequest,
  RpcCreditsStatusRequest,
  RpcDeleteAccountRequest,
  RpcListAccountsRequest,
  RpcModelClearDeadRequest,
  RpcModelClearDeadResponse,
  RpcModelListRequest,
  RpcModelListResponse,
  RpcModelSetAllDisabledRequest,
  RpcModelSetAllDisabledResponse,
  RpcModelSetDisabledManyRequest,
  RpcModelSetDisabledManyResponse,
  RpcModelSetDisabledRequest,
  RpcModelSetDisabledResponse,
  RpcPollLoginRequest,
  RpcGetProviderOrderResponse,
  RpcProviderSetEnabledRequest,
  RpcProviderSetEnabledResponse,
  RpcProviderStatusRequest,
  RpcProviderStatusResponse,
  ProviderStatus,
  RpcRefreshAccountRequest,
  RpcRefreshAccountResponse,
  RpcReorderAccountsRequest,
  RpcResetAccountRequest,
  RpcResetAllRequest,
  RpcResetResponse,
  RpcTestAccountRequest,
  RpcTestAccountResponse,
  RpcUpdateAccountRequest,
  RpcUsageAutoCheckinRequest,
  RpcUsageAutoCheckinResponse,
  RpcUsageTokenLedgerHistoryRequest,
  RpcUsageTokenLedgerHistoryResponse,
  RpcUsageTokenLedgerRequest,
  RpcUsageTokenLedgerResponse,
  RpcSetProviderOrderRequest,
} from './types.js'
import {
  claimCodeArtsDailyCheckin,
  fetchCodeArtsAccountInfoDetailed,
} from './codearts-credits.js'
import type { AccountPool } from './account-pool.js'
import {
  claimUnitOf,
  type CheckinStatus,
  type ClaimOutcome,
  type CreditBalance,
} from './credits.js'
import { clearDeadModels, deadModelIdsFor } from './dead-model-store.js'
import { exportBackup, importBackup } from './backup.js'
import { createAutoCheckin, createAutoCheckinStore } from './auto-checkin.js'
import {
  readTokenLedger,
  readTokenLedgerDayMap,
  readTokenLedgerHistory,
  TOKEN_LEDGER_HISTORY_MAX_DAYS,
} from './token-ledger.js'

/** 本插件唯一保留的渠道 id（CodeArts）。 */
const CODEARTS_PROVIDER_ID = 'codearts'

/** Channel Pack RPC API 路径 */
export const CHANNEL_PACK_API_PATH = '/api/channel-pack'
/** Gateway RPC 端点名（connection.rpc.call 的 endpoint 参数） */
const CHANNEL_PACK_ENDPOINT = 'channel-pack'

/** 生成 8 字符随机短 ID（小写 hex） */
function shortId(): string {
  const buf = new Uint8Array(4)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 解析 CodeArts 凭据 JSON；解析失败返回 undefined。 */
export function parseCodeArtsCredential(raw: string): CodeArtsCredential | undefined {
  try {
    const parsed = JSON.parse(raw) as CodeArtsCredential
    return typeof parsed === 'object' && parsed !== null && typeof parsed.access_key_id === 'string'
      ? parsed
      : undefined
  } catch {
    return undefined
  }
}

/**
 * 一次领取结果的汇总（与客户端的「N 个成功 / N 个失败」行同口径）。
 *
 * 单位处理与全仓一致：`unit` 缺省按「积分」计，只有显式 `'token'` 的渠道
 * 才单列（CodeArts 恒为积分，保留该分支是为了与 `claims` 的类型同源）。
 */
export function computeClaimSummary(outcomes: readonly ClaimOutcome[]): RpcCreditsClaimSummary {
  const summary: RpcCreditsClaimSummary = {
    claimed: 0, totalCredit: 0, alreadyClaimed: 0, inactive: 0, failed: 0, coversToday: 0,
    totalByUnit: { token: 0, credit: 0 },
  }
  for (const outcome of outcomes) {
    switch (outcome.kind) {
      case 'claimed':
        summary.claimed += 1
        summary.totalCredit += outcome.credit
        summary.totalByUnit[claimUnitOf(outcome.unit)] += outcome.credit
        if (outcome.coversToday !== false) summary.coversToday += 1
        break
      case 'already-claimed':
        summary.alreadyClaimed += 1
        if (outcome.coversToday !== false) summary.coversToday += 1
        break
      case 'inactive':
        summary.inactive += 1
        break
      case 'failed':
        summary.failed += 1
        break
      default: {
        // 编译期穷尽性检查：ClaimOutcome 未来新增 kind 时此处会报错。
        const exhaustive: never = outcome
        void exhaustive
        summary.failed += 1
        break
      }
    }
  }
  return summary
}

/**
 * 积分端点的可注入依赖。
 *
 * 抽出这一层是为了让「逐账号处理」能脱离 `ctx.connection.fetch` 注册流程
 * 单独单测：端点内不做任何业务判断，只负责取账号列表并转交下面的纯函数。
 */
export interface CreditsEndpointDeps<
  TCredential = unknown,
  TProduct = unknown,
> {
  /** 解析凭据引用（实现允许抛错，调用方必须把异常算在单个账号头上）。 */
  resolve(ref: CredentialRef): Promise<{ value: string } | undefined>
  /** 执行签到领取。 */
  claim?: (credential: TCredential, product: TProduct, entry: ProviderAccountEntry) => Promise<ClaimOutcome>
  /**
   * 余额查询的**带原因**版本（优先于 `fetchBalance`）。
   */
  fetchBalanceDetailed?: (
    credential: TCredential,
    product: TProduct,
    entry?: ProviderAccountEntry,
  ) => Promise<{ balance: CreditBalance | null; error?: string }>
  /** 单账号异常时的告警出口（不参与控制流）。 */
  warn?: (message: string) => void
}

/**
 * 逐账号执行一键领取（顺序执行，单个账号失败不中断整体）。
 *
 * **包含已停用账号**：签到领取与「是否参与账号池自动选择」无关。
 * 凭据解析位于每个账号自己的 try 之内，异常只让该账号记为 failed。
 */
export async function collectClaimResults<TCredential = unknown, TProduct = unknown>(
  accounts: readonly ProviderAccountEntry[],
  product: TProduct,
  deps: CreditsEndpointDeps<TCredential, TProduct>,
): Promise<RpcCreditsClaimAllResponse> {
  const claim = deps.claim ?? (async () => { throw new Error('该渠道未提供签到领取') })
  const results: RpcCreditsClaimAllResponse['results'] = []
  const outcomes: ClaimOutcome[] = []
  for (const entry of accounts) {
    let outcome: ClaimOutcome
    try {
      const resolved = await deps.resolve(credentialRef(entry.credentialRef))
      if (resolved === undefined) {
        outcome = { kind: 'failed', code: -1, message: '凭据未配置' }
      } else {
        const credential = JSON.parse(resolved.value) as TCredential
        outcome = await claim(credential, product, entry)
      }
    } catch (error) {
      deps.warn?.(`[channel-pack] credits.claimAll 账号 ${entry.id} 失败: ${String(error)}`)
      outcome = {
        kind: 'failed', code: -1,
        message: error instanceof Error ? error.message : String(error),
      }
    }
    outcomes.push(outcome)
    results.push({ accountId: entry.id, nickname: entry.nickname, outcome })
  }
  return { results, summary: computeClaimSummary(outcomes) }
}

/**
 * 逐账号收集积分余额（顺序执行，避免并发触发风控）。
 *
 * 与其它收集器不同：**这里保留失败原因**。余额查不到时用户最需要知道「为什么」，
 * 降级成 null 会让账号卡片显示成空白或 0 分，反而误导。
 */
export async function collectCreditBalances<TCredential = unknown, TProduct = unknown>(
  accounts: readonly ProviderAccountEntry[],
  product: TProduct,
  deps: CreditsEndpointDeps<TCredential, TProduct>,
): Promise<RpcCreditsBalancesResponse['accounts']> {
  const fetchDetailed = deps.fetchBalanceDetailed
  const results: RpcCreditsBalancesResponse['accounts'] = []
  for (const entry of accounts) {
    let balance: CreditBalance | null = null
    let error: string | undefined
    try {
      const resolved = await deps.resolve(credentialRef(entry.credentialRef))
      if (resolved === undefined) {
        error = '凭据未配置'
      } else if (fetchDetailed !== undefined) {
        const credential = JSON.parse(resolved.value) as TCredential
        const detailed = await fetchDetailed(credential, product, entry)
        balance = detailed.balance
        error = detailed.error
        if (balance === null && error === undefined) error = '余额查询失败'
      } else {
        error = '余额查询失败'
      }
    } catch (caught) {
      deps.warn?.(`[channel-pack] credits.balances 账号 ${entry.id} 失败: ${String(caught)}`)
      error = caught instanceof Error ? caught.message : String(caught)
      balance = null
    }
    results.push({
      accountId: entry.id,
      nickname: entry.nickname,
      balance,
      ...error === undefined ? {} : { error },
    })
  }
  return results
}

/** `ctx.llm` 上本模块实际用到的部分。 */
type LlmServiceLike = {
  listModels(provider: string): Promise<Array<{ id: string; name: string }>>
  emitAdaptersUpdated?: () => void
}

function llmServiceOf(ctx: Context): LlmServiceLike | undefined {
  const direct = (ctx as unknown as { llm?: LlmServiceLike }).llm
  if (direct !== undefined && direct !== null) return direct
  return ctx.get('llm') as LlmServiceLike | undefined
}

/**
 * 广播「模型目录可能已变化」。
 *
 * ⚠️ 改黑名单后必须调用，否则「关闭后选择器里仍能看到该模型，重启后才消失」——
 * 客户端把 modelCatalog 缓存在 `status === 'ready'` 即短路的 store 里，
 * 只在 `llm/adapters-updated` 等转发事件上失效。
 */
function broadcastCatalogChanged(ctx: Context): void {
  const read = (target: Context | undefined) => {
    if (target == null) return undefined
    try { return llmServiceOf(target) } catch { return undefined }
  }
  const root = (ctx as Context & { root?: Context }).root
  const llm = read(ctx) ?? (root != null && root !== ctx ? read(root) : undefined)
  try {
    llm?.emitAdaptersUpdated?.()
  } catch (error) {
    ctx.logger?.warn?.(`[channel-pack] 通知模型目录刷新失败：${String(error)}`)
  }
  try {
    ctx.emit('llm/adapters-updated')
  } catch (error) {
    ctx.logger?.warn?.(`[channel-pack] 广播模型目录变更事件失败：${String(error)}`)
  }
}

/**
 * 取某 provider 的**全量模型 id**（不套黑名单），供「关闭全部」与「关闭供应商」共用。
 */
async function fullCatalogIds(
  ctx: Context,
  modelAdapters: Readonly<Record<string, ModelCatalogSource>> | undefined,
  provider: string,
): Promise<{ ids: string[] } | { error: string }> {
  const all = modelAdapters?.[provider]?.listAllModels()
  if (all !== undefined) return { ids: all.map((model) => model.id) }
  const llm = llmServiceOf(ctx)
  if (llm === undefined) return { error: 'llm 服务不可用' }
  try {
    return { ids: (await llm.listModels(provider)).map((model) => model.id) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { error: `读取模型列表失败：${reason}` }
  }
}

/** RPC 的可选配置。 */
export interface ChannelPackRpcConfig {
  /**
   * 渠道出网实现（`src/index.ts` 里的 `network.fetch`）。
   *
   * ⚠️ 余额这类**面板触发的附属查询**必须走它，不能回落到全局裸 fetch：
   * 裸 fetch 不经过插件出口代理，症状正是「登录/续期/推理都正常，
   * 只有配额查询报 fetch failed」。
   */
  fetcher?: typeof fetch
  codearts?: CodeArtsAuth
  /** 本插件实例的 CodeArts 签名传输；旧调用省略时沿用 directFetch。 */
  codeartsFetcher?: typeof fetch
}

/** 「显示列表」所需的最小适配器接口：能给出**不套用户黑名单**的完整目录。 */
export interface ModelCatalogSource {
  listAllModels(): readonly { id: string; name: string; isFree?: boolean }[]
}

/**
 * 注册 Channel Pack 管理 API 端点。
 *
 * `connection` 服务只存在于 Web bundle；这里用**惰性注入**而非插件级静态
 * `inject`，因此在 headless / CLI profile 下本模块正常加载、只是不注册端点，
 * 而不是把整个插件树卡在 pending。
 */
export function registerChannelPackRpc(
  ctx: Context,
  pool: AccountPool,
  modelAdapters: Readonly<Record<string, ModelCatalogSource>> | undefined,
  config: ChannelPackRpcConfig = {},
): void {
  ctx.inject(['connection'], (connectionCtx) => {
    registerChannelPackEndpoints(connectionCtx as Context, pool, modelAdapters, config)
  })
}

/** 注册 Channel Pack 管理 API 端点。使用 ctx.connection.fetch.register() 注册 HTTP POST 端点。 */
function registerChannelPackEndpoints(
  ctx: Context,
  pool: AccountPool,
  modelAdapters: Readonly<Record<string, ModelCatalogSource>> | undefined,
  config: ChannelPackRpcConfig,
): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const connection = (ctx as any).connection ?? ctx.get('connection')
  if (!connection || typeof connection.fetch?.register !== 'function') {
    ctx.logger.warn('[channel-pack] connection.fetch not available, RPC endpoints not registered')
    return
  }

  const signedFetcher: typeof fetch = (input, init) => (config.codeartsFetcher ?? directFetch)(input, init)

  /**
   * 登录后台失败的终态（账号占位条目会被清掉，所以不能再靠 account.list
   * 判断失败）。短暂保留失败原因，让前端下一次 login.poll 能收到可读反馈，
   * 而不是继续等待十分钟直到超时。
   */
  const pendingLoginFailures = new Map<string, string>()

  /**
   * 「每日首次启动自动签到」（独立文档 `auto-checkin.json`）。
   *
   * 判据交给下面的 `claim`：`credits.claimAll` 对不支持的渠道会**不发上游请求**
   * 就返回明确错误，本执行体把它计为「跳过」。
   */
  const autoCheckin = createAutoCheckin({
    store: createAutoCheckinStore(ctx),
    listProviderIds: async () => {
      const accounts = await pool.listAllAccounts()
      return [...new Set(accounts.filter((entry) => isSupportedProvider(entry.provider)).map((entry) => entry.provider))].sort()
    },
    claim: (provider) => handleMethod('credits.claimAll', { provider }) as never,
    warn: (message) => ctx.logger?.warn?.(message),
  })
  autoCheckin.start()
  // ⚠️ `ctx.effect` 必须**可选调用**：大量单测的 ctx 桩是最小化的（没有 effect）。
  ctx.effect?.(() => () => autoCheckin.stop(), 'channel-pack: auto checkin')

  connection.fetch.register({
    path: CHANNEL_PACK_API_PATH,
    methods: ['POST'],
    requestBody: 'buffered' as const,
    async fetch(request: Request): Promise<Response> {
      if (request.method !== 'POST') {
        return new Response('method not allowed', { status: 405 })
      }
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
      if (contentType !== 'application/json') {
        return new Response('content type must be application/json', { status: 415 })
      }

      let message: Record<string, unknown>
      try {
        message = await request.json() as Record<string, unknown>
      } catch {
        return new Response('body is not JSON', { status: 400 })
      }

      const rpcId = typeof message.rpcId === 'string' ? message.rpcId : 'invalid-request'
      const call = message.payload as Record<string, unknown> | undefined
      if (
        message.type !== 'client-request' || typeof message.rpcId !== 'string'
        || message.method !== CHANNEL_PACK_ENDPOINT
        || !call || typeof call.method !== 'string'
        || !Object.prototype.hasOwnProperty.call(call, 'payload')
      ) {
        return reply(rpcId, { ok: false, error: { code: 'gateway/bad-request', message: 'Invalid Channel Pack management request.' } })
      }

      try {
        const result = await handleMethod(call.method as string, call.payload)
        return reply(rpcId, result)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`[channel-pack] ${String(call.method)} failed: ${message}`)
        return reply(rpcId, {
          ok: false,
          error: { code: 'channel-pack/handler-failed', message },
        })
      }
    },
  })

  // ── 方法分派 ────────────────────────────────────────────────────────────────

  async function handleMethod(method: string, payload: unknown): Promise<unknown> {
    // 退役 provider 或历史账号 id 一律拒绝调用，但不删除数据。
    const request = payload !== null && typeof payload === 'object'
      ? payload as Record<string, unknown> : undefined
    const account = typeof request?.accountId === 'string' ? pool.findAccount(request.accountId) : undefined
    if ((request?.provider !== undefined && !isSupportedProvider(request.provider))
      || (account !== undefined && !isSupportedProvider(account.provider))) {
      return { ok: false, error: { code: 'provider-unsupported', message: '不支持此渠道。' } }
    }

    switch (method) {
      case 'account.list': {
        const req = payload as RpcListAccountsRequest
        const accounts = await pool.listAccounts(req.provider)
        return { ok: true, value: { accounts } }
      }

      case 'account.create': {
        const req = payload as RpcCreateAccountRequest
        const { provider } = req
        if (provider !== CODEARTS_PROVIDER_ID) {
          return { ok: false, error: { code: 'bad-request', message: `unsupported provider: ${provider}` } }
        }
        const id = `${provider}-${shortId()}`
        const suffix = shortId().toUpperCase()
        const refName = `${provider.toUpperCase()}_ACCOUNT_${suffix}`
        const codeartsInstance = config.codearts ?? new CodeArtsAuth(ctx)
        const started = await codeartsInstance.startLogin({ refName })
        await pool.addAccount({
          id,
          provider: CODEARTS_PROVIDER_ID,
          nickname: id,
          enabled: true,
          credentialRef: refName,
          refreshable: false,
          createdAt: Date.now(),
        })
        started.result.then(async (loginResult) => {
          const credential = parseCodeArtsCredential(loginResult.access)
          await pool.updateAccount(id, {
            nickname: credential?.user_name !== undefined && credential.user_name.length > 0
              ? credential.user_name
              : id,
            expiresAt: credential?.expires_at !== undefined
              ? (Number.isNaN(Date.parse(credential.expires_at)) ? undefined : Date.parse(credential.expires_at))
              : undefined,
            refreshable: Boolean(credential?.refresh_token),
          })
        }).catch((error: unknown) => {
          ctx.logger.warn(`[channel-pack] background codearts login failed for ${id}: ${String(error)}`)
          void pool.removeAccount(id).catch(() => {})
        })
        return { ok: true, value: { accountId: id, loginUrl: started.loginUrl } }
      }

      case 'account.update': {
        const req = payload as RpcUpdateAccountRequest
        await pool.updateAccount(req.accountId, req.patch)
        return { ok: true, value: undefined }
      }

      case 'account.delete': {
        const req = payload as RpcDeleteAccountRequest
        await pool.removeAccount(req.accountId)
        pendingLoginFailures.delete(req.accountId)
        return { ok: true, value: undefined }
      }

      // 拖拽排序：重写该 provider 账号在池中的顺序。
      // 该顺序是自动选号与限流换号的候选优先级，因此不是纯 UI 操作。
      case 'account.reorder': {
        const req = payload as RpcReorderAccountsRequest
        if (typeof req.provider !== 'string' || req.provider.length === 0) {
          return { ok: false, error: { code: 'bad-request', message: 'provider 必填' } }
        }
        if (!Array.isArray(req.orderedIds) || req.orderedIds.some(id => typeof id !== 'string')) {
          return { ok: false, error: { code: 'bad-request', message: 'orderedIds 必须是字符串数组' } }
        }
        try {
          await pool.reorderAccounts(req.provider, req.orderedIds)
        } catch (error) {
          return {
            ok: false,
            error: {
              code: 'bad-request',
              message: error instanceof Error ? error.message : String(error),
            },
          }
        }
        return { ok: true, value: undefined }
      }

      case 'account.refresh': {
        const req = payload as RpcRefreshAccountRequest
        try {
          const accounts = await pool.listAllAccounts()
          const entry = accounts.find((a) => a.id === req.accountId)
          if (!entry) throw new Error(`Account ${req.accountId} not found`)
          if (entry.provider !== CODEARTS_PROVIDER_ID) {
            throw new Error(`Unknown provider: ${entry.provider}`)
          }
          const codeartsInstance = config.codearts ?? new CodeArtsAuth(ctx)
          await codeartsInstance.refreshAccountCredential(entry.credentialRef, pool, entry.id)
          const value: RpcRefreshAccountResponse = { success: true }
          return { ok: true, value }
        } catch (error) {
          // ⚠️ **失败必须回 `ok: false`**，不得包成 `ok:true + value.success:false`：
          // 客户端只认 ok 字段，包成成功会让「续期失败」显示成「已刷新」。
          const message = error instanceof Error ? error.message : String(error)
          ctx.logger.warn(`[channel-pack] account.refresh 失败：${message}`)
          return { ok: false, error: { code: 'bad-request', message } }
        }
      }

      case 'login.poll': {
        const req = payload as RpcPollLoginRequest
        const failure = pendingLoginFailures.get(req.accountId)
        if (failure !== undefined) {
          pendingLoginFailures.delete(req.accountId)
          return { ok: true, value: { done: true, success: false, error: failure } }
        }
        const accounts = await pool.listAllAccounts()
        const entry = accounts.find((a) => a.id === req.accountId)
        if (!entry) return { ok: true, value: { done: false } }
        // 检查凭据是否已实际写入（占位条目没有凭据）。
        const ref = credentialRef(entry.credentialRef)
        const resolved = await ctx.credentials.resolve(ref)
        if (!resolved) return { ok: true, value: { done: false } }
        return { ok: true, value: { done: true, success: true } }
      }

      // ── 限流标记：测试（**无条件**发一次真实请求）──
      case 'account.test': {
        const req = payload as RpcTestAccountRequest
        const accountId = req.accountId
        if (typeof accountId !== 'string' || accountId === '') {
          return { ok: false, error: { code: 'bad-request', message: '缺少 accountId' } }
        }
        const entry = pool.findAccount(accountId)
        if (entry === undefined) {
          return { ok: false, error: { code: 'bad-request', message: `账号 ${accountId} 不存在` } }
        }
        if (entry.provider !== CODEARTS_PROVIDER_ID) {
          return { ok: false, error: { code: 'bad-request', message: `unsupported provider: ${entry.provider}` } }
        }
        // 用一次只读的账户信息查询判定凭据是否可用：它同时验证 AK/SK 签名、
        // 临时凭据是否过期与账号是否仍是积分计费账户 —— 三者任一失败，
        // 真正发消息时都会失败，比「发一条假对话」更省额度也更快。
        const resolved = await ctx.credentials.resolve(credentialRef(entry.credentialRef))
        if (!resolved) {
          return { ok: false, error: { code: 'bad-request', message: '凭据未配置' } }
        }
        const credential = JSON.parse(resolved.value) as CodeArtsCredential
        const started = Date.now()
        const result = await fetchCodeArtsAccountInfoDetailed(credential, signedFetcher)
        const ms = Date.now() - started
        if (!result.ok) {
          const value: RpcTestAccountResponse = {
            accountId, modelId: '', ok: false, message: result.message, ms,
          }
          return { ok: true, value }
        }
        const value: RpcTestAccountResponse = {
          accountId,
          modelId: '',
          ok: true,
          ms,
          ...result.info.isCreditPackage
            ? {}
            : { message: result.info.isTokenPackage ? 'Token 计费账户（无积分）' : '非积分计费账户（无积分）' },
        }
        return { ok: true, value }
      }

      // ── 限流标记：重置（不发请求，直接清除）──
      case 'account.reset': {
        const req = payload as RpcResetAccountRequest
        const cleared = await pool.clearModelRateLimits(req.accountId)
        const value: RpcResetResponse = { clearedCount: cleared, accountCount: cleared > 0 ? 1 : 0 }
        return { ok: true, value }
      }

      case 'account.resetAll': {
        const req = payload as RpcResetAllRequest
        const accounts = pool.listAccountsByProvider(req.provider)
        let clearedCount = 0
        let accountCount = 0
        for (const entry of accounts) {
          const cleared = await pool.clearModelRateLimits(entry.id)
          clearedCount += cleared
          if (cleared > 0) accountCount += 1
        }
        const value: RpcResetResponse = { clearedCount, accountCount }
        return { ok: true, value }
      }

      // ── 每日签到（积分领取）──
      case 'credits.status': {
        const req = payload as RpcCreditsStatusRequest
        if (req.provider !== CODEARTS_PROVIDER_ID) {
          return { ok: false, error: { code: 'bad-request', message: `unsupported provider: ${req.provider}` } }
        }
        // CodeArts 没有独立的「签到状态」端点（活动状态随领取接口一起返回），
        // 故如实返回 null，而不是臆造一份状态对象。
        const accounts = await pool.listAccounts(req.provider)
        return {
          ok: true,
          value: {
            accounts: accounts.map((entry) => ({ accountId: entry.id, nickname: entry.nickname, status: null as CheckinStatus | null })),
          } satisfies RpcCreditsStatusResponse,
        }
      }

      // 一键领取：逐账号顺序执行（并发易触发风控），单个账号失败不中断整体。
      case 'credits.claimAll': {
        const req = payload as RpcCreditsClaimAllRequest
        if (req.provider !== CODEARTS_PROVIDER_ID) {
          return { ok: false, error: { code: 'bad-request', message: `unsupported provider: ${req.provider}` } }
        }
        const accounts = await pool.listAccounts(req.provider)
        const value = await collectClaimResults<CodeArtsCredential, undefined>(accounts, undefined, {
          resolve: (ref) => ctx.credentials.resolve(ref),
          claim: (credential) => claimCodeArtsDailyCheckin(credential, signedFetcher),
          warn: (msg) => ctx.logger?.warn?.(msg),
        })
        return { ok: true, value: value satisfies RpcCreditsClaimAllResponse }
      }

      // 积分余额（Credits Balance）：逐账号顺序查询。
      case 'credits.balances': {
        const req = payload as { provider?: string }
        if (req.provider !== CODEARTS_PROVIDER_ID) {
          return { ok: false, error: { code: 'bad-request', message: `unsupported provider: ${String(req.provider)}` } }
        }
        const accounts = await pool.listAccounts(CODEARTS_PROVIDER_ID)
        const codeartsInstance = config.codearts ?? new CodeArtsAuth(ctx)
        const values = await collectCreditBalances<CodeArtsCredential, undefined>(accounts, undefined, {
          resolve: (ref) => ctx.credentials.resolve(ref),
          fetchBalanceDetailed: async (credential, _product, entry) => {
            let currentCred = credential
            const expiresMs = currentCred.expires_at ? Date.parse(currentCred.expires_at) : NaN
            // 如果凭据已进入过期窗口，查余额前先尝试静默续期一次，避免向 APIG 发送无效 AK
            if (Number.isFinite(expiresMs) && expiresMs - Date.now() <= 0 && entry?.credentialRef) {
              try {
                await codeartsInstance.refreshAccountCredential(entry.credentialRef, pool, entry.id)
                const updated = await ctx.credentials.resolve(credentialRef(entry.credentialRef))
                if (updated?.value) currentCred = JSON.parse(updated.value) as CodeArtsCredential
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e)
                if (msg.includes('refresh token') || msg.includes('重新登录') || msg.includes('STS5.1806')) {
                  return { balance: null, error: '临时凭据已过期且无法自动续期，请重新登录该账号' }
                }
              }
            }
            let result = await fetchCodeArtsAccountInfoDetailed(currentCred, signedFetcher)
            // 若首轮遇到 401 鉴权失败，尝试续期重试一次
            if (!result.ok && result.message.includes('HTTP 401') && entry?.credentialRef) {
              try {
                await codeartsInstance.refreshAccountCredential(entry.credentialRef, pool, entry.id)
                const updated = await ctx.credentials.resolve(credentialRef(entry.credentialRef))
                if (updated?.value) {
                  currentCred = JSON.parse(updated.value) as CodeArtsCredential
                  result = await fetchCodeArtsAccountInfoDetailed(currentCred, signedFetcher)
                }
              } catch { /* 续期失败按下面的 !result.ok 如实回报 */ }
            }
            if (!result.ok) return { balance: null, error: `账户信息查询失败：${result.message}` }
            const info = result.info
            if (!info.isCreditPackage) {
              return {
                balance: null,
                error: info.isTokenPackage
                  ? 'Token 计费账户，无积分余额'
                  : '非积分计费账户，无积分余额',
              }
            }
            if (info.credit === undefined) return { balance: null, error: '未返回积分数据' }
            return { balance: info.credit }
          },
          warn: (msg) => ctx.logger?.warn?.(msg),
        })
        return { ok: true, value: { accounts: values } satisfies RpcCreditsBalancesResponse }
      }

      // ── 模型目录与开关 ────────────────────────────────────────────────────────
      case 'model.list': {
        const req = payload as RpcModelListRequest
        const llm = llmServiceOf(ctx)
        if (llm === undefined) {
          return { ok: false, error: { code: 'bad-request', message: 'llm 服务不可用' } }
        }
        let models: Array<{ id: string; name: string }>
        try {
          models = await llm.listModels(req.provider)
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          return { ok: false, error: { code: 'bad-request', message: `读取模型列表失败：${reason}` } }
        }
        const disabledMap = pool.listDisabledModels(req.provider)
        // ⚠️ `llm.listModels()` 返回的目录**已被适配器过滤掉黑名单**，若直接回填
        // disabled 就形成闭环矛盾：被关闭的模型连同开关一起从设置页消失，
        // 用户再也无法重新打开。故优先用适配器提供的 `listAllModels()`（未过滤、
        // 且带最终展示名）。
        const catalogSource = modelAdapters?.[req.provider]
        const all = catalogSource?.listAllModels()
        let catalog: Array<{ id: string; name: string; isFree?: boolean }>
        if (all !== undefined) {
          catalog = [...all]
          const known = new Set(catalog.map((model) => model.id))
          for (const id of Object.keys(disabledMap)) {
            if (disabledMap[id] === true && !known.has(id)) catalog.push({ id, name: id })
          }
        } else {
          const listedIds = new Set(models.map((model) => model.id))
          const filteredOut = Object.keys(disabledMap)
            .filter((id) => disabledMap[id] === true && !listedIds.has(id))
          catalog = [
            ...models.map((model) => ({ id: model.id, name: model.name })),
            ...filteredOut.map((id) => ({ id, name: id })),
          ]
        }
        // ⚠️ 「已失效模型」必须**显式列出且可恢复**：withDeadModelPruning 会把它从
        // listModels / listAllModels 两侧剔除，两条补回路径都救不回它 —— 那会让
        // 模型从设置页彻底消失、用户永远无法自行恢复。
        const dead = deadModelIdsFor(req.provider)
        if (dead.size > 0) {
          const known = new Set(catalog.map((model) => model.id))
          for (const id of dead) {
            if (!known.has(id)) catalog.push({ id, name: id })
          }
        }
        const value: RpcModelListResponse = {
          models: catalog.map((model) => ({
            id: model.id,
            name: model.name,
            disabled: disabledMap[model.id] === true,
            dead: dead.has(model.id),
            ...model.isFree === undefined ? {} : { isFree: model.isFree },
          })),
        }
        return { ok: true, value }
      }

      // 打开/关闭某个模型。写入后**不重建适配器**：适配器的 listModels 每次都直接
      // 读账号池的黑名单，因此下一次调用即返回新目录；但必须广播，否则界面不刷新。
      case 'model.setDisabled': {
        const req = payload as RpcModelSetDisabledRequest
        if (typeof req.provider !== 'string' || typeof req.modelId !== 'string' || req.modelId.length === 0) {
          return { ok: false, error: { code: 'bad-request', message: 'provider 与 modelId 必填' } }
        }
        await pool.setModelDisabled(req.provider, req.modelId, req.disabled === true)
        ctx.logger.info(
          `[channel-pack] ${req.disabled === true ? '关闭' : '打开'}模型 ${req.provider}/${req.modelId}`,
        )
        broadcastCatalogChanged(ctx)
        const value: RpcModelSetDisabledResponse = {
          provider: req.provider,
          disabledModels: pool.listDisabledModels(req.provider),
        }
        return { ok: true, value }
      }

      /**
       * 把模型从「已失效」表里移除，让它重新出现在目录中。
       *
       * ⚠️ **不动黑名单**：disabledModels 是用户主动选择，失效表是系统推断，
       * 两者必须分开清除 —— 否则「重新显示」会顺带打开用户特意关着的模型。
       */
      case 'model.clearDead': {
        const req = payload as RpcModelClearDeadRequest
        if (typeof req.provider !== 'string' || req.provider.length === 0) {
          return { ok: false, error: { code: 'bad-request', message: 'provider 必填' } }
        }
        if (req.modelId !== undefined && (typeof req.modelId !== 'string' || req.modelId.length === 0)) {
          return {
            ok: false,
            error: { code: 'bad-request', message: 'modelId 必须是非空字符串，或省略以恢复全部' },
          }
        }
        const removed = clearDeadModels(req.provider, req.modelId)
        broadcastCatalogChanged(ctx)
        ctx.logger.info(
          `[channel-pack] 恢复 ${removed} 个失效模型：${req.provider}`
          + `${req.modelId === undefined ? '' : `/${req.modelId}`}`,
        )
        const value: RpcModelClearDeadResponse = {
          provider: req.provider,
          deadModels: [...deadModelIdsFor(req.provider)],
        }
        return { ok: true, value }
      }

      // 批量打开/关闭**指定的一批**模型（模型列表里「按分组」的本组全开 / 本组全关）。
      case 'model.setDisabledMany': {
        const req = payload as RpcModelSetDisabledManyRequest
        if (
          typeof req.provider !== 'string' || req.provider.length === 0
          || !Array.isArray(req.modelIds)
          || typeof req.disabled !== 'boolean'
        ) {
          return {
            ok: false,
            error: { code: 'bad-request', message: 'provider、modelIds（数组）与 disabled（布尔）必填' },
          }
        }
        const ids = [...new Set(req.modelIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        if (ids.length === 0) {
          return { ok: false, error: { code: 'bad-request', message: 'modelIds 不能为空' } }
        }
        if (req.disabled) await pool.setModelsDisabled(req.provider, ids)
        else await pool.clearModelsDisabled(req.provider, ids)
        ctx.logger.info(
          `[channel-pack] ${req.disabled ? '关闭' : '打开'} ${req.provider} 的 ${ids.length} 个模型（按分组）`,
        )
        broadcastCatalogChanged(ctx)
        const value: RpcModelSetDisabledManyResponse = {
          provider: req.provider,
          disabledModels: pool.listDisabledModels(req.provider),
        }
        return { ok: true, value }
      }

      /**
       * 批量打开/关闭某 provider 的全部模型（「打开全部 / 关闭全部」）。
       *
       * 两个方向的语义**刻意不对称**：
       * - `disabled: true`：按**当前目录**逐项加入黑名单（需读目录，失败不落盘）；
       * - `disabled: false`：直接清空该 provider 的黑名单，**不读目录** ——
       *   这样「曾被关闭、后来从服务端目录里下线」的历史遗留键才能被清掉。
       */
      case 'model.setAllDisabled': {
        const req = payload as RpcModelSetAllDisabledRequest
        // ⚠️ `disabled` **不做默认值猜测**：缺失或非布尔一律拒绝。
        if (typeof req.provider !== 'string' || typeof req.disabled !== 'boolean') {
          return {
            ok: false,
            error: { code: 'bad-request', message: 'provider 与 disabled（布尔）必填' },
          }
        }
        if (req.disabled) {
          const catalog = await fullCatalogIds(ctx, modelAdapters, req.provider)
          if ('error' in catalog) {
            return { ok: false, error: { code: 'bad-request', message: catalog.error } }
          }
          await pool.setModelsDisabled(req.provider, catalog.ids)
          ctx.logger.info(`[channel-pack] 关闭 ${req.provider} 的全部 ${catalog.ids.length} 个模型`)
        } else {
          await pool.clearDisabledModels(req.provider)
          ctx.logger.info(`[channel-pack] 打开 ${req.provider} 的全部模型`)
        }
        broadcastCatalogChanged(ctx)
        const value: RpcModelSetAllDisabledResponse = {
          provider: req.provider,
          disabledModels: pool.listDisabledModels(req.provider),
        }
        return { ok: true, value }
      }

      /**
       * 读取多个供应商的汇总状态（左侧导航分组 + 一键开关据此渲染）。
       *
       * **全程只用同步的内存副本**，不产生任何网络请求。
       * ⚠️ 不得改用 `pool.listAccounts()` —— 那个方法会对每个账号调
       * `credentials.describe()`（异步 IO），明显拖慢设置页首屏。
       */
      case 'provider.status': {
        const req = payload as RpcProviderStatusRequest
        if (!Array.isArray(req.providers) || req.providers.some((id) => typeof id !== 'string')) {
          return { ok: false, error: { code: 'bad-request', message: 'providers 必须是字符串数组' } }
        }
        const statuses: Record<string, ProviderStatus> = {}
        for (const provider of req.providers) {
          if (provider.length === 0 || !isSupportedProvider(provider)) continue
          const catalog = modelAdapters?.[provider]?.listAllModels()
          const total = catalog?.length ?? 0
          const disabledMap = pool.listDisabledModels(provider)
          let disabled = 0
          if (catalog !== undefined) {
            for (const model of catalog) {
              if (disabledMap[model.id] === true) disabled++
            }
          }
          const entries = pool.listAccountsByProvider(provider)
          statuses[provider] = {
            models: { total, disabled },
            accounts: {
              total: entries.length,
              enabled: entries.filter((entry) => entry.enabled !== false).length,
            },
            closed: total > 0 && disabled === total,
          }
        }
        const value: RpcProviderStatusResponse = { statuses }
        return { ok: true, value }
      }

      /**
       * 供应商级一键开关。
       *
       * - `enabled: false`（关闭）= **关闭它的全部模型** + **停用它的全部账号**；
       * - `enabled: true`（打开）= 清空它的模型黑名单 + 启用它的全部账号。
       *
       * ⚠️ 关闭方向必须先关模型、再停账号：判据是「模型是否全关」，
       * 这样即使随后停账号失败，状态判定依然自洽。
       * ⚠️ 「不关闭模型就不关闭供应商」：读不到目录时**整个操作失败**，不落盘。
       */
      case 'provider.setEnabled': {
        const req = payload as RpcProviderSetEnabledRequest
        if (typeof req.provider !== 'string' || typeof req.enabled !== 'boolean') {
          return { ok: false, error: { code: 'bad-request', message: 'provider 与 enabled（布尔）必填' } }
        }
        let models = 0
        let accounts = 0
        if (req.enabled) {
          models = Object.keys(pool.listDisabledModels(req.provider)).length
          await pool.clearDisabledModels(req.provider)
          accounts = await pool.setAccountsEnabled(req.provider, true)
        } else {
          const catalog = await fullCatalogIds(ctx, modelAdapters, req.provider)
          if ('error' in catalog) {
            return { ok: false, error: { code: 'bad-request', message: catalog.error } }
          }
          models = catalog.ids.length
          await pool.setModelsDisabled(req.provider, catalog.ids)
          accounts = await pool.setAccountsEnabled(req.provider, false)
        }
        broadcastCatalogChanged(ctx)
        const value: RpcProviderSetEnabledResponse = { provider: req.provider, enabled: req.enabled, models, accounts }
        return { ok: true, value }
      }

      case 'provider.getOrder': {
        const value: RpcGetProviderOrderResponse = { order: pool.providerOrder() }
        return { ok: true, value }
      }

      case 'provider.setOrder': {
        const req = payload as RpcSetProviderOrderRequest
        if (!Array.isArray(req.order) || req.order.some((id) => typeof id !== 'string')) {
          return { ok: false, error: { code: 'bad-request', message: 'order 必须是字符串数组' } }
        }
        await pool.setProviderOrder(req.order)
        const value: RpcGetProviderOrderResponse = { order: pool.providerOrder() }
        return { ok: true, value }
      }

      // ── 备份 ──────────────────────────────────────────────────────────────────
      case 'backup.export': {
        const result = await exportBackup(pool, ctx.credentials)
        const value: RpcBackupExportResponse = {
          payload: result.payload,
          warnings: result.warnings,
        }
        return { ok: true, value }
      }

      case 'backup.import': {
        const req = payload as RpcBackupImportRequest
        const result = await importBackup(ctx.credentials, pool, req.payload)
        broadcastCatalogChanged(ctx)
        const value: RpcBackupImportResponse = {
          credentialsImported: result.credentialsImported,
          accountsImported: result.accountsImported,
          skipped: result.skipped,
          expiredAccounts: result.expiredAccounts,
          missingCredentials: result.missingCredentials,
        }
        return { ok: true, value }
      }

      case 'backup.status': {
        const state = pool.getStateSnapshot()
        const value: RpcBackupStatusResponse = {
          accounts: state.accounts.length,
          withoutExpiry: state.accounts.filter((entry) => entry.expiresAt === undefined).length,
        }
        return { ok: true, value }
      }

      // ── 用量 ──────────────────────────────────────────────────────────────────
      /**
       * **Token 账本**快照（「Token 用量」面板）。
       *
       * 纯内存读，不打上游、不做任何 I/O —— 面板可以随意刷新。
       */
      case 'usage.tokenLedger': {
        const req = payload as RpcUsageTokenLedgerRequest
        const snapshot = readTokenLedger(
          typeof req?.limit === 'number' && Number.isFinite(req.limit) && req.limit > 0
            ? { limit: Math.trunc(req.limit) }
            : {},
        )
        const value: RpcUsageTokenLedgerResponse = { snapshot }
        return { ok: true, value }
      }

      /**
       * **历史日聚合**（「Token 用量」弹窗的历史视图）。
       *
       * ⚠️ `sinceDays` 钳制在 `[1, TOKEN_LEDGER_HISTORY_MAX_DAYS]`。
       */
      case 'usage.tokenLedgerHistory': {
        const req = payload as RpcUsageTokenLedgerHistoryRequest
        const raw = req?.sinceDays
        const sinceDays = typeof raw === 'number' && Number.isFinite(raw)
          ? Math.min(Math.max(Math.trunc(raw), 1), TOKEN_LEDGER_HISTORY_MAX_DAYS)
          : undefined
        const result = readTokenLedgerHistory(readTokenLedgerDayMap(), { sinceDays })
        const value: RpcUsageTokenLedgerHistoryResponse = { history: result.days, totals: result.totals }
        return { ok: true, value }
      }

      /**
       * 「每日首次启动自动签到」开关（读 / 写，**全局一个**，不分渠道）。
       *
       * ⚠️ `enabled` 省略时**只读**；给出时必须是布尔值。非法值拒绝而不是静默
       * 回落 —— 回落会让「设置没生效」看起来像「保存成功」。
       */
      case 'usage.autoCheckin': {
        const req = payload as RpcUsageAutoCheckinRequest
        if (req.dismiss !== undefined) {
          if (typeof req.dismiss !== 'boolean') {
            return {
              ok: false,
              error: {
                code: 'bad-request',
                message: `dismiss 必须是布尔值（收到：${JSON.stringify(req.dismiss)}）`,
              },
            }
          }
          if (req.dismiss) {
            const value: RpcUsageAutoCheckinResponse = { autoCheckin: await autoCheckin.dismiss() }
            return { ok: true, value }
          }
        }
        if (req.enabled === undefined) {
          const value: RpcUsageAutoCheckinResponse = { autoCheckin: autoCheckin.state() }
          return { ok: true, value }
        }
        if (typeof req.enabled !== 'boolean') {
          return {
            ok: false,
            error: {
              code: 'bad-request',
              message: `enabled 必须是布尔值（收到：${JSON.stringify(req.enabled)}）`,
            },
          }
        }
        const value: RpcUsageAutoCheckinResponse = { autoCheckin: await autoCheckin.setEnabled(req.enabled) }
        return { ok: true, value }
      }

      default:
        return { ok: false, error: { code: 'bad-request', message: `unknown method: ${method}` } }
    }
  }
}

/** 构造带 rpcId 的响应 JSON */
function reply(rpcId: string, result: unknown): Response {
  const value = typeof result === 'object' && result !== null && (result as Record<string, unknown>).ok === false
    ? { ...result as Record<string, unknown>, error: { ...(result as Record<string, unknown>).error as Record<string, unknown>, details: {} } }
    : result
  return Response.json({ type: 'server-response', rpcId, result: value })
}
