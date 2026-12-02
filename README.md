# dsh-our-free-model

DeepSeek Harness 插件：**只做华为云 CodeArts 一条渠道**。

装上并登录一次华为云账号，就能在 DSH 里直接使用 CodeArts 的模型
（DeepSeek / GLM / openPangu 等），并附带：

- **账号池**：多账号登录、启停、排序、测试、续期（`refresh_token` + DPoP 静默续期）；
- **每日积分**：一键领取 CodeArts「每日签到得积分」活动，含自动签到开关；
- **实时积分**：每个账号的剩余积分、资源包明细；
- **模型开关**：哪些模型出现在对话的模型选择器里（含已失效模型的恢复入口）；
- **Token 用量**：按日聚合的请求 / 输入 / 输出 / 缓存读数。

## 目录

| 路径 | 说明 |
| --- | --- |
| `index.js` | Host 半身：挂载 `vendor/channel-pack`，并暴露 `/api/our-free-model/summary` |
| `client.js` | 浏览器半身：一个 CodeArts 设置页（账号 / 积分 / 模型 / 用量） |
| `vendor/channel-pack/` | 裁剪后的渠道包源码与产物（`src/` 可再构建，`pack.js` 是运行时实际加载的单文件） |
| `scripts/build-channel-pack.mjs` | 由 `vendor/channel-pack/src` 重新打包 `pack.js` |

## 安装

```bash
dsh plugin --profile desktop add Noahjjk/dsh-our-free-model-codearts
# 或在 DSH GUI 的插件市场里用仓库地址安装
```

装好后打开「设置 → CodeArts」，用华为云账号登录一次即可。

## 再构建渠道包

```bash
npm install --prefix /tmp/ofm-build --no-package-lock --ignore-scripts esbuild@0.25.12 jose@6.2.13 undici@8.12.2
# 让 esbuild 能解析 jose/undici：临时把依赖目录链到 vendor/channel-pack/node_modules
OFM_ESBUILD_DIR=/tmp/ofm-build node scripts/build-channel-pack.mjs
```

## 许可证

MIT。渠道包源自 [Jet（iJetLi）](https://gitee.com/iJetLi) 的 MIT 实现并裁剪，
出处见 `vendor/channel-pack/NOTICE.md`。
