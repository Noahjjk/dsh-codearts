# vendor/channel-pack — 上游免费渠道包的来源与再构建（已裁到 CodeArts）

本目录基于 [Jet（iJetLi）](https://gitee.com/iJetLi) 发布的 MIT 渠道实现
吸收并裁剪，由 `dsh-our-free-model` 的 Host 半身在独立 fiber 上挂载。

**本插件现在只保留华为云 CodeArts 一条渠道。** 上游包里的其余渠道
（LobsterAI、Qoder、Qoder 中国版、TRAE、Cline、Loomy、Raccoon、MiniMax Code、
ZCode、Gemini、OpenCode）的适配器、登录流程、积分协议与凭据刷新已整体移除；
本机 OpenAI 网关、浏览器集成、captcha 载体等仅服务于那些渠道的模块也一并删除。

- 上游作者：Jet（https://gitee.com/iJetLi）
- 吸收的提交：`345f0a07b22713c0ae189ca7d8b97ec4f64626c6`（2026-10-06）
- 许可证：MIT（见 `LICENSE`，与上游一致）

## 目录内容

| 路径 | 说明 |
| --- | --- |
| `src/` | 裁剪后的 TypeScript 源码（只剩 CodeArts 及其共享底座），便于审计与再构建 |
| `pack.js` | **插件运行时实际加载的代码**：由 `src/` 经 `scripts/build-channel-pack.mjs` 打成单文件（undici 内联，`@deepseek-ai/*` 保持外部） |
| `package.json`、`tsconfig.json` | 再构建所需的元数据 |

宿主提供的依赖（`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-credentials`、
`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`）不在此目录，按 Node 解析规则
从安装它的 profile 的 `node_modules` 取；缺少时渠道包整体降级（`/summary.channels`
报告 `state: "failed"` 与原因）。

## 再构建

```bash
# esbuild / jose / undici 放在仓库外，不引入插件运行依赖
npm install --prefix /tmp/ofm-build --no-package-lock --ignore-scripts esbuild@0.25.12 jose@6.2.13 undici@8.12.2
# esbuild 从 vendor/channel-pack/node_modules 解析 jose/undici，故先链过去
OFM_ESBUILD_DIR=/tmp/ofm-build node scripts/build-channel-pack.mjs
```

## 保留下来的共享底座

- `src/channel-pack-store.ts`：账号索引与模型黑名单的持久化（`$DSH_HOME/channel-pack/state.json`）；
- `src/account-pool.ts`：账号池与选号、限流标记；
- `src/direct-fetch.ts` / `src/channel-fetch.ts`：出网传输（含代理与插件出口）；
- `src/token-ledger.ts` / `src/dead-model-store.ts` / `src/settings-compat.ts`：跨版本兼容的记账与开关存储。

原先由上游提供的浏览器半身（`plugin-src/client`）与其设置页一直不在本目录，
界面由 `dsh-our-free-model` 自己的页面取代（渠道操作经 `/api/channel-pack` RPC 完成）。
