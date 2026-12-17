# 编写循环

来写一个项目助手。它能回答问题，在本地处理 `/help`，还可以按需读取 README。在 Studio 中新建**文本助手**草稿，打开**循环**。每一步都用新示例替换整个入口文件。两次测试都使用模拟回复，无需 API 密钥。

## 回答问题

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

`chat` 等待用户发来问题，调用模型，再把答案发回去。每收到一条非空文本，它就重复这个过程。模型会看到智能体指令和当前问题。如果需要根据上文回答追问，请用 [`loops.assistant`](standard-loops.md#loopsassistant)。

## 自己处理一条命令

普通问题仍交给模型。遇到 `/help` 时，直接返回帮助文本。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Ask about the project.";
    return loops.turn(msg.text);
  });
}
```

从外往里读这段代码。**`onText` 负责接收消息和发送回复**。中间的函数决定返回什么。**`turn` 负责处理一个问题**，需要工具时可以多次调用模型。返回结果后，`onText` 就会发出回复。如果再调用 `session.send`，用户可能收到两条回复。

将下面的内容粘贴到**模拟场景**，点击**测试草稿**。在**结果**中应看到两条回复和一次 `llm.chat`。将测试中的 `/help` 改成 `/other` 再运行一次。多出来的模型调用会导致断言失败。

```yaml
messages:
  - text: /help
  - text: What is this project?
llm:
  - text: A release tracker.
expect: ["Ask about the project.", "A release tracker."]
expect_ops_exact: [llm.chat]
```

## 只在一个分支里开放文件读取

在 `loop()` 外注册一次读取工具。只有 `/docs` 问题才会把工具提供给模型。模型可以选择 `app` 中的文件路径，工作区和字节上限由工具固定。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const reader = tool.set([
  tool.builtin("files.read", { fixed: { workspace: "app", max_bytes: 2048 } }),
]);

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Use /docs to ask about a file.";
    if (msg.text.startsWith("/docs ")) {
      return loops.turn(msg.text, { tools: reader, maxToolCalls: 1 });
    }
    return loops.turn(msg.text);
  });
}
```

换用下面的场景。发行代号只出现在模拟文件中。第二次调用模型时，它才能根据读取结果作答。

```yaml
messages:
  - text: /help
  - text: What is this project?
  - text: /docs What is the release name in README.md?
llm:
  - match: What is this project?
    text: A release tracker.
  - match: Juniper
    text: The release is Juniper.
  - tool_calls:
      - id: read1
        name: files_read
        args: { path: README.md }
ops:
  files.read: '{"ok":true,"content":"Release name = Juniper","truncated":false}'
expect: ["Use /docs to ask about a file.", "A release tracker.", "The release is Juniper."]
expect_ops_exact: [llm.chat, tools.list, llm.chat, files.read, llm.chat]
```

`maxToolCalls: 1` 允许一次工具调用。模型仍能收到结果并写出答案。实际测试时，选择支持工具的模型，授予 `llm.chat`、`tools` 和 `files`，并允许智能体访问 `app` 中的文件。如果限制了 `skills`，请包含 `files_read`。

## 继续修改这个循环

| 想改变什么？ | 所有消息都这样处理 | 在 `onText` 中按需调用 |
| --- | --- | --- |
| 每次独立回答 | [`chat`](standard-loops.md#loopschat) | [`turn(msg.text)`](composable-helpers.md#loopsturn) |
| 参考最近的对话 | [`assistant`](standard-loops.md#loopsassistant) | [`respond(msg)`](composable-helpers.md#loopsrespond) |
| 先规划再执行 | [`agent`](standard-loops.md#loopsagent) | [`execute(msg.text)`](composable-helpers.md#loopsexecute) |

切换写法时可以沿用工具选项。工具固定时，传入 [`tool.set`](standard-tools.md#start-with-one-tool) 返回的名称列表。需要动态选择时，可以[筛选 `tools.list()`](composable-helpers.md#filter-tools-per-message)。如果还要处理定时器或其他智能体的请求，改用 [`loops.events`](standard-loops.md#loopsevents)。
