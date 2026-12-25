# Gemini CLI 冒烟清单

1. 安装：`node src/cli/index.ts install --platform gemini`（改 `~/.gemini/settings.json` 的 `hooks.BeforeTool/AfterTool`，写 `~/.gemini/commands/hw-report.toml`；写前备份）。
2. 启动 Gemini CLI（企业付费账号可用），让 agent 执行一次 `bash` 并修改一个文件。
3. 预期：
   - 调用结束后 `node src/cli/index.ts report --last` 有记录。
   - `/hw-report` 斜杠命令输出最近一次调用的峰值、完整 diff、命令输出。
   - **没有**自定义状态栏：Gemini CLI 的 footer 只支持内置项，安装器不写 `statusLine`。
4. 卸载：`node src/cli/index.ts uninstall --platform gemini`，`settings.json` 恢复安装前字节，命令文件删除。
5. 未验证：Gemini hooks 的输入字段（`BeforeTool/AfterTool` 载荷按 snake_case 别名解析）；自定义命令 TOML 的 prompt 让模型执行命令的实际效果。
