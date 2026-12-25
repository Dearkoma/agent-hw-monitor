# agent-hw-monitor

给 AI coding agent 用的实时硬件监测插件：AI 每次调用工具时，按 0.5 秒采集整机与这次调用进程树的 CPU/内存、GPU/显存、磁盘 IO、网络、温度，同时记录这次调用改了哪些文件（含完整 diff）和执行了什么命令、输出了什么。界面嵌在 agent 平台自己的界面里。

支持 9 个平台：OpenCode、Claude Code、Codex CLI、Gemini CLI、Antigravity CLI、DeepSeek Harness、Kimi Code CLI、Qwen Code、CodeBuddy Code。

## 安装

```bash
# 用 Node 24 直接运行，无需编译
node <本目录>/src/cli/index.ts install --platform all
# 只装某个平台
node <本目录>/src/cli/index.ts install --platform claude-code
# 卸载（恢复安装前备份的配置）
node <本目录>/src/cli/index.ts uninstall --platform claude-code
# 查看已支持的平台
node <本目录>/src/cli/index.ts platforms
```

安装器会先把原配置备份成 `<文件>.ahm-backup`（原文件不存在则写 `<文件>.ahm-created` 标记），卸载时按备份字节级恢复。

## 看结果

```bash
node <本目录>/src/cli/index.ts report            # 最近调用列表
node <本目录>/src/cli/index.ts report --last     # 最近一次调用：峰值、完整 diff、命令输出
node <本目录>/src/cli/index.ts report --call <id>
node <本目录>/src/cli/index.ts report --last --json
```

各平台界面入口：

| 平台 | 界面 |
|---|---|
| OpenCode | 侧边栏 `sidebar.content` 实时摘要 + 最近调用；`/hw <n>` 打开面板看完整 diff 和命令输出 |
| DeepSeek Harness | Web UI 左侧栏 HW 图标打开主面板：实时曲线、点选调用看完整 diff 和命令输出 |
| Claude Code | 底部状态栏迷你曲线 + `/hw-report` 看最近一次调用详情 |
| Qwen Code | `ui.statusLine` 底部状态栏迷你曲线 + `/hw-report` |
| CodeBuddy Code | 底部状态栏迷你曲线 + `/hw-report` |
| Antigravity CLI | 底部状态栏迷你曲线 + CLI `report --last` |
| Kimi Code CLI | `[status_line]` 底部迷你曲线 + CLI `report --last` |
| Gemini CLI | 无自定义状态栏；`/hw-report` 斜杠命令 + CLI `report --last` |
| Codex CLI | hooks + `/hw-report` 提示文件；自定义状态栏是实验特性，安装器不写 |

## 配置

配置文件：`<数据目录>/config.json`，数据目录默认 `~/.agent-hw-monitor`，可用环境变量 `AGENT_HW_MONITOR_DIR` 或 `--data-dir` 覆盖。

```json
{
  "sampleIntervalMs": 500,
  "retentionDays": 3,
  "maxOutputBytes": 65536,
  "snapshot": {
    "maxFileSizeBytes": 2097152,
    "maxTotalBytes": 209715200,
    "exclude": ["my-build-dir"]
  }
}
```

- 采样只发生在工具调用窗口内，采样进程随调用启动、结束即退出；实测峰值 RSS 约 66MB（约束 < 100MB）。
- 所有工具调用都采样；读类工具跳过快照，只记录硬件与输出。
- git 仓库用 `git stash create` + `git diff` 算改动；非 git 目录用调用前内容寻址快照对比，排除 `.git`、`node_modules`、`dist` 等，超上限的文件标 `truncated` 且 diff 不可用，二进制只记 `binary`。
- 数据只写本地，源码不含任何网络上传代码。
- 默认保留 3 天，每次调用结束时清理过期记录。

## 各平台细节与已知限制

见 [docs/adapters.md](docs/adapters.md) 和 [docs/smoke/](docs/smoke/)。已知限制：

- Windows 上磁盘 IO / 网络 / swap 依赖常驻 `typeperf` 流（1 秒刷新，约 2 秒后出首个数据），很短的调用可能把这几项标为不可用。
- 温度在 Windows/macOS 上通常不可用（需要管理员/额外权限），标记为不可用。
- GPU：NVIDIA 走 `nvidia-smi`（三平台）；Linux AMD 走 systeminformation；macOS Apple 走 `system_profiler`（仅型号/显存，无利用率）；Windows AMD 无快速数据源。
- Codex CLI 自定义状态栏是 0.171+ 实验特性（MCP provider），安装器未写。
- 真实平台冒烟测试尚未执行（见各平台 `docs/smoke/*.md`）。

## 开发

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test "test/**/*.test.ts"（Node 24 直接跑 TS）
npm run build       # npm pack --dry-run
```

CI 工作流 `.github/workflows/ci.yml` 在 Ubuntu / Windows / macOS 三系统上跑上面三条命令。仓库还没有远端，CI 尚未实际运行。
