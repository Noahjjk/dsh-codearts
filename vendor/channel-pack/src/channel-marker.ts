/**
 * 网关渠道的**入口打标**：让记账层区分「直连」与「网关」两路流量。
 *
 * 本插件已裁到只剩 CodeArts 一条渠道，本机 OpenAI 网关整体移除，
 * 因此现在**没有任何调用方**会打标 —— 保留它只是为了让
 * `llm-register-compat.ts` 的记账口径（channel 字段）不出现分支差异：
 * 全部请求一律判为 `direct`，与移除前的行为逐字一致。
 */

/** 打在 `GenerateOptions` 上的网关标记（模块级唯一）。 */
export const GATEWAY_CHANNEL_MARK: unique symbol = Symbol('dsh.openai-gateway.channel')

/** 给网关即将发出的 `GenerateOptions` 打上渠道标记（原地打标，不复制对象）。 */
export function markGatewayChannel<T>(options: T): T {
  try {
    if (typeof options === 'object' && options !== null) {
      (options as { [GATEWAY_CHANNEL_MARK]?: true })[GATEWAY_CHANNEL_MARK] = true
    }
  } catch {
    // 极端入参（sealed Object 等）打不上就不打：记账层会保守记成 direct。
  }
  return options
}

/** 记账层读渠道：带标记 = `gateway`，否则 `direct`。 */
export function channelOfOptions(options: unknown): 'direct' | 'gateway' {
  return typeof options === 'object' && options !== null
    && (options as { [GATEWAY_CHANNEL_MARK]?: unknown })[GATEWAY_CHANNEL_MARK] === true
    ? 'gateway'
    : 'direct'
}
