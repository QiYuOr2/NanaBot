# NanaBot 开发约定

NanaBot 是基于 pnpm workspace 与 Vite+（`vp`）的 TypeScript Monorepo，包含机器人主程序 `apps/bot`、Nuxt 4 管理面板 `apps/site` 及共享包 `packages/*`。功能与配置见 `README.md` 与 `nana.config.yaml.example`。

## 工具链与常用命令（仓库根目录）

本项目使用 Vite+（`vp`）统一管理构建、格式化、Lint 与测试。`vp <cmd>` 调用内置命令，`vp run <script>` 调用 `package.json` / `vite.config.ts` 任务。

- `vp install` —— 安装或同步依赖（拉取更新后先执行）
- `vp check` —— 格式化、Lint 与类型检查（改动后必跑）
- `vp test` —— 运行全仓 Vitest 测试（改动后必跑）
- `pnpm build:bot` / `pnpm build:site` —— 构建 bot / site
- `pnpm dev:site` —— 启动 site 开发服务器
- `pnpm app <list|build|deploy|start|restart|stop|delete|logs> [应用名...|all]` —— 按应用管理构建与 PM2 进程

> 工具链或环境异常时可用 `vp env doctor` 诊断。

## 模块边界

- **单一职责**：`src/` 按职责拆分，`index.ts` 仅作统一导出，不写业务逻辑。
- **共享收口**：环境变量名、数据库文件名、推送目的（`PUSH_LOG_PURPOSES` / `PUSH_PURPOSE_LABELS`）等常量放 `@nana/constants`；项目根定位、口令读取（`readProjectAuthToken`）等通用逻辑放 `@nana/utils`。
- **依赖隔离**：
  - `@tencent-connect/qqbot-*` 仅由 `@nana/qq` 依赖，该包不得依赖 NapCat、配置、存储或 bot 业务。
  - `@nana/wordcloud`、`@nana/live-summary` 保持纯计算，不依赖 QQ 通道。
  - `apps/site` 不得依赖 `@nana/qq` 或读取机器人密钥；发信等机器人动作必须经 bot 本机控制接口转发。
- **原生依赖**：`@node-rs/jieba`、`@resvg/resvg-js` 在 `apps/bot` 构建配置中必须保持 external。

## 核心不变量

- **账号与通道隔离**：`up[].qqAccount` 必须显式指定，不做默认回退；通道以 `accounts[].provider` 为准；单账号停用、缺凭据或失败时只跳过自身，绝不转发到其他账号或切换通道。
- **发送失败与 `@all` 语义**：官方与 NapCat 通道无论成败均写推送日志，失败须抛出原始错误；官方 `{@all}`（`<qqbot-at-everyone />`）仅在因每日次数/额度限制失败时由业务层去掉提醒降级重发并向管理群发简化提示，其余权限或错误仍严禁降级。
- **配置编辑保注释**：通过 `@nana/config` 原子更新 `nana.config.yaml` 时保留原有注释；群映射发送时实时读取，无需重启 bot。
- **安全与脱敏**：
  - `apps/site` 除登录鉴权、`/api/health` 与 `/api/status` 外，其余页面与 API 均受 `NANA_AUTH_TOKEN` 保护；日志接口必须拒绝路径越界与符号链接。
  - 绝不向接口或日志输出密钥与凭据（`AppSecret`、`BILIBILI_COOKIE`、管理口令等）；绝不提交 `.env`、`nana.config.yaml`、`db/*.sqlite`、`logs/`。

## 测试规范

- 测试目录为 `tests/`（`apps/bot` 为 `test/`），统一从 `vite-plus/test` 导入测试 API。
- 涉及存储、配置或文件系统的测试必须使用临时目录隔离，不得读写项目根目录的真实 `db/` 或 `nana.config.yaml`。

## 协作与交付

- 一次只做当前任务；发现范围外的问题只记录，不顺手修改或重构。
- 需求与现有文档或接口约定冲突时，先说明并确认，不自行拍板。
- 外部输入只在入口校验一次，不为猜测出来的低概率边界增加复杂度；排障先取一手事实（日志、返回值、最小复现）再改代码。
- 界面改动以真实渲染结果验收，不写像素/坐标单测；说明文档只写已实现现状，计划放 `docs/plan/`。
- 完成后简短交代：改了什么、实际跑了哪些验证（如 `vp check` / `vp test`，未验证项明确标出）；确有风险或遗留问题再提，无则省略。
