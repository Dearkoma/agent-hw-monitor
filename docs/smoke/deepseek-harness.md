# DeepSeek Harness 冒烟清单

1. 安装：`node src/cli/index.ts install --platform deepseek-harness`（执行 `dsh plugin --profile web add link:<本仓库目录>`；需要本机有 `dsh` 和 pnpm）。
2. 启动 `dsh web`，确认 Web UI 左侧栏出现 `HW` 图标（或 `Hardware Monitor`）。
3. 让 agent 执行一次 `bash` 并修改一个文件。
4. 预期：
   - 点左侧 `HW` 打开 Hardware Monitor 面板：上一行是 `CPU ▁▂… │ RAM … │ Δ …`，下面是调用列表；点击某次调用下方 `pre` 区显示完整 diff、命令和输出；每秒刷新。
   - `node src/cli/index.ts report --last` 输出同一记录。
5. 卸载：`node src/cli/index.ts uninstall --platform deepseek-harness`（执行 `dsh plugin --profile web remove agent-hw-monitor`）。
6. 未验证/可能变化：DSH 仍是 preview，`tools/pre-execute`/`tools/post-execute` 的 `execution` 字段名（按 `name/id/sessionID/arguments/cwd` 及别名解析）；Web UI 客户端半边按社区实测的 `window.__ModuleLoader__.load({ id: 'agent-hw-monitor', factory(require) { ... return { inject: ['slots'], apply(ctx) } } })` 与 `slots.register({ name: 'main', key }, Component)` / `sidebar.panellist` 写法；宿主路由 `/agent-hw-monitor/api/view` 只允许回环同源访问；如果宿主 `webServer` 服务名变化，面板会拿不到数据但 hooks 仍工作。
