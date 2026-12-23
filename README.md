<div align="center">

# NanaBot

**B 站直播 / 动态监控 QQ 机器人与可视化运维面板**

支持 **QQ 官方 Bot API** 与 **NapCat WebSocket** 双通道多账号混合运行，内置弹幕词云、AI 直播摘要与 Nuxt 4 控制台。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.18.0-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11.20.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Nuxt 4](https://img.shields.io/badge/Nuxt-4-00DC82?logo=nuxt&logoColor=white)](https://nuxt.com/)
[![Build Bot](https://github.com/QiYuOr2/NanaBot/actions/workflows/bot.yml/badge.svg)](https://github.com/QiYuOr2/NanaBot/actions/workflows/bot.yml)
[![Build Site](https://github.com/QiYuOr2/NanaBot/actions/workflows/site.yml/badge.svg)](https://github.com/QiYuOr2/NanaBot/actions/workflows/site.yml)

[核心特性](#核心特性) · [架构](#架构) · [快速开始](#快速开始) · [配置说明](#配置说明) · [Web 控制台](#web-控制台) · [开发与运维](#开发与运维)

</div>

---

## 核心特性

- **B 站直播监控**：多房间开播、下播与超管切断通知，支持自定义模板与 `{@all}`；内置断流防抖宽限期（默认 5 分钟）与异常中断宽限期（默认 10 分钟），短时断流续播不断场、不重复 `@全体`。
- **UP 主动态监控**：独立轮询视频、图文与专栏动态，首次启用仅同步基线不刷屏，支持去重持久化、图片失败降级文本及 `BILIBILI_COOKIE` 防风控。
- **双通道多账号隔离**：同一进程同时运行多个 **QQ 官方机器人** 与 **NapCat** 实例，连接、管理群与日志完全隔离，单账号异常互不影响。
- **弹幕词云与 AI 摘要**：开播自动录制弹幕至 SQLite，下播自动生成词云图推送到群；可选配置 DeepSeek 生成基于弹幕的直播摘要。
- **指令互动与榜单查询**：内置 `/status`、`/live`、`/rank`（App Store 畅销榜与免费/付费榜查询，支持 DeepSeek 自然语言工具调用）、`/help` 指令与自定义自动回复规则；支持断连确认后的邮件（SMTP）与 Bark 离线告警。
- **Web 运维控制台**：Nuxt 4 面板集中管理直播状态、弹幕词云、推送日志、项目日志、服务器状态及官方 QQ 群 `openid` 在线绑定。

## 架构

![NanaBot 工程架构图](./docs/architecture/nanabot-architecture.svg)

基于 pnpm workspace + [Vite+](https://viteplus.dev)（`vp`）的 TypeScript Monorepo：

- **`apps/bot`**：机器人核心进程（双通道连接、直播/动态监控、弹幕录制、词云/摘要、离线告警与本机控制接口）。
- **`apps/site`**：Nuxt 4 Web 控制台，共享根目录配置与 `db/*.sqlite`，不接触机器人密钥，测试发信经本机控制接口转发。
- **`packages/*`**：拆分为 `bilibili-api`、`monitor`、`qq`、`napcat`、`wordcloud`、`live-summary`、`storage`、`config`、`notify`、`offline-detector`、`constants`、`utils`。

## 快速开始

环境要求：**Node.js `>= 22.18.0`**、**pnpm `11.20.0`**，以及 QQ 官方机器人凭据或可用的 [NapCat](https://github.com/NapNeko/NapCatQQ) WebSocket 服务。

```bash
# 1. 克隆并安装依赖
git clone https://github.com/QiYuOr2/NanaBot.git
cd NanaBot
pnpm install

# 2. 复制环境变量与配置模板
cp .env.example .env
cp apps/bot/.env.example apps/bot/.env
cp apps/site/.env.example apps/site/.env
cp nana.config.yaml.example nana.config.yaml
```

填写必要配置：

1. **根目录 `.env`**：设置全站与控制接口共用的 `NANA_AUTH_TOKEN`（至少 16 位）。
2. **`apps/bot/.env`**：填写 QQ 官方机器人的 `QQ_BOT_APP_ID` / `QQ_BOT_APP_SECRET`（也可运行 `vp run @nana/bot#qq:bind` 扫码写入），或 NapCat 的 `NC_WS_URL` / `NC_ACCESS_TOKEN`。
3. **`nana.config.yaml`**：配置 `accounts`（QQ 账号）与 `up`（监控主播/UP 主）。

启动服务：

```bash
# 本地运行 Bot / Web 面板
pnpm build:bot && node apps/bot/dist/index.mjs
pnpm dev:site

# 或使用 PM2 一键构建并启动全部服务
pnpm app deploy all
```

## 配置说明

完整配置项与注释见 [`nana.config.yaml.example`](./nana.config.yaml.example)。修改凭据、账号通道或主播归属需重启 Bot；通过 Web 面板修改官方群映射实时生效。

- **账号路由**：每个主播需通过 `up[].qqAccount` 显式指定发送账号；`accounts[].enabled: false` 可停用账号而保留配置。
- **直播宽限期**：顶层 `liveMonitor`（及单主播 `liveMonitorConfig`）支持配置 `gracePeriodSeconds`（超管切断 / 不足 30 分钟宽限期，默认 `600`）、`disconnectGracePeriodSeconds`（正常时长断流防抖宽限期，默认 `300`）与 `minNormalLiveSeconds`（默认 `1800`）。
- **直播与动态独立**：`up[].live` 与 `up[].dynamic` 互不依赖，可单独开启。

<details>
<summary><strong>QQ 官方机器人接入要点</strong></summary>

1. 在 [QQ 开放平台](https://q.qq.com/) 创建机器人，写入 `QQ_BOT_APP_ID` / `QQ_BOT_APP_SECRET`（或运行 `vp run @nana/bot#qq:bind <accountId>`）。
2. 启动 Bot 后在目标群 `@机器人` 发任意消息，再在 Web 面板「设置 → QQ 群映射」绑定 `openid`（或离线运行 `vp run @nana/bot#qq:discover <accountId>`）。
3. 需由群主开启「机器人主动在群聊内发言」；使用 `{@all}` 要求机器人为群管理员（每群每天限 1 次；因次数受限失败时自动去掉提醒降级重发并简报管理群，其余权限失败不降级）。

详见 [`@nana/qq` 文档](./packages/qq/README.md)。

</details>

<details>
<summary><strong>环境变量速查</strong></summary>

| 文件             | 变量名                                                | 说明                                                     |
| ---------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| `.env`           | `NANA_AUTH_TOKEN`                                     | **必填**，全站登录与 Bot 控制接口口令（≥ 16 位）         |
| `.env`           | `NANA_BRIDGE_TOKEN`                                   | 可选，私聊桥接专用口令（需与 `apps/bot/.env` 一致）      |
| `apps/bot/.env`  | `QQ_BOT_APP_ID` / `QQ_BOT_APP_SECRET`                 | QQ 官方机器人凭据                                        |
| `apps/bot/.env`  | `NC_WS_URL` / `NC_ACCESS_TOKEN`                       | NapCat WebSocket 地址与 Token（`NC_DEBUG=1` 开启调试）   |
| `apps/bot/.env`  | `BILIBILI_COOKIE`                                     | 可选，动态监控 B 站 Cookie（匿名遇 HTTP 412 风控时使用） |
| `apps/bot/.env`  | `DEEPSEEK_API_KEY`                                    | 可选，DeepSeek 直播弹幕摘要                              |
| `apps/bot/.env`  | `SERVER_EMAIL` / `SERVER_EMAIL_PASSWORD` / `BARK_KEY` | 可选，SMTP 邮件与 Bark 离线告警                          |
| `apps/bot/.env`  | `NANA_BOT_CONTROL_PORT`                               | 可选，控制接口端口（默认 `6365`）                        |
| `apps/site/.env` | `NANA_BOT_CONTROL_URL`                                | 可选，Bot 控制接口地址（默认 `http://127.0.0.1:6365`）   |

</details>

## Web 控制台

除登录页与 `/api/health`、`/api/status` 公开探针外，所有页面均受 `NANA_AUTH_TOKEN` 保护：

| 路由                  | 功能                                                     |
| --------------------- | -------------------------------------------------------- |
| `/` · `/monitor`      | 实时直播状态、推送时间轴与监控详情                       |
| `/danmu`              | 场次弹幕记录、词云图与 AI 直播摘要（支持补生成）         |
| `/pushes` · `/alerts` | 群推送历史、离线告警状态与恢复记录                       |
| `/logs` · `/system`   | `logs/` 全局与分账号日志查看、服务器硬件状态             |
| `/settings`           | 官方 QQ 群 `openid` 在线绑定（保留 YAML 注释）与发信测试 |

## 开发与运维

| 命令                                   | 说明                                                                |
| -------------------------------------- | ------------------------------------------------------------------- |
| `vp check` / `vp test`                 | 格式化、Lint、类型检查 / 运行全仓 Vitest 测试                       |
| `pnpm build:bot` / `pnpm build:site`   | 构建 Bot / Web 面板                                                 |
| `pnpm dev:site`                        | 启动 Web 面板开发服务器                                             |
| `pnpm app deploy <bot\|site\|all>`     | 独立构建并重启 PM2 进程（支持 `--stop-before-build`、`--no-build`） |
| `pnpm app <list\|restart\|stop\|logs>` | 查看与管理 PM2 进程及日志                                           |

<details>
<summary><strong>GitHub Actions 自动部署（CI/CD）</strong></summary>

推送至 `main` 会自动触发 [`.github/workflows/bot.yml`](./.github/workflows/bot.yml) 与 [`.github/workflows/site.yml`](./.github/workflows/site.yml) 构建 Linux x64 产物；在仓库 Secrets 配置 `DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_SSH_KEY`、`DEPLOY_PATH`（及可选 `DEPLOY_PORT`）后会自动 SSH 部署，健康检查失败自动回滚。

</details>

**更多文档**：[动态监控设计](./docs/design/bilibili-dynamic-monitor.md) · [弹幕词云方案](./docs/plan/danmu-wordcloud.md) · [`@nana/qq`](./packages/qq/README.md) · [变更记录](./docs/changes/README.md)

---

本项目基于 [MIT License](./LICENSE) 开源，仅供学习交流使用，请遵守 B 站及 QQ 开放平台相关规范。
