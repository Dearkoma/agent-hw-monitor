# Codex CLI 冒烟清单

1. 安装：`node src/cli/index.ts install --platform codex`（改 `~/.codex/hooks.json` 的 `PreToolUse/PostToolUse`，写 `~/.codex/prompts/hw-report.md`；写前备份）。
2. 启动 Codex CLI，让 agent 执行一次 `bash` 并修改一个文件。
3. 预期：
   - 调用结束后 `node src/cli/index.ts report --last` 有记录：峰值、完整 diff、命令输出、不可用项。
   - `/hw-report` 提示文件可用（模型运行 `report --last` 并展示输出）。
   - 状态栏摘要：**安装器不写**。Codex 0.171+ 的自定义状态栏是实验特性（`/experimental` 开启后由 MCP provider 提供），需手工配置或用 `node src/cli/index.ts statusline --platform codex` 手工接入。
4. 卸载：`node src/cli/index.ts uninstall --platform codex`，`hooks.json` 恢复安装前字节，prompt 文件删除。
5. 未验证：真实 Codex hooks 的 stdin 字段（按通用别名解析：`session_id/tool_use_id/tool_name/tool_input/tool_response/cwd`）；hook 配置是用户级 `~/.codex/hooks.json` 的依据来自文档（系统级另有 `/etc/codex/hooks.json` 与 Windows `%ProgramData%\OpenAI\Codex\hooks.json`）；自定义状态栏未实现。
