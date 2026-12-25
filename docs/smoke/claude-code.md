# Claude Code 冒烟清单

1. 安装：`node src/cli/index.ts install --platform claude-code`（改 `~/.claude/settings.json` 的 `hooks.PreToolUse/PostToolUse` 与 `statusLine`，写 `~/.claude/commands/hw-report.md`；写前备份）。
2. 启动 Claude Code，确认状态栏出现 `CPU ▁▂… │ RAM … │ …`。
3. 让 agent 执行一次 `bash`（如 `node -e "setTimeout(()=>{}, 1500)"`）并修改一个文件。
4. 预期：
   - 执行期间状态栏火花线滚动、CPU/内存数值变化。
   - 调用结束后状态栏变成 `idle │ CPU(last) ▁▂… │ RAM … │ Δ n file(s) +a -d`。
   - `/hw-report` 输出最近一次调用的峰值、完整 diff、命令输出。
5. 卸载：`node src/cli/index.ts uninstall --platform claude-code`，`settings.json` 恢复安装前字节，命令文件删除。

## 已实测（2026-12-25，Windows，Claude Code 2.1.353）

- 本机 Claude Code 默认找不到 Git Bash（PATH 上的 `bash` 是 WSL 的），需要设置 `CLAUDE_CODE_GIT_BASH_PATH=D:\Program Files\Git\bin\bash.exe` 后 hook 才能执行；这是 Claude Code 在 Windows 上的前提，不是插件问题。
- 安装后跑了一次真实会话（`claude -p ... --allowedTools Bash`），记录到 Bash 和 Read 两次调用：Bash 调用有 `Command: node smoke-run.js .`、输出 `smoke-ok`、`seed.txt` 的 `+1 -0` 完整 diff、6 个采样、采样进程峰值 RSS 61.3MB、GPU/整机 CPU/内存有值；Read 调用 `Δ no changes`。
- 状态栏命令实测输出：`idle │ CPU(last) ▁▆▅▄▄▄ 43% │ RAM 11.07G/15.85G │ GPU 39% │ tree 0%/88.0M │ Δ 1 file +1 -0`。
- 卸载后 `settings.json` 的 SHA256 与安装前一致，`hw-report.md` 与备份文件都已清理。
- 踩到并修掉的问题：Windows 上 hook 命令里的路径如果没加引号，Git Bash 会吞掉反斜杠（`G:\Skills\...` 变成 `G:Skills...`），安装器现在总是给路径加双引号；`bash.exe` 之前没被识别成 shell，导致进程树归因拿到的是 bash 的 PID，已修并补单测。
- 已知限制：进程树是 claude.exe 的全部后代，长时间存在的辅助子进程（MCP、LSP 等）也会被算进去；Windows 上 3 秒以内的短调用 `disk`/`network` 常被标不可用（typeperf 约 2 秒后才出首个数据）；温度不可用。
