# Sandclave

纯 Go 构建、单二进制、可自托管的 LLM 智能体运行时，内置 TypeScript/JS 循环。

## 它是什么

Sandclave 运行由 LLM 驱动的智能体：它们会记忆、会调用工具、能执行 Shell 命令、能调度后台任务、能与其他智能体对话，也能通过 Webhook、`github`、Telegram、QQ、OneBot v11/v12、飞书/Lark、企业微信、Discord、Slack、邮件以及 OpenAI 兼容客户端为用户提供服务。每个智能体都在 YAML 中声明式定义；默认行为之外的一切都来自可热重载的 TypeScript/JS 插件，这些插件挂接在核心暴露的版本化接口上。

## 设计原则

- **核心提供能力，插件提供行为，YAML 负责接线。**
- **每个会话一个 VM 状态** —— actor 模型，只通过消息通信。
- **失败就如实报告** —— 工具不可用就返回结构化错误，绝不编造结果。
- **内置功能也是插件** —— 随二进制发布，可按名称覆写，与用户插件遵循同一套约定。
- **能力边界是一套消息协议** —— 而不是某种语言的 API。

## 技术栈

| 决策 | 选择 | 理由 |
| --- | --- | --- |
| 运行时 | Go（`CGO_ENABLED=0`） | 纯 Go 单二进制；每个 actor 一个 goroutine；交叉编译零负担 |
| 脚本 | TypeScript/JS（`QuickJS-NG` / `wazero`） | 纯 Go 实现（无 cgo）；沙箱化 TypeScript 循环与扩展 |
| 并发 | Actor + 工作池 | 脚本 VM 在异步操作上挂起；不占用操作系统线程 |
| 界面与文档 | Sandclave Studio | 无头运行时提供 `/admin/api/`；Studio 提供桌面/网页工作台和离线文档 |

**当前运行时概览**

- **核心与并发**：每个会话一个 actor（`CGO_ENABLED=0`），基于 `wazero` 运行的 `QuickJS-NG` 脚本循环、定时触发器、预算与安全过滤器以及指标收集。
- **存储与向量检索**：支持 SQLite、Redis 和 PostgreSQL 键值/文档存储与内存易失存储；向量检索支持 pgvector、Qdrant、Redis Stack/RediSearch、PostgreSQL (`vector`) 与 SQLite。
- **模型与工具**：支持 **Sandclave Router（`sandclave`）** 及 Anthropic Messages、OpenAI Chat Completions / Responses、Gemini Interactions、决策模型提供商（`openai-decisions`、`gemini-decisions`、`systemone`，供 `llm.decide()` 使用）与 `rerank`；支持 MCP（沙箱化 stdio / Streamable HTTP）、声明式 HTTP 工具、标准工具（`tool.use`、`tool.builtin`）、脚本工具（`tool.def`）、内置标准循环包（`sandclave:loops/v1`）、原生网络搜索（`search.*`）、Playwright 无头浏览器（`browser.*`）以及受统一 `net` ACL 约束的沙箱 Shell/SSH/文件能力与声明式 Nix 包管理（`shell.packages()`，Windows 原生 `nova-nix`）。
- **渠道与接入**：支持 Webhook（同步/异步）、GitHub Webhook（`github`）、Telegram、QQ 机器人、OneBot v11/v12（`onebot11`、`onebot12`）、飞书/Lark、企业微信、Discord、Slack、邮件（IMAP/SMTP）与 `openai`，共享同一监听端口。
- **运维与多租户**：统一的媒体与文件快照存储、身份与用户配额层、租户共享记忆池、加密凭据存储、仅追加日志平面、带单作业隔离网络栈的分布式远程沙箱执行节点（`sandclave worker`）、区域集群模式以及无头 Studio 管理 API（`/admin/api/`）。

## 安装指南

### 前置条件

- **Go 1.27+** —— Sandclave 是 100% 纯 Go（`CGO_ENABLED=0`）。任何操作系统上都不需要 C/C++ 编译器、git 子模块或 `zig`。
- **GNU make**（可选）—— 对 `go build`、`go test` 和 `go vet` 的便捷封装。

### Windows / Linux / macOS

