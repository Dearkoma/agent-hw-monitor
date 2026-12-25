# Qwen Code 冒烟清单

1. 安装：`node src/cli/index.ts install --platform qwen`（改 `~/.qwen/settings.json` 的 `hooks.PreToolUse/PostToolUse` 与 `ui.statusLine`，写 `~/.qwen/commands/hw-report.toml`；写前备份）。
2. 启动 Qwen Code，让 agent 执行一次 `bash` 并修改一个文件。
3. 预期：
   - 底部状态栏出现 `CPU ▁▂… │ RAM … │ Δ n file(s) +a -d`（`refreshInterval: 1` 每秒刷新）。
   - `/hw-report` 输出峰值、完整 diff、命令输出。
4. 卸载：`node src/cli/index.ts uninstall --platform qwen`，`settings.json` 恢复安装前字节，命令文件删除。
5. 未验证：真实 Qwen hooks 的输入字段与项目级 hook 审批提示（用户级 `~/.qwen/settings.json` 可能需要在 `/hooks` 里确认）。
