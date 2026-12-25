# 适配器接口

核心（采样、改动追踪、存储、报告、安装器备份）与平台无关；每种平台只需要一个适配器。新增平台不改核心。

## 适配器契约

每个适配器在 `src/adapters/registry.ts` 注册，形状来自 `src/adapters/types.ts` 的 `Adapter`：

| 字段/方法 | 作用 |
|---|---|
| `id` | 平台 ID，必须在 `PLATFORM_IDS` 里，也是 `--platform` 的取值和记录里的 `platform` |
| `displayName` | 展示名 |
| `supportsStatusline` | 该平台是否由安装器写入自定义状态栏命令 |
| `install(home, cmd)` | 把 hook、状态栏、斜杠命令写进平台配置，返回碰过的文件；写前用 `backupAndWrite`/`writeJson`/`appendBlock` 备份。例外：DeepSeek Harness 委托 `dsh plugin --profile web add link:<包目录>`（由 pnpm 管理 profile 的 package.json 与依赖），不走文件备份 |
| `uninstall(home)` | 用 `restoreBackup` 恢复安装前状态；DeepSeek Harness 走 `dsh plugin remove` |

`cmd: CliCommands` 提供要写进平台配置的命令串：`hookPre(platform)`、`hookPost(platform)`、`statusline(platform)`、`report()`、`packageRoot`。

## 两类接入方式

### 1) Hook + 状态栏类（Claude Code、Codex、Gemini、Antigravity、Kimi、Qwen、CodeBuddy）

1. 平台在工具调用前执行 `cmd.hookPre(id)`，后执行 `cmd.hookPost(id)`，事件 JSON 走 stdin。
2. 两个命令都进 `src/adapters/shared/hooks.ts` 的 `runHook`：`parseHookPre`/`parseHookPost` 用别名兼容各家字段：
   - 会话：`session_id` / `sessionId` / `conversation_id` / `thread_id`
   - 调用：`tool_use_id` / `toolUseId` / `call_id` / `callId`
   - 工具：`tool_name` / `toolName` / `name` / `tool`
   - 输入：`tool_input` / `toolInput` / `input` / `arguments` / `args`
   - 工作目录：`cwd` / `workspace.current_dir` / `workspace.project_dir`
   - 输出：`tool_response` / `toolResponse` / `tool_output` / `result`（或含 `stdout`/`stderr`/`exitCode` 的对象）
3. 若平台字段差异大，在对应适配器里加一层转换，再调用 `startCall`/`finishCall`（`src/core/call.ts`）。
4. 状态栏命令走 `agent-hw-monitor statusline --platform <id>`，从 stdin JSON 取 `cwd`，读项目目录下的 `active.json` → 最新调用的 `samples.jsonl` 与 `last-change.txt`，输出一行摘要。
5. 斜杠命令：写提示文件让模型运行 `agent-hw-monitor report --last`（Markdown 或 TOML 格式按平台）。

### 2) 进程内插件类（OpenCode、DeepSeek Harness）

- 工具开始事件里调用 `startCall({ platform, sessionId, toolUseId, toolName, cwd, command, readOnly, agentPid: process.pid, config })`；结束事件里调用 `finishCall({ platform, sessionId, toolUseId, output: { text, exitCode }, config })`。
- `readOnly: isReadOnlyTool(toolName)` 为真时跳过快照。
- 所有调用都包 try/catch，只写 stderr，绝不把异常抛回 agent。
- 界面直接读核心存储：`buildMonitorView(dataDir, cwd, selected)` 返回 `{ statusLine, calls, selectedIndex, detail }`；需要跨进程（如 DSH 浏览器端）时在宿主注册只读 HTTP 路由并做回环 + 同源校验。

## 新增平台检查清单

- [ ] 在 `src/adapters/types.ts` 的 `PLATFORM_IDS` 加 ID
- [ ] 新建 `src/adapters/<平台>/index.ts` 实现 `Adapter`
- [ ] 在 `src/adapters/registry.ts` 注册
- [ ] 在 `test/adapters/` 加测试：安装/备份/卸载字节级恢复、hook 载荷驱动产生记录、状态栏或斜杠命令输出
- [ ] 在 `docs/smoke/<平台>.md` 写真实环境冒烟步骤
- [ ] 不需要改 `src/core/*`
