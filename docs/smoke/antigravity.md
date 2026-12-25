# Antigravity CLI 冒烟清单

1. 安装：`node src/cli/index.ts install --platform antigravity`（改 `~/.gemini/config/hooks.json` 加命名 hook `agent-hw-monitor`，改 `~/.gemini/antigravity-cli/settings.json` 的 `statusLine`；写前备份）。
2. 启动 `agy`，让 agent 执行一次 `bash` 并修改一个文件。
3. 预期：
   - 状态栏出现 `CPU ▁▂… │ RAM … │ Δ n file(s) +a -d`（Antigravity 在状态变化时运行脚本，最多每 300ms 一次）。
   - `node src/cli/index.ts report --last` 输出峰值、完整 diff、命令输出。
4. 卸载：`node src/cli/index.ts uninstall --platform antigravity`，两个文件恢复安装前字节。
5. 未验证：真实 `agy` 的 hooks 载荷字段与 `matcher: "*"` 是否匹配全部工具（文档示例是具体工具名）；hooks.json 顶层按 hook 名分组的格式来自官方文档。
