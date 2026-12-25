# Node/TypeScript 单包实现

整个插件用一个 Node/TypeScript 包交付：核心采样、改动追踪、存储、CLI 安装器和各平台适配器都在同一个包里；OpenCode 和 DeepSeek Harness 的插件入口直接用 TypeScript，其余平台通过 hooks 调用同一个 CLI。本地不编译，类型检查、单测和构建都在 CI 上跑。

考虑过的选项：Python + psutil（采硬件指标最省事，但 OpenCode 插件要再包一层 TS 去启动 Python）；Go/Rust 单二进制（零运行时依赖、内存最低，但本地没有编译环境，只能靠 CI 出包，迭代慢）。代价是 Node 采样进程的内存要控制在 100MB 以内，需要实测。
