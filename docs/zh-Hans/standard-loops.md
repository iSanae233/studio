# 标准循环

每个会话选择一个函数负责收件。它等待事件，执行处理函数，然后继续等待。处理函数内部的各个步骤可使用[可组合辅助函数](composable-helpers.md)。

## 选择入口

| 任务 | 入口 |
| --- | --- |
| 独立回答或保留近期对话 | [`loops.chat`](#loopschat) · [`loops.assistant`](#loopsassistant) |
| 规划任务、研究问题或改进初稿 | [`loops.agent`](#loopsagent) · [`loops.researcher`](#loopsresearcher) · [`loops.reviewer`](#loopsreviewer) |
| 自定义文本处理或响应多种事件 | [`loops.onText`](#loopsontext) · [`loops.events`](#loopsevents) |
| 转发命令、响应请求或协调多个智能体 | [`loops.router`](#loopsrouter) · [`loops.worker`](#loopsworker) · [`loops.supervisor`](#loopssupervisor) |
| 定期执行任务或监控变化 | [`loops.schedule`](#loopsschedule) · [`loops.monitor`](#loopsmonitor) |

以下示例都是完整的入口文件，任选一个即可。若顺序调用两个收件循环，第二个会一直等待第一个返回。这里的 12 个函数都返回 `void`，使用 Prelude v2 的同步回调。

在 Studio 中打开**项目 → 新建智能体**，或在标准草稿中选择**组合 → 行为**。[13 种预设](built-in-loops.md#choose-a-behavior)中的**工作流**将 `loops.onText` 和 [`workflow` 辅助函数](composable-helpers.md#loopsworkflow) 组合起来。运行 `./sandclave loop catalog` 可查看本机运行时提供的功能。

## 为循环选择工具

先试试[文件读取示例和模拟场景](built-in-loops.md#read-a-file-with-a-built-in-tool)。在文件顶层注册一次工具，再将选定的工具传给需要它们的循环或辅助函数。

| 收件循环 | 单次交互 | 模型何时可以使用工具 |
| --- | --- | --- |
| `loops.chat` | `loops.turn` | 每次收到新问题，不带历史 |
| `loops.assistant` | `loops.respond` | 每次带近期对话回答问题。只保存成功的用户文本和最终回复。 |
| `loops.agent` | `loops.execute` | 仅限执行阶段。规划阶段不使用工具。 |

这六个函数都接受 `tools`。工具固定时，用 `tool.set(["files.read"])` 注册并传入返回的名称列表。如果使用 `tool.use("files.read")`，需自行指定 `tools: ["files_read"]`。运行时可从 `tools.list()` 中[筛选 ToolSpec](composable-helpers.md#filter-tools-per-message) 后传入。省略 `tools` 或传入 `[]` 可跳过工具发现。

`loops.onText` 和 `loops.events` 接收处理函数。请把工具选项传给处理函数内的辅助函数。工作流中需要访问文件的步骤可使用 `value => loops.turn(value, { tools: reader })`。`loops.researcher` 直接调用搜索服务，可用 `count` 设置结果数量。

## 对话

### `loops.chat`

`loops.chat(options?)` 使用智能体指令和当前文本逐条回答非空用户消息。聊天窗口中显示的历史回复不会自动加入模型请求。真实生成需要配置模型并授予 `llm.chat` 权限。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

文本助手、记忆助手和任务智能体都接受 `tools`、`maxToolRounds` 和 `maxToolCalls`。默认不开启工具。启用后，每次交互默认最多进行 3 轮工具调用，共 8 次调用。最后一轮结束后还可能再调用一次模型。参见[工具注册](standard-tools.md)和[选项限制](loops-reference.md#chat-and-turn-options)。

### `loops.assistant`

`loops.assistant(options?)` 读取近期对话，成功生成后先保存对话再发送回复。`history` 可设为 1–100 轮，默认 20 轮。历史令牌预算可能进一步缩短上下文。请授予 `llm.chat` 和 `memory` 权限，并配置[对话存储](memory.md)。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const reader = tool.set([
  tool.builtin("files.read", { fixed: { workspace: "app", max_bytes: 2048 } }),
]);

function loop() {
  loops.assistant({ history: 6, tools: reader, maxToolCalls: 1 });
}
```

现在可以先问“README.md 写了什么？”，再问“用一句话总结一下”。请授予 `tools` 和 `files` 权限，允许访问 `app` 工作区，若限制了技能则加入 `files_read`。后续问题能看到之前的回答。要获取最新文件内容，需要重新读取。

若不希望把 `/help` 等命令写入记忆，可[组合使用 `onText` 和 `respond`](composable-helpers.md#commands-and-conversation)。

## 任务与研究

### `loops.agent`

`loops.agent(options?)` 先让模型在不使用工具的情况下规划目标，再通过一次有调用上限的交互执行计划。规划失败即停止。成功完成至少需要两次模型调用。只有执行阶段可以使用选定的工具。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.agent();
}
```

如果只希望用户查看计划而不执行，可在文本处理函数中返回 [`loops.plan`](composable-helpers.md#loopsplan) 的结果。

### `loops.researcher`

`loops.researcher({ count })` 使用用户文本搜索网页。选项对象可省略。可请求 1–10 条结果，默认 5 条。请配置搜索服务和模型，并授予 `net.search` 和 `llm.chat` 权限。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.researcher({ count: 3 });
}
```

模型会收到标题、HTTP(S) 链接和搜索摘要。没有可用结果时跳过模型调用。循环会在回答末尾补上遗漏的搜索结果链接。重要信息请打开来源核实。

### `loops.reviewer`

`loops.reviewer({ criteria, iterations? })` 先生成回答，再按非空审阅标准修改。每轮修改额外调用一次 `llm.chat`。可选择 1–3 轮，默认 1 轮。任一步失败即停止。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.reviewer({ criteria: "Keep the release note under 40 words.", iterations: 2 });
}
```

已有初稿时，直接传给 [`loops.review`](composable-helpers.md#loopsreview) 就可以跳过首次生成。

## 自定义处理函数

### `loops.onText`

`loops.onText(handler)` 处理非空用户文本，跳过其他事件。处理函数应返回非空字符串或 `TurnResult`。循环会发送一次回复。在同一个处理函数中调用 `session.send` 可能造成重复发送。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/ping") return "pong";
    return loops.turn(msg.text);
  });
}
```

在**模拟场景**中填入以下内容，再点击**测试草稿**。第一条消息在本地处理，只有第二条需要模型。

```yaml
messages:
  - text: /ping
  - text: Hello
llm:
  - text: Welcome!
expect: [pong, Welcome!]
expect_ops_exact: [llm.chat]
```

### `loops.events`

`loops.events(handlers)` 在一个会话内处理多种事件。`text` 返回文本或轮次结果，`request` 返回载荷对象。`timer`、`cron`、`boot`、`shellResult` 和 `fallback` 回调自行处理副作用。没有对应处理函数且未指定后备函数时，循环跳过该事件。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.events({
    shellResult: msg => {
      session.state.set("lastJob", String(msg.payload?.state ?? "unknown"));
    },
    text: () => session.state.get<string>("lastJob") ?? "No job yet.",
  });
}
```

本例需要 `session.state`。收到 `shell.result` 事件后，下一次文本回复将反映最新状态。处理函数本身不会启动任务。

## 多智能体协作

### `loops.router`

`loops.router({ routes, fallback, select?, timeoutSeconds? })` 默认精确匹配第一个词，包括斜杠。自定义 `select(msg)` 可返回其他键。每个键对应本地函数或固定地址。远端工作智能体会收到包括命令在内的完整文本。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.router({
    routes: { "/ask": "agent:worker" },
    fallback: () => "Try /ask followed by a question.",
    timeoutSeconds: 10,
  });
}
```

真实运行时，请给路由助手授予 `agent.request` 权限并设置 `can_contact: [worker]`。将目标地址保存在可信代码或配置中。联系人权限错误和超时会抛出异常。需要捕获异常时，在处理函数中使用 [`loops.route`](composable-helpers.md#loopsroute)。

### `loops.worker`

`loops.worker(handler)` 只响应带请求 ID 的智能体请求。运行时会把返回的对象和原请求关联起来。将本例保存为名为 `worker` 的智能体，即可与上面的路由助手配合使用。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.worker(request => {
    const input = request.payload.text;
    const text = typeof input === "string" ? input.trim().replace(/^\/ask(?:\s+|$)/, "") : "";
    return { text: text ? text.toUpperCase() : "Expected text." };
  });
}
```

向路由助手发送 `/ask hello`，预期回复为 `HELLO`。单独测试工作智能体时，请在[模拟场景](testing.md#test-a-behavior-preset)中使用 `type: request`。普通聊天消息会被跳过。

### `loops.supervisor`

`loops.supervisor({ workers, timeoutSeconds? })` 将同一段文本依次发送到 1–8 个不同的 `agent:name` 地址。每个工作智能体的响应时间为 1–60 秒，默认 10 秒。模型会汇总回复。请授予 `agent.request` 和 `llm.chat` 权限，并在 `can_contact` 中允许两个目标名称。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.supervisor({ workers: ["agent:writer", "agent:editor"], timeoutSeconds: 10 });
}
```

两个工作智能体都必须返回非空 `text`。发生异常、返回 `ok: false` 或缺少文本时，循环停止后续请求并跳过汇总。此前的工作智能体可能已经执行了操作。

## 定时与监控

两种循环都需要 `scheduler`、`session.state` 和运行中的会话。无人值守时请启用**配置 → 常驻运行（persistent）**。二者使用同一个会话状态键保存定时器。一个会话需要多个定时器时，请分别注册，再在 `loops.events` 中根据定时器 ID 分派。

### `loops.schedule`

`loops.schedule(when, handler)` 在每次匹配的定时事件到达时执行回调。可以传入秒数（至少 0.1 秒），或传入支持的 cron 表达式，例如 `0 9 * * *` 表示调度器所在时区的每天 09:00。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.schedule(3600, () => {
    const ticks = session.state.get<number>("ticks") ?? 0;
    session.state.set("ticks", ticks + 1);
  });
}
```

本例每小时计数一次，无需调用模型。定时事件没有用户回复目标。主动发送消息时，需要配置目标并授予 `channel.push` 权限。

### `loops.monitor`

`loops.monitor({ query, every, channel?, replyTo? })` 跟踪第一条网页搜索结果。请配置搜索服务并授予 `net.search` 权限。本例记录首次可用结果及后续标题或 URL 的变化。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.monitor({ query: "Sandclave releases", every: "*/15 * * * *" });
}
```

本例每 15 分钟检查一次。最新结果存储在会话状态的 `sandclave.loops.v1.monitor` 中。发送通知时必须同时填写 `channel` 和 `replyTo` 并授予 `channel.push` 权限。先发送再写状态，若写入失败，通知可能重复。

## 编写自己的处理函数

需要组合命令、审阅步骤或委派任务时，请先看[可组合辅助函数](composable-helpers.md)。失败原因见[循环 API](loops-reference.md#standard-loops-sandclaveloopsv1)，精确类型见 [TypeScript 声明](../ts/standard_loops.d.ts)。
