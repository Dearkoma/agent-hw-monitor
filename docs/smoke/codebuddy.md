# CodeBuddy Code 冒烟清单

1. 安装：`node src/cli/index.ts install --platform codebuddy`（改 `~/.codebuddy/settings.json` 的 `hooks.PreToolUse/PostToolUse` 与 `statusLine`，写 `~/.codebuddy/commands/hw-report.md`；写前备份）。
2. 在 CodeBuddy CLI 里用 `/hooks` 面板确认外部写入的 hooks 已审核生效（文档要求外部修改经面板审核）。
3. 让 agent 执行一次 `bash` 并修改一个文件。
4. 预期：
   - 底部状态栏出现 `CPU ▁▂… │ RAM … │ Δ n file(s) +a -d`。
   - `/hw-report` 输出峰值、完整 diff、命令输出。
5. 卸载：`node src/cli/index.ts uninstall --platform codebuddy`，`settings.json` 恢复安装前字节，命令文件删除。
6. 未验证：自定义斜杠命令目录 `~/.codebuddy/commands/` 是否被识别（未被识别时用 CLI `report --last`）；真实 CodeBuddy hooks 载荷字段。
