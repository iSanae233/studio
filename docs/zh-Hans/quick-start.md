# 快速入门

无需模型密钥即可测试个人助手。接入支持工具调用的模型后，就能操作项目文件、运行沙箱命令、访问网页并保存偏好。

## 启动运行时

**桌面版** · 在**本地工作区**中选择**在本机启动**。Studio 会启动内置的运行时并自动连接。接下来就可以[发送消息](#send-a-message)。如需单独运行服务器或使用浏览器客户端，请继续阅读下文。

在 Studio 里编写和测试智能体，代码由**运行时**执行。打开终端，进入[运行时可执行文件](getting-started.md#install-guide)所在的目录，首次启动时执行以下命令。

```bash
./sandclave init first-agent
./sandclave run -config first-agent
```

保持终端开启。初始化命令会创建名为 `assistant` 的智能体，运行时启动后监听 `127.0.0.1:8080`。下次启动只需执行第二条命令。

> **已经连接？** 如果开发环境里有初始的 `assistant` 智能体，可以直接[发送消息](#send-a-message)。如果已有可用的模型，也可以从[创建文本助手](build-an-assistant.md)开始。

## 连接 Studio

1. 如果正在离线阅读，请选择**返回连接**。
2. 将**实例 URL** 设为 `http://127.0.0.1:8080`，在**管理令牌**栏填入启动时打印的令牌。如果已配置操作员令牌或 `ADMIN_TOKEN`，请使用相应的令牌。
3. 选择**连接**。进入**项目工作台 → 智能体**，确认列表中有 `assistant`。如果连接失败，请[检查地址和令牌](getting-started.md#troubleshooting)。

## 发送消息

在**调试台**选择 `assistant`，发送 `/help`，即可查看能力说明。这条命令在本地处理。要开始对话，先在**配置 → 模型**添加支持工具调用的模型，再到智能体的**配置**页选择该模型，应用并保存。

试试“请记住我喜欢简短的回复”，然后在新对话中问“我喜欢什么样的回复？”在追踪中查看 `memory_write` 和 `memory_recall` 调用。

`loops.respond` 在令牌预算内自动带上当前会话最近的 12 轮对话，成功后保存本轮。模型可以按键保存长期事实，在同一记忆范围内按关键词检索。两层记忆都使用 SQLite，无需向量数据库或嵌入模型。在[配置 → 记忆](memory.md#starter-profile)中可以查看和编辑 `default` 配置。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const toolsForAssistant = tool.set([
  "preset.coding", "files.meta", "http.get", "memory.write",
  tool.builtin("memory.recall", { fixed: { store: "facts", k: 6 } }),
]);

function loop() {
  loops.onText(msg => {
    if (msg.text.trim() === "/help") return "I can remember preferences, edit files, run commands and fetch web pages.";
    if (!agent.info().model) return "Choose a chat model for this agent to get started. Send /help to see what I can do.";
    return loops.respond(msg, { history: 12, tools: toolsForAssistant, maxToolRounds: 6, maxToolCalls: 12 });
  });
}
```

## 测试回复

在**项目工作台 → 智能体**打开 `assistant` 并选择**测试草稿**。内置场景先执行 `/help`，再模拟读取 README.md，最后追问项目名称。最后两条回复应包含 `Juniper`。这些步骤使用模拟模型和文件，不会修改实际项目。

## 下一步

- [在 Studio 中添加命令](built-in-loops.md)，无需保存就能检查回复。
- [用 TypeScript 编写循环](loops.md)，让助手读取文件。
- [跟踪一条消息](concepts.md)，了解会话保存什么，以及何时会启动 Shell。
