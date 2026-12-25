# Claude Code 冒烟清单

1. 安装：`node src/cli/index.ts install --platform claude-code`（改 `~/.claude/settings.json` 的 `hooks.PreToolUse/PostToolUse` 与 `statusLine`，写 `~/.claude/commands/hw-report.md`；写前备份）。
2. 启动 Claude Code，确认状态栏出现 `CPU ▁▂… │ RAM … │ …`。
3. 让 agent 执行一次 `bash`（如 `node -e "setTimeout(()=>{}, 1500)"`）并修改一个文件。
4. 预期：
   - 执行期间状态栏火花线滚动、CPU/内存数值变化。
   - 调用结束后状态栏出现 `Δ n file(s) +a -d`。
   - `/hw-report` 输出最近一次调用的峰值、完整 diff、命令输出。
5. 卸载：`node src/cli/index.ts uninstall --platform claude-code`，`settings.json` 恢复安装前字节，命令文件删除。
6. 未验证：真实 Claude Code 的 hook 载荷字段（按 `session_id/tool_use_id/tool_name/tool_input/tool_response/cwd` 解析）与 statusLine 的 `refreshInterval` 实际刷新表现。
