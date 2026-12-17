# 一条命令安装 + 自动发版：设计

日期：2026-12-17　状态：待确认

## 为什么

现在别人要用 Crier 得 clone 仓库、装 pnpm、构建、加载未打包插件、手填路径注册 MCP。目标用户（海外独立开发者，用 Claude Code / Codex / Cursor）能接受**一条命令**，但不该再多。另外开源项目需要可重复的发版：npm 包和 Chrome 插件包由 CI 自动构建，带版本号和更新日志。

## 用户流程（目标）

1. Chrome 应用商店装 Crier。
2. 侧边栏显示 `npx -y crier-mcp setup`，点复制，终端运行。
3. 完成：插件自动连上（已有自动配对），右键回复可用。

升级：再跑一次 `npx -y crier-mcp@latest setup`。卸载：`npx -y crier-mcp uninstall`。

## 一、`crier-mcp setup`

1. **自安装到固定位置**：把自身（单文件 `cli.js`）复制到 `~/.crier/app/cli.js`，记下当前 `node` 的绝对路径（`process.execPath`）。之后所有配置都写 `"<node 绝对路径>" ~/.crier/app/cli.js`：
   - 不依赖 PATH（AI 客户端、开机启动项常常拿不到用户的 PATH）；
   - 启动不联网（`npx` 每次启动会查 registry，慢且离线不可用）。
   - 为此 `cli.js` 改为**全部打包进单文件**（ws、zod、MCP SDK 不再 external），npm 包运行时零依赖。
2. **注册到 AI 客户端**（检测到哪个注册哪个，已存在则更新为新路径，幂等）：
   - Claude Code：有 `claude` 命令 → `claude mcp remove crier -s user`（忽略不存在）再 `claude mcp add crier -s user -- <node> <cli>`。
   - Codex：`~/.codex/config.toml` 存在 → 替换或追加 `[mcp_servers.crier]` 段（只动这一段的文本，不重写整个文件）。
   - Cursor：`~/.cursor/mcp.json` 存在 → JSON 合并 `mcpServers.crier`（解析失败则跳过并提示，不覆盖）。
   - 一个都没找到 → 打印手动配置的写法，不算失败。
3. **开机自启（仅 macOS）**：写 `~/Library/LaunchAgents/dev.crier.daemon.plist`（`RunAtLoad`，`KeepAlive` 仅在异常退出时重启），`launchctl bootout` 旧的再 `bootstrap` 新的。Linux / Windows 跳过并说明“打开 AI 客户端时会自动启动”。
4. **自检**（逐项打勾输出）：
   - 后台在运行、协议版本一致；
   - `claude` 能找到（右键回复要用；找不到时提示设 `CRIER_REPLY_CMD`）；
   - 等插件连上，最多 60 秒（提示“打开 Chrome，确认已装 Crier”），超时给出原因而不是报错退出。
5. **Node 版本**：低于 20 直接退出并给 nodejs.org 链接。

`crier-mcp uninstall`：移除开机启动项、三个客户端里的 crier 条目、`~/.crier/app`；**保留**任务数据（`tasks.json`）并提示路径。

## 二、插件侧

- 引导页改成：一句说明 + `npx -y crier-mcp setup` 复制按钮 + “需要 Node 20+”；各客户端的手动配置、手动配对码折叠到“高级”里。
- **商店版扩展 ID**：Chrome 商店会给插件分配自己的 ID，不能沿用开发版 manifest 里固定的 `key`（商店不接受）。因此：
  - 构建分两种：`dev`（带 key，ID = `hffkcogcdjkdefihffnankihckimdpil`）和 `store`（去掉 key）。
  - 后台允许的扩展 ID 改为列表 `EXTENSION_IDS = [开发版 ID, 商店版 ID]`；商店版 ID 在首次上架后填入。自动配对、`/ext` 来源校验都按这个列表。

## 三、版本与发布（GitHub Actions）

**版本管理：release-please**。提交已在用 `feat:` / `fix:` 约定，release-please 据此：
- 在 main 上自动维护一个“发版 PR”：汇总 CHANGELOG、按语义化版本升号（`feat` → minor，`fix` → patch，0.x 期间 breaking 也只升 minor）；
- 整仓**一个版本号**，同步写进 `packages/mcp/package.json`、`packages/extension/package.json`（WXT 用它作为插件版本）、`packages/protocol/package.json`；
- 你合并这个 PR → 自动打 tag `vX.Y.Z` 并创建 GitHub Release。

**工作流**：
1. `ci.yml`：PR 和 main 推送时跑 `pnpm install --frozen-lockfile && pnpm test`（类型检查、单测、冒烟、hygiene）。并把它设为 main 保护规则的必过检查。
2. `release-please.yml`：main 推送时运行 release-please。
3. 发布（Release 创建后，同一工作流的后续 job）：
   - **npm**：构建 `packages/mcp`，`npm publish --provenance --access public`。用 npm 的 Trusted Publishing（GitHub OIDC），不存长期 token。
   - **插件包**：`wxt zip`（store 构建）生成 `crier-extension-vX.Y.Z.zip`，作为 Release 附件上传；dev 构建的 zip 也一并上传，方便手动加载。
   - **Chrome 商店上传**：第二阶段。首次上架必须人工提交；之后配置商店 API 凭据（client id / secret / refresh token 存 GitHub Secrets），由工作流自动上传新版本并提交审核。

## 你需要做的（一次性）

1. npm：注册/登录，首次手动发布一次（我准备好可直接 `npm publish` 的包），然后在 npmjs.com 给 `crier-mcp` 配置 Trusted Publisher（仓库 `xiangdong1987/crier`、工作流 `release-please.yml`）。
2. Chrome 商店：注册开发者账号（5 美元），首次上传 Release 里的 store zip 并填写商店信息（我准备描述、截图、隐私说明），拿到商店 ID 告诉我。
3. 第二阶段要自动上传时，按说明生成商店 API 凭据填进仓库 Secrets。

## 不做（这一期）

- Windows / Linux 开机自启。
- 本地安装的自动更新（重跑 setup 即可）。
- Claude Code 插件市场入口（以后可加，作为零终端的补充）。

## 留给实现者

- setup 输出的文案与排版；Codex TOML 段落替换的具体实现；LaunchAgent 日志路径（建议 `~/.crier/daemon.log`）。
