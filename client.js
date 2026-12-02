/**
 * CodeArts — 插件浏览器半身（只做 CodeArts）。
 *
 * 一个设置页，做四件事：
 *   1. 列出 CodeArts 账号（登录 / 停用 / 删除 / 拖拽排序 / 测试 / 续期）；
 *   2. 每个账号的实时积分余额与「一键领取」每日签到积分；
 *   3. 模型目录与开关（含已失效模型的恢复入口）；
 *   4. 用量账本（Token 用量）与自动签到开关。
 *
 * 数据分两路：
 *   - 账号/积分/模型/用量走 Channel Pack 的 `/api/channel-pack` RPC
 *     （`connection.rpc.call`，与账号池是同一份凭据存储）；
 *   - 插件状态（包是否挂载、失败原因）走本插件自己的 `/api/codearts/summary`。
 *
 * 手写 ModuleLoader bundle：无构建步骤，除 shell 提供的 `react` 外无依赖。
 * 所有颜色取自主题变量，跟随明暗切换。
 */
window.__ModuleLoader__.load({
  id: 'dsh-codearts',
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const { createElement: h, Fragment, useState, useEffect, useMemo, useRef, useCallback } = React

    const NS = 'settings.codearts'
    const inject = ['slots', 'locale']
    const PROVIDER = 'codearts'

    // ── copy ──────────────────────────────────────────────────────────────────
    const DICT = {
      zh: {
        'meta.title': 'dsh-codearts',
        nav: 'CodeArts',
        title: '华为云 CodeArts',
        subtitle: '账号池 · 每日积分 · 模型开关',
        refresh: '刷新',
        loading: '正在加载…',
        refreshPlain: '刷新',
        loadFailed: '无法连接插件后端',
        retry: '重试',
        packPending: '渠道包正在挂载…',
        packFailed: '渠道包未挂载',

        'acct.title': '账号',
        'acct.empty': '还没有账号。点「添加账号」用华为云账号登录。',
        'acct.add': '添加账号',
        'acct.adding': '正在打开登录页…',
        'acct.enabled': '启用',
        'acct.disabled': '已停用',
        'acct.expired': '凭据已过期',
        'acct.expires': '有效期至',
        'acct.test': '测试',
        'acct.refresh': '续期',
        'acct.toggle': '停用',
        'acct.toggleOn': '启用',
        'acct.delete': '删除',
        'acct.up': '上移',
        'acct.down': '下移',
        'acct.loginHint': '登录窗口已打开；完成华为云授权后账号会自动出现。',
        'acct.loginManual': '若窗口没有自动打开，点这里手动打开登录页。',
        'acct.confirmDelete': '删除账号 {name}？该账号的凭据会一并删除。',
        'acct.testing': '正在测试…',
        'acct.testOk': '连接正常（{ms} ms）',
        'acct.testFail': '测试失败：{reason}',

        'auto.title': '自动领取每日积分',
        'auto.desc': '每天首次启动 DSH 时自动领取 CodeArts 的签到积分，领到后自动停，不会重复领。',
        'auto.on': '已开启',
        'auto.off': '已关闭',
        'auto.loading': '读取中…',
        'auto.running': '正在领取…',
        'auto.doneToday': '今日已领取',
        'auto.waitingToday': '今日尚未领取（下次启动时自动领）',
        'auto.lastRun': '上次',
        'auto.onHint': '已开启，今天还没领的话正在领取。',
        'auto.offHint': '已关闭，将不再自动领取每日积分。',
        'credit.title': '积分',
        'credit.left': '剩余积分',
        'credit.totalLeft': '全部账号剩余积分',
        'credit.loading': '查询中…',
        'credit.unavailable': '未返回积分数据',
        'credit.refresh': '刷新积分',
        'credit.packages': '积分包',

        'model.title': '模型',
        'model.hint': '关掉的模型不会出现在对话的模型选择器里。',
        'model.allOn': '全部打开',
        'model.allOff': '全部关闭',
        'model.dead': '已失效',
        'model.restore': '恢复显示',
        'model.empty': '没有读到模型目录',

        'usage.title': '用量',
        'usage.today': '今日',
        'usage.requests': '请求',
        'usage.input': '输入',
        'usage.output': '输出',
        'usage.cache': '缓存读',
        'usage.empty': '还没有记录',
        'usage.autoCheckin': '每日首次启动自动签到',
        'usage.autoCheckinHint': '打开后每天首次启动 DSH 时自动领取一次积分。',
      },
      en: {
        'meta.title': 'dsh-codearts',
        nav: 'CodeArts',
        title: 'Huawei Cloud CodeArts',
        subtitle: 'Account pool · daily credits · model switches',
        refresh: 'Refresh',
        loading: 'Loading…',
        refreshPlain: 'Refresh',
        loadFailed: 'Cannot reach the plugin backend',
        retry: 'Retry',
        packPending: 'Channel pack is mounting…',
        packFailed: 'Channel pack is not mounted',

        'acct.title': 'Accounts',
        'acct.empty': 'No account yet. Use “Add account” to sign in with a Huawei Cloud account.',
        'acct.add': 'Add account',
        'acct.adding': 'Opening the sign-in page…',
        'acct.enabled': 'Enabled',
        'acct.disabled': 'Disabled',
        'acct.expired': 'Credential expired',
        'acct.expires': 'Valid until',
        'acct.test': 'Test',
        'acct.refresh': 'Renew',
        'acct.toggle': 'Disable',
        'acct.toggleOn': 'Enable',
        'acct.delete': 'Delete',
        'acct.up': 'Up',
        'acct.down': 'Down',
        'acct.loginHint': 'The sign-in window is open; the account appears here once you authorize.',
        'acct.loginManual': 'If the window did not open, use this link.',
        'acct.confirmDelete': 'Delete account {name}? Its credential is deleted too.',
        'acct.testing': 'Testing…',
        'acct.testOk': 'Reachable ({ms} ms)',
        'acct.testFail': 'Test failed: {reason}',

        'auto.title': 'Auto-claim daily credits',
        'auto.desc': 'Claims your CodeArts check-in credits once a day, the first time DSH starts. It stops after one claim, so nothing is claimed twice.',
        'auto.on': 'On',
        'auto.off': 'Off',
        'auto.loading': 'Loading…',
        'auto.running': 'Claiming…',
        'auto.doneToday': 'Claimed today',
        'auto.waitingToday': 'Not claimed yet today (happens on next start)',
        'auto.lastRun': 'Last',
        'auto.onHint': 'On — claiming now if today is still unclaimed.',
        'auto.offHint': 'Off — daily credits will no longer be claimed automatically.',
        'credit.title': 'Credits',
        'credit.left': 'Credits left',
        'credit.totalLeft': 'Credits left across all accounts',
        'credit.loading': 'Querying…',
        'credit.unavailable': 'No credit data returned',
        'credit.refresh': 'Refresh credits',
        'credit.packages': 'Credit packs',

        'model.title': 'Models',
        'model.hint': 'A disabled model disappears from the conversation model picker.',
        'model.allOn': 'Enable all',
        'model.allOff': 'Disable all',
        'model.dead': 'Retired',
        'model.restore': 'Restore',
        'model.empty': 'No model catalog returned',

        'usage.title': 'Usage',
        'usage.today': 'Today',
        'usage.requests': 'Requests',
        'usage.input': 'Input',
        'usage.output': 'Output',
        'usage.cache': 'Cache read',
        'usage.empty': 'No records yet',
        'usage.autoCheckin': 'Auto check-in on first start of the day',
        'usage.autoCheckinHint': 'Claims credits once a day, the first time DSH starts.',
      },
    }

    function dict(locale) {
      return DICT[locale?.startsWith('zh') ? 'zh' : 'en'] ?? DICT.en
    }
    function makeT(d) {
      const t = key => d[key] ?? key
      t.locale = undefined
      return t
    }


    // ── styles ────────────────────────────────────────────────────────────────
    // All colour comes from harness theme variables so a scheme switch is free.
    const CSS = `
      .ofm{
        --ofm-fg:var(--dsw-alias-label-primary,#1f2328);
        --ofm-fg2:var(--dsw-alias-label-secondary,#4a5259);
        --ofm-dim:var(--dsw-alias-label-secondary,#4a5259);
        --ofm-line:var(--dsw-alias-border-l2,rgba(120,130,145,.28));
        --ofm-line-soft:var(--dsw-alias-border-l1,rgba(120,130,145,.16));
        --ofm-bg:var(--dsw-alias-bg-layer-1,rgba(125,135,155,.06));
        --ofm-accent:var(--dsw-alias-brand-primary,#C7000B);
        --ofm-accent-ink:var(--dsw-alias-label-on-color,#fff);
        --ofm-ok:var(--dsw-alias-label-success,#1a7f45);
        --ofm-err:var(--dsw-alias-label-error,#c3272b)
      }
      .ofm{color:var(--ofm-fg);font-size:13.5px;line-height:1.6;-webkit-font-smoothing:antialiased}
      .ofm *{box-sizing:border-box}

      /* header */
      .ofm_head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 16px}
      .ofm_head h2{margin:0;font-size:18px;font-weight:680;letter-spacing:-.01em;color:var(--ofm-fg)}
      .ofm_head p{margin:0;color:var(--ofm-fg2);font-size:12.5px}
      .ofm_headacts{margin-left:auto;display:flex;gap:8px;align-items:center}

      /* sections */
      .ofm_sec{border:1px solid var(--ofm-line);border-radius:12px;padding:16px 18px;margin:0 0 14px;background:var(--ofm-bg)}
      .ofm_sech{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 4px}
      .ofm_sech h3{margin:0;font-size:14px;font-weight:660;letter-spacing:.01em;color:var(--ofm-fg)}
      .ofm_secsub{margin:0 0 12px;color:var(--ofm-fg2);font-size:12.5px}
      .ofm_sp{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;align-items:center}

      /* 置顶主卡片：自动领取每日积分 */
      .ofm_hero{border:1px solid color-mix(in srgb,var(--ofm-accent) 30%,var(--ofm-line));
        border-radius:12px;padding:16px 18px;margin:0 0 14px;
        background:
          linear-gradient(135deg,color-mix(in srgb,var(--ofm-accent) 10%,transparent),transparent 62%),
          var(--dsw-alias-bg-layer-2,var(--ofm-bg));
        box-shadow:0 1px 2px rgba(0,0,0,.06)}
      .ofm_herotop{display:flex;align-items:flex-start;gap:16px}
      .ofm_herotext{min-width:0;flex:1 1 auto}
      .ofm_herotitle{margin:0;font-size:15px;font-weight:680;color:var(--ofm-fg);letter-spacing:.01em}
      .ofm_herodesc{margin:5px 0 0;font-size:12.5px;line-height:1.6;color:var(--ofm-fg2);max-width:62ch}
      .ofm_herometa{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0 0;padding-top:11px;border-top:1px solid var(--ofm-line-soft)}
      .ofm_herostates{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 11px;font-size:12px;font-weight:600;
        color:var(--ofm-dim);border:1px solid var(--ofm-line)}
      .ofm_herostates::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.55}
      .ofm_herostates.on{color:var(--ofm-ok);border-color:currentColor}
      .ofm_herostates.on::before{opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--ofm-ok) 22%,transparent)}
      .ofm_herolast{font-size:12px;color:var(--ofm-fg2)}
      .ofm_herototal{margin-left:auto;font-size:13px;font-weight:620;color:var(--ofm-fg);font-variant-numeric:tabular-nums}
      .ofm_heroswitch{position:relative;display:inline-flex;width:52px;height:29px;flex:0 0 auto;margin-top:1px}
      .ofm_heroswitch input{position:absolute;opacity:0;width:100%;height:100%;margin:0;cursor:pointer;z-index:1}
      .ofm_heroswitch i{position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-border-l3,rgba(120,130,145,.45));transition:background .18s}
      .ofm_heroswitch i::after{content:'';position:absolute;top:3px;left:3px;width:23px;height:23px;border-radius:50%;background:#fff;
        box-shadow:0 1px 4px rgba(0,0,0,.3);transition:transform .18s}
      .ofm_heroswitch.on i{background:var(--ofm-accent)}
      .ofm_heroswitch.on i::after{transform:translateX(23px)}
      .ofm_heroswitch input:disabled + i{opacity:.5}
      .ofm_heroswitch input:focus-visible + i{outline:2px solid var(--ofm-accent);outline-offset:2px}

      /* text */
      .ofm_note{margin:6px 0 0;color:var(--ofm-fg2);font-size:12.5px}
      .ofm_err{color:var(--ofm-err);font-size:12.5px;margin:8px 0 0;font-weight:520}
      .ofm_okline{color:var(--ofm-ok);font-size:12.5px;margin:8px 0 0;font-weight:520}

      /* rows */
      .ofm_row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--ofm-line-soft)}
      .ofm_row:first-of-type{border-top:0}
      .ofm_name{font-weight:620;min-width:0;overflow-wrap:anywhere;color:var(--ofm-fg);font-size:13.5px}
      .ofm_credit{font-weight:660;color:var(--ofm-fg);font-variant-numeric:tabular-nums;font-size:13px}
      .ofm_meta{color:var(--ofm-fg2);font-size:12px;font-variant-numeric:tabular-nums}
      .ofm_acts{margin-left:auto;display:flex;gap:5px;flex-wrap:wrap}

      /* buttons */
      .ofm_btn{cursor:pointer;border:1px solid var(--ofm-line);background:var(--dsw-alias-button-elevated-fill,transparent);
        color:var(--ofm-fg);border-radius:8px;padding:6px 13px;font-size:12.5px;line-height:1.45;font-weight:560;
        transition:border-color .14s,background .14s,color .14s;font-family:inherit}
      .ofm_btn:hover:not(:disabled){border-color:var(--ofm-accent);color:var(--ofm-accent)}
      .ofm_btn:focus-visible{outline:2px solid var(--ofm-accent);outline-offset:2px}
      .ofm_btn:disabled{opacity:.5;cursor:default}
      .ofm_btn.primary{background:var(--ofm-accent);border-color:var(--ofm-accent);color:var(--ofm-accent-ink);font-weight:620}
      .ofm_btn.primary:hover:not(:disabled){filter:brightness(1.08);color:var(--ofm-accent-ink);border-color:var(--ofm-accent)}
      .ofm_btn.danger{color:var(--ofm-err)}
      .ofm_btn.danger:hover:not(:disabled){border-color:var(--ofm-err);color:var(--ofm-err)}
      .ofm_btn.mini{padding:3px 9px;font-size:11.5px;font-weight:520}

      /* badges */
      .ofm_badge{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:2px 10px;font-size:11.5px;font-weight:560;border:1px solid var(--ofm-line)}
      .ofm_badge.ok{color:var(--ofm-ok);border-color:currentColor}
      .ofm_badge.off{color:var(--ofm-dim)}
      .ofm_badge.err{color:var(--ofm-err);border-color:currentColor}

      /* stats */
      .ofm_grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr));gap:10px;margin:12px 0 0}
      .ofm_stat{border:1px solid var(--ofm-line-soft);border-radius:10px;padding:9px 11px;background:var(--dsw-alias-bg-layer-2,transparent)}
      .ofm_stat b{display:block;font-size:16px;font-weight:660;color:var(--ofm-fg);letter-spacing:-.01em}
      .ofm_stat span{color:var(--ofm-fg2);font-size:12px}

      /* models */
      .ofm_list{display:flex;flex-direction:column;gap:2px;margin:10px 0 0}
      .ofm_model{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--ofm-line-soft)}
      .ofm_model:first-child{border-top:0}
      .ofm_model .ofm_name{font-weight:560;font-size:13px}
      .ofm_switch{position:relative;display:inline-flex;width:36px;height:20px;flex:0 0 auto}
      .ofm_switch input{position:absolute;opacity:0;width:100%;height:100%;margin:0;cursor:pointer}
      .ofm_switch i{position:absolute;inset:0;border-radius:999px;background:var(--dsw-alias-border-l3,rgba(120,130,145,.45));transition:background .16s}
      .ofm_switch i::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.28);transition:transform .16s}
      .ofm_switch input:checked + i{background:var(--ofm-accent)}
      .ofm_switch input:checked + i::after{transform:translateX(16px)}

      .ofm_skeleton{height:40px;border-radius:8px;background:linear-gradient(90deg,var(--ofm-line-soft),transparent,var(--ofm-line-soft));background-size:200% 100%;animation:ofm-sh 1.4s infinite}
      @keyframes ofm-sh{0%{background-position:200% 0}100%{background-position:-200% 0}}
      .ofm_login{border:1px dashed var(--ofm-accent);border-radius:10px;padding:11px 13px;margin:12px 0 0}
      .ofm_login a{color:var(--ofm-accent);font-weight:560}
      @media(max-width:560px){
        .ofm_acts{margin-left:0;width:100%}
      }
    `

    // ── helpers ───────────────────────────────────────────────────────────────
    const API = (() => {
      try { return new URL('api/codearts', document.baseURI).pathname } catch { return '/api/codearts' }
    })()

    async function api(path, options) {
      const { timeout = 8000, ...rest } = options ?? {}
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeout)
      try {
        const response = await fetch(`${API}${path}`, { ...rest, redirect: 'error', signal: ctrl.signal })
        const text = await response.text()
        let payload
        try { payload = text === '' ? {} : JSON.parse(text) } catch { payload = { error: text.slice(0, 200) } }
        if (!response.ok) throw new Error(payload?.error ?? `HTTP ${response.status}`)
        return payload
      } finally {
        clearTimeout(timer)
      }
    }

    function ago(at, locale) {
      if (!Number.isFinite(at) || at <= 0) return '—'
      const diff = Date.now() - at
      const abs = Math.abs(diff)
      const zh = String(locale ?? '').startsWith('zh')
      const units = zh
        ? [[86400000, '天'], [3600000, '小时'], [60000, '分钟'], [1000, '秒']]
        : [[86400000, 'd'], [3600000, 'h'], [60000, 'm'], [1000, 's']]
      for (const [ms, label] of units) {
        if (abs >= ms) {
          const value = Math.round(abs / ms)
          return diff >= 0 ? `${value}${label}` : `${value}${label}`
        }
      }
      return zh ? '刚刚' : 'just now'
    }

    function expiryText(entry, t) {
      if (!Number.isFinite(entry?.expiresAt) || entry.expiresAt <= 0) return '—'
      const past = entry.expiresAt <= Date.now()
      return `${past ? '' : ''}${ago(entry.expiresAt, t.locale)}`
    }

    /** 积分读数：整数不带小数，有小数才两位（与宿主 `formatCreditAmount` 一致）。 */
    function creditText(value) {
      if (!Number.isFinite(value)) return '—'
      return Number.isInteger(value) ? String(value) : value.toFixed(2)
    }

    function useAsync(loader, deps) {
      const [state, setState] = useState({ status: 'loading', data: undefined, error: '' })
      const latest = useRef(0)
      const run = useCallback(async () => {
        const id = ++latest.current
        setState(current => ({ ...current, status: current.data === undefined ? 'loading' : 'refreshing' }))
        try {
          const data = await loader()
          if (id === latest.current) setState({ status: 'ready', data, error: '' })
        } catch (error) {
          if (id === latest.current) setState({ status: 'error', data: undefined, error: String(error?.message ?? error) })
        }
      }, deps ?? [])
      useEffect(() => { void run() }, [run])
      return { ...state, reload: run }
    }

    // ── Channel Pack RPC ──────────────────────────────────────────────────────
    function sameTransport(left, right) {
      return left === right || (left !== null && right !== null
        && typeof left === 'object' && typeof right === 'object'
        && left.connection === right.connection && left.call === right.call)
    }

    function transportOf(rpc) {
      return typeof rpc?.transport === 'function' ? rpc.transport() : rpc
    }

    function useChannelRpc(ctx) {
      const ctxRef = useRef(ctx)
      ctxRef.current = ctx
      const readTransport = useCallback(() => {
        const current = ctxRef.current
        let connection
        try { connection = current?.connection } catch { /* service not provided yet */ }
        if (connection === undefined || connection === null) {
          try { connection = current?.get?.('connection') } catch { /* service not provided yet */ }
        }
        try {
          const call = connection?.rpc?.call
          return typeof call === 'function' ? { connection, call } : null
        } catch { return null }
      }, [])
      const [transport, setTransport] = useState(readTransport)
      useEffect(() => {
        let alive = true
        const check = () => {
          if (!alive) return
          const next = readTransport()
          setTransport(previous => sameTransport(previous, next) ? previous : next)
        }
        check()
        const timer = setInterval(check, 500)
        return () => { alive = false; clearInterval(timer) }
      }, [readTransport])
      const rpc = useCallback(async (method, payload, timeoutMs = 60_000) => {
        const latest = readTransport()
        if (latest === null) throw new Error('no-connection')
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const result = await latest.call.call(latest.connection.rpc, '/api', 'channel-pack', { method, payload }, controller.signal)
          if (result?.ok === true) return result.value
          if (result?.ok === false) throw new Error(result.error?.message ?? result.error?.code ?? 'rpc-failed')
          return result
        } finally { clearTimeout(timer) }
      }, [readTransport, transport])
      rpc.transport = readTransport
      return { available: transport !== null, rpc }
    }

    // ── account row ───────────────────────────────────────────────────────────
    function AccountRow(props) {
      const { row, index, total, balance, credit, t, busy, onAction, onMove } = props
      const enabled = row.enabled !== false
      const expired = Number.isFinite(row.expiresAt) && row.expiresAt > 0 && row.expiresAt <= Date.now()
      const state = expired ? { cls: 'err', text: t('acct.expired') }
        : enabled ? { cls: 'ok', text: t('acct.enabled') }
          : { cls: 'off', text: t('acct.disabled') }
      const reading = balance === null || balance === undefined
        ? (credit?.error ? credit.error : t('credit.unavailable'))
        : `${creditText(balance.total)}`
      return h('div', { className: 'ofm_row' },
        h('span', { className: 'ofm_name' }, row.nickname ?? row.id),
        h('span', { className: `ofm_badge ${state.cls}` }, state.text),
        Number.isFinite(row.expiresAt) && row.expiresAt > 0
          ? h('span', { className: 'ofm_meta' }, `${t('acct.expires')} ${new Date(row.expiresAt).toLocaleString()}`)
          : null,
        h('span', { className: 'ofm_credit', title: t('credit.left') },
          balance === null || balance === undefined ? reading : `${creditText(balance.total)}`),
        h('span', { className: 'ofm_acts' },
          index > 0 ? h('button', {
            type: 'button', className: 'ofm_btn mini', disabled: busy !== '', title: t('acct.up'),
            onClick: () => onMove(index, index - 1),
          }, '↑') : null,
          index < total - 1 ? h('button', {
            type: 'button', className: 'ofm_btn mini', disabled: busy !== '', title: t('acct.down'),
            onClick: () => onMove(index, index + 1),
          }, '↓') : null,
          h('button', {
            type: 'button', className: 'ofm_btn mini', disabled: busy !== '',
            onClick: () => onAction('test', row.id),
          }, busy === `test:${row.id}` ? '…' : t('acct.test')),
          h('button', {
            type: 'button', className: 'ofm_btn mini', disabled: busy !== '',
            onClick: () => onAction('refresh', row.id),
          }, busy === `refresh:${row.id}` ? '…' : t('acct.refresh')),
          h('button', {
            type: 'button', className: 'ofm_btn mini', disabled: busy !== '',
            onClick: () => onAction('toggle', row.id),
          }, enabled ? t('acct.toggle') : t('acct.toggleOn')),
          h('button', {
            type: 'button', className: 'ofm_btn mini danger', disabled: busy !== '',
            onClick: () => onAction('delete', row.id),
          }, t('acct.delete'))))
    }


    // ── 自动领取积分（置顶主卡片）─────────────────────────────────────────────
    /**
     * 这一页唯一会「主动去领积分」的入口。
     *
     * 原先这里放的是「一键领取」按钮，而页面下方「用量」区又有一个
     * 「每日首次启动自动签到」开关 —— 两者在宿主里其实是**同一个动作**
     * （都调 `credits.claimAll`），只是触发方式不同。两个入口并排只会让人
     * 分不清「点了会不会重复领」，故合并成这一个开关：
     *   - 打开 → 每天首次启动 DSH 自动领一次（宿主 `usage.autoCheckin` 驱动）；
     *   - 关闭 → 完全不领（CodeArts 的每日积分当天没领就是没了）。
     * 状态行直接读宿主的运行结果，用户能看到「今天领了没、领到多少」。
     */
    function AutoClaimCard(props) {
      const { rpc, available, t, onError, onRan } = props
      const [auto, setAuto] = useState(undefined)
      const [total, setTotal] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState('')

      const loadAuto = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('usage.autoCheckin', {}, 30_000)
          setAuto(value?.autoCheckin ?? null)
        } catch { setAuto(null) }
      }, [available, rpc])

      const loadTotal = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('credits.balances', { provider: PROVIDER }, 90_000)
          const rows = value?.accounts ?? []
          const known = rows.filter(row => Number.isFinite(row.balance?.total))
          setTotal(known.length === 0 ? null : known.reduce((sum, row) => sum + row.balance.total, 0))
        } catch { setTotal(null) }
      }, [available, rpc])

      useEffect(() => { void loadAuto(); void loadTotal() }, [loadAuto, loadTotal])

      // 自动签到是宿主侧的后台动作：跑的时候要能自己冒出来。
      useEffect(() => {
        if (!available) return undefined
        const timer = setInterval(() => { void loadAuto() }, 30_000)
        return () => clearInterval(timer)
      }, [available, loadAuto])

      const toggle = async () => {
        if (!available || busy) return
        const next = auto?.enabled !== true
        setBusy(true); setNotice('')
        try {
          const value = await rpc('usage.autoCheckin', { enabled: next }, 120_000)
          setAuto(value?.autoCheckin ?? null)
          if (next) setNotice(t('auto.onHint'))
          else setNotice(t('auto.offHint'))
          // 打开时宿主会立刻跑一轮（今天还没跑过），跑完余额就变了。
          await loadTotal()
          onRan?.()
        } catch (error) { onError(error) } finally { setBusy(false) }
      }

      const on = auto?.enabled === true
      const stateText = auto === undefined ? t('auto.loading')
        : auto.running === true ? t('auto.running')
          : on
            ? (auto.ranToday === true ? t('auto.doneToday') : t('auto.waitingToday'))
            : t('auto.off')

      return h('section', { className: 'ofm_hero' },
        h('div', { className: 'ofm_herotop' },
          h('div', { className: 'ofm_herotext' },
            h('h3', { className: 'ofm_herotitle' }, t('auto.title')),
            h('p', { className: 'ofm_herodesc' }, t('auto.desc'))),
          h('label', { className: 'ofm_heroswitch' + (on ? ' on' : '') },
            h('input', {
              type: 'checkbox', checked: on, disabled: !available || busy || auto === undefined,
              'aria-label': t('auto.title'),
              onChange: () => void toggle(),
            }),
            h('i', null))),
        h('div', { className: 'ofm_herometa' },
          h('span', { className: 'ofm_herostates' + (on ? ' on' : '') }, stateText),
          auto?.lastAt > 0 && auto?.lastResult
            ? h('span', { className: 'ofm_herolast' }, `${t('auto.lastRun')} ${ago(auto.lastAt, t.locale)} · ${auto.lastResult}`)
            : null,
          total !== undefined
            ? h('span', { className: 'ofm_herototal' }, `${t('credit.totalLeft')} ${total === null ? '—' : creditText(total)}`)
            : null),
        notice !== '' ? h('p', { className: 'ofm_note' }, notice) : null)
    }

    // ── accounts + credits section ────────────────────────────────────────────
    function AccountSection(props) {
      const { rpc, available, t, onError, refreshSignal = 0 } = props
      const [accounts, setAccounts] = useState(undefined)
      const [balances, setBalances] = useState(undefined)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const [noticeTone, setNoticeTone] = useState('ok')
      const [login, setLogin] = useState(null)
      const loginTimer = useRef(null)

      const loadAccounts = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('account.list', { provider: PROVIDER })
          setAccounts(value?.accounts ?? [])
        } catch (error) { setAccounts([]); onError(error) }
      }, [available, rpc, onError])

      const loadBalances = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('credits.balances', { provider: PROVIDER }, 90_000)
          setBalances(value?.accounts ?? [])
        } catch (error) { setBalances([]); onError(error) }
      }, [available, rpc, onError])

      useEffect(() => {
        void loadAccounts()
        void loadBalances()
      }, [loadAccounts, loadBalances])
      // 顶部自动领取跑完一轮后，宿主会 +1 这个信号 → 这里重新拉一次余额。
      useEffect(() => {
        if (refreshSignal > 0) void loadBalances()
      }, [refreshSignal, loadBalances])

      // 凭据快到期时余额会变、登录完成后账号会多出来：60 秒慢轮询兜住。
      useEffect(() => {
        if (!available) return undefined
        const timer = setInterval(() => { void loadBalances() }, 60_000)
        return () => clearInterval(timer)
      }, [available, loadBalances])

      // 两步式登录的第二步：占位账号已登记，轮询到凭据写入即算成功。
      useEffect(() => {
        if (login === null) return undefined
        const started = Date.now()
        const poll = async () => {
          try {
            const value = await rpc('login.poll', { accountId: login.accountId }, 20_000)
            if (value?.done === true) {
              setLogin(null)
              if (value.success === true) {
                setNotice('')
                await loadAccounts()
                await loadBalances()
              } else {
                setNotice(value.error ?? 'login-failed'); setNoticeTone('err')
              }
              return
            }
          } catch { /* transient; the deadline below stops the loop */ }
          if (Date.now() - started > 10 * 60_000) { setLogin(null); return }
          loginTimer.current = setTimeout(poll, 2000)
        }
        loginTimer.current = setTimeout(poll, 2000)
        return () => { if (loginTimer.current) clearTimeout(loginTimer.current) }
      }, [login, rpc, loadAccounts, loadBalances])

      const addAccount = async () => {
        if (!available || busy !== '') return
        const startedAt = Date.now()
        setBusy('add'); setNotice('')
        // 弹窗必须在点击手势内打开，否则被拦截器拒。
        let popup = null
        try { popup = window.open('about:blank', '_blank'); if (popup) popup.opener = null } catch { popup = null }
        try {
          const value = await rpc('account.create', { provider: PROVIDER }, 90_000)
          const accountId = value?.accountId
          const url = value?.loginUrl
          if (typeof accountId !== 'string' || accountId === '') throw new Error('bad-answer')
          if (typeof url === 'string' && url !== '') {
            const target = new URL(url)
            if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
              throw new Error('bad-login-url')
            }
            let opened = false
            try {
              if (popup && !popup.closed) { popup.location.replace(url); opened = true }
            } catch { opened = false }
            if (!opened) { try { window.open(url, '_blank', 'noopener') } catch { /* link stays below */ } }
          }
          setLogin({ accountId, url: typeof url === 'string' ? url : '', startedAt })
          setNotice(t('acct.loginHint')); setNoticeTone('ok')
          await loadAccounts()
        } catch (error) {
          onError(error)
        } finally {
          if (popup && !popup.closed && Date.now() - startedAt > 100) { /* keep the window open */ }
          setBusy('')
        }
      }

      const accountAction = async (kind, accountId) => {
        if (!available || busy !== '') return
        setBusy(`${kind}:${accountId}`); setNotice('')
        try {
          if (kind === 'test') {
            const value = await rpc('account.test', { accountId }, 90_000)
            setNotice(value?.ok === false
              ? t('acct.testFail').replace('{reason}', value?.message ?? '')
              : t('acct.testOk').replace('{ms}', String(value?.ms ?? '—')))
            setNoticeTone(value?.ok === false ? 'err' : 'ok')
          } else if (kind === 'refresh') {
            await rpc('account.refresh', { accountId }, 90_000)
            await loadBalances()
          } else if (kind === 'toggle') {
            const row = (accounts ?? []).find(entry => entry.id === accountId)
            await rpc('account.update', { accountId, patch: { enabled: row?.enabled === false } })
            await loadAccounts()
          } else if (kind === 'delete') {
            const row = (accounts ?? []).find(entry => entry.id === accountId)
            const name = row?.nickname ?? accountId
            if (typeof window.confirm === 'function' && !window.confirm(t('acct.confirmDelete').replace('{name}', name))) return
            await rpc('account.delete', { accountId })
            await loadAccounts()
            await loadBalances()
          }
        } catch (error) { onError(error) } finally { setBusy('') }
      }

      const move = async (from, to) => {
        const ids = (accounts ?? []).map(row => row.id)
        if (from < 0 || to < 0 || to >= ids.length) return
        ids.splice(to, 0, ...ids.splice(from, 1))
        try {
          await rpc('account.reorder', { provider: PROVIDER, orderedIds: ids })
          await loadAccounts()
        } catch (error) { onError(error) }
      }

      const balanceOf = accountId => {
        const row = (balances ?? []).find(entry => entry.accountId === accountId)
        return row?.balance === null || row?.balance === undefined ? null : row.balance
      }
      const totalLeft = (balances ?? []).reduce((sum, row) => sum + (Number.isFinite(row.balance?.total) ? row.balance.total : 0), 0)
      const known = (balances ?? []).some(row => Number.isFinite(row.balance?.total))
      const list = accounts ?? []

      return h(Fragment, null,
        notice !== ''
          ? h('p', { className: noticeTone === 'err' ? 'ofm_err' : 'ofm_okline', role: 'status' }, notice)
          : null,
        login !== null && login.url !== ''
          ? h('div', { className: 'ofm_login' },
            h('p', { className: 'ofm_note' }, t('acct.loginHint')),
            h('a', { href: login.url, target: '_blank', rel: 'noreferrer noopener' }, t('acct.loginManual')))
          : null,
        // ── 账号列表 ──
        h('section', { className: 'ofm_sec' },
          h('div', { className: 'ofm_sech' },
            h('h3', null, t('acct.title')),
            h('span', { className: 'ofm_sp' },
              h('button', {
                type: 'button', className: 'ofm_btn primary',
                disabled: busy !== '' || !available,
                'aria-busy': busy === 'add',
                onClick: () => void addAccount(),
              }, busy === 'add' ? t('acct.adding') : t('acct.add')),
              h('button', {
                type: 'button', className: 'ofm_btn',
                disabled: busy !== '' || !available,
                onClick: () => { void loadAccounts(); void loadBalances() },
              }, t('credit.refresh')))),
          accounts === undefined
            ? h('div', { className: 'ofm_skeleton' })
            : list.length === 0
              ? h('p', { className: 'ofm_note' }, t('acct.empty'))
              : list.map((row, index) => h(AccountRow, {
                key: row.id, row, index, total: list.length, t, busy,
                balance: balanceOf(row.id),
                credit: (balances ?? []).find(entry => entry.accountId === row.id),
                onAction: (kind, id) => void accountAction(kind, id),
                onMove: (from, to) => void move(from, to),
              }))))
    }

    // ── models section ────────────────────────────────────────────────────────
    function ModelSection(props) {
      const { rpc, available, t, onError } = props
      const [models, setModels] = useState(undefined)
      const [busy, setBusy] = useState('')

      const load = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('model.list', { provider: PROVIDER })
          setModels(value?.models ?? [])
        } catch (error) { setModels([]); onError(error) }
      }, [available, rpc, onError])
      useEffect(() => { void load() }, [load])

      const setOne = async (id, disabled) => {
        setBusy(id)
        try {
          await rpc('model.setDisabled', { provider: PROVIDER, modelId: id, disabled })
          await load()
        } catch (error) { onError(error) } finally { setBusy('') }
      }
      const setAll = async disabled => {
        setBusy('*')
        try {
          await rpc('model.setAllDisabled', { provider: PROVIDER, disabled })
          await load()
        } catch (error) { onError(error) } finally { setBusy('') }
      }
      const restore = async id => {
        setBusy(id)
        try {
          await rpc('model.clearDead', { provider: PROVIDER, modelId: id })
          await load()
        } catch (error) { onError(error) } finally { setBusy('') }
      }

      const list = models ?? []
      return h('section', { className: 'ofm_sec' },
        h('div', { className: 'ofm_sech' },
          h('h3', null, t('model.title')),
          h('span', { className: 'ofm_sp' },
            h('button', { type: 'button', className: 'ofm_btn', disabled: busy !== '' || !available, onClick: () => void setAll(true) }, busy === '*' ? '…' : t('model.allOff')),
            h('button', { type: 'button', className: 'ofm_btn', disabled: busy !== '' || !available, onClick: () => void setAll(false) }, t('model.allOn')))),
        h('p', { className: 'ofm_note' }, t('model.hint')),
        models === undefined
          ? h('div', { className: 'ofm_skeleton' })
          : list.length === 0
            ? h('p', { className: 'ofm_note' }, t('model.empty'))
            : h('div', { className: 'ofm_list' }, list.map(model => h('div', { className: 'ofm_model', key: model.id },
              h('label', { className: 'ofm_switch' },
                h('input', {
                  type: 'checkbox',
                  checked: model.disabled !== true,
                  disabled: busy !== '' || !available || model.dead === true,
                  'aria-label': model.name,
                  onChange: event => { void setOne(model.id, event.target.checked !== true) },
                }),
                h('i', null)),
              h('span', { className: 'ofm_name' }, model.name),
              model.dead === true ? h('span', { className: 'ofm_badge err' }, t('model.dead')) : null,
              model.dead === true
                ? h('button', { type: 'button', className: 'ofm_btn mini', disabled: busy !== '' || !available, onClick: () => void restore(model.id) }, t('model.restore'))
                : null))))
    }

    // ── usage section ─────────────────────────────────────────────────────────
    function UsageSection(props) {
      const { rpc, available, t, onError } = props
      const [snapshot, setSnapshot] = useState(undefined)

      const load = useCallback(async () => {
        if (!available) return
        try {
          const value = await rpc('usage.tokenLedger', {}, 30_000)
          setSnapshot(value?.snapshot ?? null)
        } catch (error) { setSnapshot(null); onError(error) }
      }, [available, rpc, onError])
      useEffect(() => { void load() }, [load])

      // 账本按日聚合：把今天那一行的各 provider 汇总起来（本插件只会有一条渠道）。
      const today = useMemo(() => {
        const days = snapshot?.days ?? {}
        const key = Object.keys(days).sort().at(-1)
        if (key === undefined) return null
        const rows = Object.values(days[key] ?? {})
        return {
          key,
          requests: rows.reduce((a, r) => a + Number(r?.requests ?? 0), 0),
          input: rows.reduce((a, r) => a + Number(r?.inputTokens ?? 0), 0),
          output: rows.reduce((a, r) => a + Number(r?.outputTokens ?? 0), 0),
          cache: rows.reduce((a, r) => a + Number(r?.cacheReadTokens ?? 0), 0),
        }
      }, [snapshot])

      const num = value => Number.isFinite(value) ? value.toLocaleString() : '—'

      return h('section', { className: 'ofm_sec' },
        h('div', { className: 'ofm_sech' },
          h('h3', null, t('usage.title')),
          h('span', { className: 'ofm_sp' },
            h('button', { type: 'button', className: 'ofm_btn', disabled: !available, onClick: () => void load() }, t('refreshPlain')))),
        snapshot === undefined
          ? h('div', { className: 'ofm_skeleton' })
          : today === null
            ? h('p', { className: 'ofm_note' }, t('usage.empty'))
            : h(Fragment, null,
              h('p', { className: 'ofm_secsub' }, `${t('usage.today')}：${today.key}`),
              h('div', { className: 'ofm_grid' },
                h('div', { className: 'ofm_stat' }, h('b', null, num(today.requests)), h('span', null, t('usage.requests'))),
                h('div', { className: 'ofm_stat' }, h('b', null, num(today.input)), h('span', null, t('usage.input'))),
                h('div', { className: 'ofm_stat' }, h('b', null, num(today.output)), h('span', null, t('usage.output'))),
                h('div', { className: 'ofm_stat' }, h('b', null, num(today.cache)), h('span', null, t('usage.cache'))))))
    }

    // ── settings page ─────────────────────────────────────────────────────────
    function SettingsPage(props) {
      const { ctx, locale } = props
      const d = dict(locale ?? document.documentElement.lang)
      const t = makeT(d)
      t.locale = locale ?? document.documentElement.lang
      const { available, rpc } = useChannelRpc(ctx)
      const summary = useAsync(() => api('/summary'), [])
      const [error, setError] = useState('')
      const [refreshSignal, setRefreshSignal] = useState(0)

      const onError = useCallback(err => {
        const message = err instanceof Error ? err.message : String(err)
        setError(message === 'no-connection' ? d['packFailed'] : message)
      }, [d])

      const pack = summary.data?.channels ?? { state: 'pending', error: '' }
      const packDown = summary.data !== undefined && pack.state === 'failed'

      return h('div', { className: 'ofm' },
        h('header', { className: 'ofm_head' },
          h('h2', null, d.title),
          h('p', null, d.subtitle),
          h('span', { className: 'ofm_headacts' },
            h('button', {
              type: 'button', className: 'ofm_btn',
              onClick: () => { void summary.reload(); setError('') },
            }, d.refresh))),
        summary.status === 'error'
          ? h('p', { className: 'ofm_err', role: 'alert' }, `${d.loadFailed}：${summary.error}`)
          : null,
        packDown
          ? h('p', { className: 'ofm_err', role: 'alert' }, `${d.packFailed}：${pack.error}`)
          : null,
        !available && summary.status === 'ready'
          ? h('p', { className: 'ofm_note' }, d.packPending)
          : null,
        error !== ''
          ? h('p', { className: 'ofm_err', role: 'alert' }, error)
          : null,
        h(AutoClaimCard, { key: 'auto', rpc, available: available && !packDown, t, onError, onRan: () => setRefreshSignal(n => n + 1) }),
        h(AccountSection, { key: 'accounts', rpc, available: available && !packDown, t, onError, refreshSignal }),
        h(ModelSection, { key: 'models', rpc, available: available && !packDown, t, onError }),
        h(UsageSection, { key: 'usage', rpc, available: available && !packDown, t, onError }))
    }

    // ── registration ──────────────────────────────────────────────────────────
    function localeTag(ctx) {
      try {
        const snapshot = typeof ctx.locale?.getLocale === 'function' ? ctx.locale.getLocale() : ctx.locale?.getSnapshot?.()
        const value = snapshot?.active ?? ctx.locale?.locale
        return typeof value === 'string' ? value : document.documentElement.lang || 'en'
      } catch { return 'en' }
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'codearts: dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-plugin', 'dsh-codearts')
        style.textContent = CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'codearts: styles')

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'codearts',
        order: 35,
        label: () => 'CodeArts',
        locale: NS,
      }, props => h(SettingsPage, { ...props, locale: localeTag(ctx), ctx })))
    }

    exports.apply = apply
    exports.inject = inject
    exports.name = 'codearts'
    // Headless test seams (same stub React the shell uses).
    exports.__test = { DICT, creditText, ago, expiryText, SettingsPage, AutoClaimCard, AccountSection, ModelSection, UsageSection, CSS, useChannelRpc, sameTransport }
    return module.exports
  },
})
