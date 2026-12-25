# Kimi Code CLI 冒烟清单

1. 安装：`node src/cli/index.ts install --platform kimi`（向 `~/.kimi-code/config.toml` 追加 `[[hooks]]`，向 `~/.kimi-code/tui.toml` 追加 `[status_line] command`；标记块可重复安装，写前备份）。
2. 启动 Kimi Code CLI，让 agent 执行一次 `bash` 并修改一个文件。
3. 预期：
   - 底部状态栏出现 `CPU ▁▂… │ RAM … │ Δ n file(s) +a -d`。
   - `node src/cli/index.ts report --last` 输出峰值、完整 diff、命令输出。
4. 卸载：`node src/cli/index.ts uninstall --platform kimi`，两个 toml 恢复安装前字节。
5. 未验证：`[[hooks]]` 的 `matcher = ".*"` 是否匹配全部工具（文档示例是正则）；`tui.toml` 路径按文档描述（`~/.kimi-code/tui.toml` 的 `[status_line] command`）。