1. 安装 [Go](https://go.dev/dl/) 1.27 或更新版本。
2. 克隆并构建：

```
git clone https://github.com/sandclave/sandclave.git
cd sandclave
go build -o sandclave ./cmd/sandclave   # Windows 上为 sandclave.exe，或直接运行 make
go test ./...
go vet ./...
```

交叉编译用 Go 标准环境变量即可（例如 `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ./cmd/sandclave`，或 `make TARGET_OS=linux`）。

### 或者从模板开始

`sandclave init` 会写出一份可直接运行的入门部署（`-layout dir` 生成配置目录）；`sandclave validate` 和 `sandclave doctor` 能在不启动引擎的情况下检查配置：

```
./sandclave init                 # 写出 sandclave.yaml
./sandclave validate             # 加载配置并编译每个循环
./sandclave doctor               # 离线检查：循环、凭据、模型、渠道
./sandclave doctor -online      # 同时连接存储和后端（regional 下的默认行为）
./sandclave                      # 运行；依次查找 system.yaml（配置目录）、sandclave.yaml、config.yaml
```

### 验证安装

把一个最小 echo 循环存为 `echo.ts`（第一行是 prelude API 约定 —— 没有这一行的代码块会被拒绝）：

```
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    session.send("echo: " + (msg.text || ""));
  }
}
```

再写一份不需要模型的配置，把它接到 Webhook 上，存为 `sandclave.yaml`：

```
version: "1"
agents:
  echo:
    loop: ./echo.ts
gateway:
  listen: ":8080"
  channels:
    - type: webhook
      path: /webhook/
      agent: echo
```

运行它，然后用 curl 请求这个 Webhook：

```
./sandclave run -config sandclave.yaml
# 在另一个终端中：
curl -X POST localhost:8080/webhook/ -d '{"from":"alice","text":"hello"}'
```

你应该会在响应里看到 `echo: hello`。注意末尾的斜杠 —— Webhook 挂载的是 `/webhook/` 子树，向不带斜杠的 `/webhook` 发 POST 会返回 `307` 重定向，而 `curl -d` 不会跟随它。所有东西都在这一个端口上，包括管理面的探针：

```
curl http://127.0.0.1:8080/healthz   # 存活检查
curl http://127.0.0.1:8080/readyz    # 就绪检查（启动或排空期间返回 503）
curl http://127.0.0.1:8080/health    # 渠道监听器自己的探针 -> {"ok":true}
```

### 故障排查

| 症状 | 解决方法 |
| --- | --- |
| 切换分支后出现 `Nothing to be done for 'all'` | Makefile 会跟踪 Go 源码和内嵌脚本文件，所以这种情况很少见。如果二进制文件看着还是旧的，运行 `make clean && make` 或 `go build ./cmd/sandclave`。 |
| 测试因 SQLite / database locked 失败 | 串行运行测试（`go test -p 1 ./...`），或在两次运行之间删掉残留的 `data/` 目录。 |

### 更新

新版本发布后，拉取代码并重新构建：

```
git pull
go build -o sandclave ./cmd/sandclave   # 或 make clean && make
```

## 快速开始

### 从场景开始

Sandclave Studio 仓库在 [`examples/`](https://github.com/sandclave/studio/tree/main/examples) 下提供了完整的示例部署：每个都有配置、TypeScript 循环、人格提示词、`.env.example` 以及一份 README。挑最接近你需要的那份复制走，或让运行时二进制直接指向它：

| 场景 | 展示内容 |
| --- | --- |
| [`qq-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-fts) | QQ 群聊机器人（FTS5）：SQLite FTS5 关键词召回（`plugin:recency`）、分群共享上下文、主动 `[NO_REPLY]` 参与、豆包搜索与 `fetch_page` |
| [`qq-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-vec) | QQ 群聊机器人（Embedding）：`bge-m3` SQLite 向量语义召回（`plugin:semantic`）、分群共享上下文、主动 `[NO_REPLY]` 参与、豆包搜索与 `fetch_page` |
| [`telegram-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-fts) | Telegram 群聊机器人（FTS5）：SQLite FTS5 关键词召回（`plugin:recency`）、分群共享上下文、主动 `[NO_REPLY]` 参与、Google/X 搜索、`fetch_page` 与 `browse_page` |
| [`telegram-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-vec) | Telegram 群聊机器人（Embedding）：`bge-m3` SQLite 向量语义召回（`plugin:semantic`）、分群共享上下文、主动 `[NO_REPLY]` 参与、Google/X 搜索、`fetch_page` 与 `browse_page` |

```
./sandclave validate -config examples/qq-group-bot-fts/sandclave.yaml
./sandclave run -config examples/qq-group-bot-fts/sandclave.yaml
```

在**项目**中创建智能体时，Studio 的 **新建智能体** 对话框首先提供基于 `sandclave:loops/v1` 的 **文本助手**（`standard-chat-v1`）与 **文件读取助手**（`standard-file-reader-v1`），并配有四个群聊机器人模板（**QQ 群聊机器人 (FTS5)**、**QQ 群聊机器人 (Embedding)**、**Telegram 群聊机器人 (FTS5)** 和 **Telegram 群聊机器人 (Embedding)**），内置无需编写 TS 的 **模板设置**。

### 连接与使用 Studio

Sandclave 的 Studio API 默认开启（`runtime.studio.enabled: true`），挂载在 `/admin/api/studio/` 下。连接 Sandclave Studio：

1. **认证**：设置 `ADMIN_TOKEN` 或通过 `runtime.admin.operators` 配置具名令牌。本地桌面或代理可以使用 `runtime.admin.socket` 指定 Unix 域套接字或 Windows 命名管道。仍需要令牌。
2. **CORS（网页版 Studio）**：通过同源本地代理连接无需修改 CORS。浏览器跨源直连时，将完整源站加入 `runtime.admin.cors_origins`（例如 `["http://127.0.0.1:5173"]`）。
3. **工作台**：
   - **项目**：在**编辑器**中编辑多文件循环包，通过**组合**面板（**Compose**）引导式配置 `sandclave:loops/v1`（支持差异预览、可撤销编辑、展开为 `loops.turn`、**标准工具**、**配方**与零写入**测试草稿**），在**智能体**中配置模型、能力与指令，并在**拓扑**中查看实时控制流图。
   - **演练场**：在**对话**中发消息并跟随**流程**高亮执行节点（支持 `loops.chat` 与 `loops.turn`），在**追踪**中查看操作耗时、Token 与安全决策，在**回放与评估**中运行确定性模拟场景（0 断言运行会标记为 `未断言` / `Unasserted`），并在**对比**中比较不同运行结果。

### 接入真实模型

`provider` 决定线路格式。`base_url` 留空则用该提供商的官方主机，也可以指向任意兼容端点（Ollama、vLLM、LiteLLM、OpenRouter、企业网关）：

```
models:
  default:
    provider: openai          # API 形态：sandclave | anthropic | openai | openai-responses | gemini | openai-decisions | gemini-decisions | systemone | rerank
    model: gpt-4o
    base_url: http://127.0.0.1:11434/v1   # Ollama / vLLM / LiteLLM / OpenRouter
    api_key: ${OPENAI_API_KEY}
    thinking: medium        # off | low | medium | high | xhigh | max；留空 = 提供商默认值
    server_tools: []          # 提供商原生工具（gemini：google_search；openai-responses：web_search）
```

`provider` 选择请求/响应格式，`base_url` 选择主机。无需密钥的本地端点（Ollama）可以留空 `api_key` —— `gemini` 例外，它的客户端没密钥就构建不出来。`thinking` 设置模型的默认思考档位 —— 一套与提供商无关的词汇（`off` | `low` | `medium` | `high` | `xhigh` | `max`），运行时会把它映射到各家原生的参数：Anthropic 的 `budget_tokens`、OpenAI 的 `reasoning_effort`，或 Gemini 的 `thinking_level`（外加 `thinking_summaries`，它负责要求返回思考摘要）。留空则什么都不发，由提供商用自己的默认值；每次调用可通过 `llm.chat` 的 `opts.thinking` 覆盖。Gemini 的 Interactions API SDK 带来三个限制：请求里没有低于 `minimal` 的档位，所以 `off` 映射成 `minimal` 而不是关掉思考；它的生成配置没有 temperature 字段，因此那里会按名称拒绝 `llm.chat(messages, { temperature: ... })`；并且它拒绝客户端函数 `tools`（传入 `tools: tools.list()` 时请使用 `openai`、`openai-responses`、`anthropic` 或 `sandclave`）。`server_tools` 列出在提供商补全内部运行的服务器端原生工具 —— 运行时只注入原生工具条目，不附带客户端 schema。
