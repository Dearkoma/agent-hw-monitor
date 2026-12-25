# OpenCode 冒烟清单

1. 安装：`node src/cli/index.ts install --platform opencode`（往 `~/.config/opencode/opencode.json` 的 `plugins` 加入本仓库绝对路径，写前备份）。
2. 重启 OpenCode，确认插件加载（侧边栏出现 `HW Monitor` 区块）。
3. 在会话里让 agent 执行一次 `bash`（如 `node -e "setTimeout(()=>{}, 1500)"`）和一次写文件。
4. 预期：
   - 侧边栏 `HW Monitor` 显示 `CPU ▁▂… 百分比 │ RAM 已用/总量 │ … │ Δ n files +a -d`，每秒刷新。
   - 输入 `/hw 1` 打开面板，显示最近一次调用的峰值、完整 diff、命令输出；`/hw 2` 切到更早一次。
   - `node src/cli/index.ts report --last` 输出同一份记录。
5. 卸载：`node src/cli/index.ts uninstall --platform opencode`，`opencode.json` 恢复安装前字节。
6. 未验证：真实 OpenCode 版本兼容性（基于 V2 插件 API：`./server` 导出 + `ctx.tool.hook("execute.before"/"execute.after")`，`./tui` 导出侧边栏槽与 `/hw` 命令）；TUI 面板的滚动与宽度适配。
