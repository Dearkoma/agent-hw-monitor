# Constraints

## 底线（每个改动都过）

- 不许为让改动变绿而放松本文件
- 不许新增抑制注释（`@ts-ignore` / `@ts-expect-error` / `eslint-disable`）
- 不许新增跳过的测试（`test.skip` / `todo` / 过滤测试名）
- 不许删测试或删断言；要删，先停下来报给用户
- 不许留半成品（未实现的桩、空 catch、占位 TODO）
- 源码里不许出现密钥/凭据
- 外部输入必须校验

## 命令（这就是「绿」的定义）

| 检查 | 命令 | 什么时候跑 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 每次改完 |
| 测试 | `npm test` | 每个任务收尾 |
| 打包检查 | `npm run build` | 每个任务收尾 |
| 三系统 CI | `.github/workflows/ci.yml` | push / PR / 手动触发 |
| skillport 类型检查 | `cd skillport && npm run typecheck` | 每次改完 |
| skillport 测试 | `cd skillport && npm test` | 每个任务收尾 |
| skillport 打包检查 | `cd skillport && npm run build` | 每个任务收尾 |
| skillport 三系统 CI | `.github/workflows/skillport-ci.yml` | push / PR / 手动触发 |

本地只跑类型检查与 `node --test`（Node 24 直接运行 TypeScript，无编译步骤）。三系统权威验证在 CI；当前基线：本地 Windows 全量通过（44/44），远端 CI（https://github.com/Dearkoma/agent-hw-monitor ，run 51794189222）Windows / macOS / Ubuntu 三系统全部通过。

## 范围说明

仓库里有两个包：

- 根目录 `agent-hw-monitor`（`package.json`、`tsconfig.json`、`.github/workflows/ci.yml`）：上表前四行是它的门，本次改动未修改它。
- `skillport/`（`package.json`、`.github/workflows/skillport-ci.yml`）：上表后四行是它的门；本次改动新增该包，没有放松根包的门。
