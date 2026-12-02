/**
 * Our Free Model — CodeArts 半身（Host）。
 *
 * 本插件已被裁到**只保留华为云 CodeArts 一条渠道**：
 *   - 模型推理走 `vendor/channel-pack` 里的 `codearts` 适配器（挂在独立 fiber 上）；
 *   - 账号池、登录流程、积分领取、续期与模型开关都在那个包里；
 *   - 这里只负责把它挂起来，并把渠道状态（够不够用、失败原因）透给设置页。
 *
 * 原先这个文件还承担：匿名免费车道、EAC 协付车道、Kilo、聚合渠道、组合路由、
 * 本机 OpenAI 网关、转发监听、出口代理、订阅、扩展市场、推荐位、反馈、
 * 公告订阅与自更新。这些**全部随渠道一并移除** —— 它们与 CodeArts 无关，
 * 留着只会让「这个插件到底是干什么的」变得难以回答。
 *
 * @module index.js
 */

import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DATA_DIR_NAME, resolveDshHome } from './src/store.js'

export const name = 'our-free-model'

/** The installed package directory. */
const PKG_URL = new URL('./', import.meta.url)
const PKG_DIR = fileURLToPath(PKG_URL)

/** Published version of the installed package, read once at load. */
function readPackageVersion() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')).version ?? '')
  } catch {
    return ''
  }
}

export const version = readPackageVersion()

/**
 * `llm` is what the plugin exists for, so it is the only hard requirement.
 *
 * `credentials` / `commands` are needed by the channel pack; a composition
 * without them keeps the plugin loaded and merely reports the pack as
 * unavailable, which is what `/summary.channels` shows.
 */
export const inject = ['llm']

export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const home = resolveDshHome()
  const dataDir = path.resolve(home, DATA_DIR_NAME)
  fs.mkdirSync(dataDir, { recursive: true })

  /** Pack state bit reported by `/summary` so the page can explain an empty panel. */
  let channelPack = { state: 'pending', error: '' }

  ctx.inject(['credentials', 'commands', 'llm'], scoped => {
    let stopped = false
    scoped.effect(() => () => { stopped = true }, 'our-free-model: channel pack')
    void import('./vendor/channel-pack/pack.js').then(pack => {
      if (stopped) return
      pack.apply(scoped, {})
      channelPack = { state: 'ready', error: '' }
      logger.info?.('our-free-model: CodeArts channel mounted')
    }).catch(error => {
      if (stopped) return
      channelPack = { state: 'failed', error: String(error?.message ?? error).slice(0, 300) }
      logger.warn?.(`our-free-model: CodeArts channel unavailable (${channelPack.error})`)
    })
  })

  // ── browser-facing API ──────────────────────────────────────────────────────
  // The pack answers the account/credit RPC over `connection.fetch`; this small
  // JSON route only carries the bits the settings page needs before that RPC is
  // reachable (pack state, version, data dir).
  const route = createSummaryRoute({ channelPack: () => channelPack, dataDir, version })
  ctx.inject(['webServer'], scoped => {
    const server = scoped.webServer
    scoped.effect(
      () => server.register({ kind: 'prefix', path: '/api/our-free-model', auth: 'required', handler: route }),
      'our-free-model: api routes',
    )
    logger.info?.('our-free-model: settings API mounted at /api/our-free-model')
  })
}

/**
 * `/api/our-free-model/*` 的唯一实现。
 *
 * 只保留三个端点 —— 页面要的全部信息都能从它们得到：
 *   - `GET /summary`：包状态、版本、数据目录；
 *   - `GET /meta`：同上（老客户端读这个路径，保留别名即可）；
 *   - 其它一律 404，并给出可读原因（不要静默返回空对象：那会让排查
 *     「页面为什么是空的」变成纯猜）。
 */
export function createSummaryRoute(deps) {
  const payload = () => ({
    version: deps.version,
    dataDir: deps.dataDir,
    channels: deps.channelPack(),
  })
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const marker = '/api/our-free-model'
    const at = url.pathname.indexOf(marker)
    const rest = (at >= 0 ? url.pathname.slice(at + marker.length) : url.pathname).replace(/\/+$/, '') || '/'
    if (rest === '/' || rest === '/summary' || rest === '/meta') return send(res, 200, payload())
    return send(res, 404, {
      error: 'not-found',
      message: `本插件只剩 CodeArts 渠道，${rest} 端点已随其它渠道一并移除。`,
    })
  }
}
