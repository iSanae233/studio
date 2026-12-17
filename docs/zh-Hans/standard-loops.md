# 标准循环

在 `loop()` 中选一个标准循环，它会持续接收并处理消息。要自定义某条回复，在 [`onText`](#loopsontext) 里调用[辅助函数](composable-helpers.md#loopsturn)。下面每个示例都是完整的入口文件，每个会话选一个即可。

## 对话

### `loops.chat`

每个问题单独回答。模型只看到智能体指令和最新的用户文本。实际运行时需要模型和 `llm.chat`。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

**添加命令。** 处理普通文本时，`loops.chat()` 相当于 `loops.onText(msg => loops.turn(msg.text))`。把这行展开，就能在本地处理命令。

### `loops.onText`

固定回复直接返回字符串，模型回复则返回 [`turn` 的结果](composable-helpers.md#loopsturn)。`onText` 等待非空用户文本，收到后将返回值发送一次。这里无需再调用 `session.send`。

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

**只记录普通对话。** 在默认分支调用 [`respond(msg, options)`](composable-helpers.md#loopsrespond)，传入整条消息，让它能找到对应的历史记录。独立问题则用 `turn(msg.text)`。

## 为循环选择工具

在文件顶层注册内置工具。`tool.set` 返回模型可用的名称列表，表格两列都能直接使用同一个 `reader`。把 `maxToolCalls` 写在使用工具的调用上。

| 收件循环 | 单次交互 | 模型何时可以使用工具 |
| --- | --- | --- |
| [`loops.chat`](standard-loops.md#loopschat) | [`loops.turn`](composable-helpers.md#loopsturn) | 每次收到新问题，不带历史 |
| [`loops.assistant`](standard-loops.md#loopsassistant) | [`loops.respond`](composable-helpers.md#loopsrespond) | 每次带近期对话回答问题。只保存成功的用户文本和最终回复。 |
| [`loops.agent`](standard-loops.md#loopsagent) | [`loops.execute`](composable-helpers.md#loopsexecute) | 仅限执行阶段。规划阶段不使用工具。 |

省略 `tools` 或传入 `[]` 会跳过工具发现。启用后，每次问答默认最多三轮，**合计**八次工具调用。模型仍可再生成最终答案。可以[测试文件读取](built-in-loops.md#read-a-file-with-a-built-in-tool)、[按消息选择工具](composable-helpers.md#filter-tools-per-message)或[查看限制](loops-reference.md#chat-and-turn-options)。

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

如果只想对部分消息执行任务，在 `onText` 中返回 [`execute(msg.text, options)`](composable-helpers.md#loopsexecute)。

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

要自行安排各个步骤，可以使用 [`workflow` 辅助函数](composable-helpers.md#loopsworkflow)。Studio 的**工作流**预设将它和 `onText` 组合使用。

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

在自己的代码中用 [`delegate`](composable-helpers.md#loopsdelegate) 向这个智能体发送请求。调用方需要相应的联系权限。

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

如果需要保留部分结果，可以[分别处理每个智能体的异常](composable-helpers.md#loopsbatch)，自己决定如何合并回复。

## 处理多种事件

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

如果已经自行调用 `session.inbox()`，将一条消息和同一组处理函数传给 [`dispatch`](composable-helpers.md#loopsdispatch) 即可。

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


## 选择入口

已有项目可运行 `./sandclave loop catalog` 或[比较 Studio 预设](built-in-loops.md#choose-a-behavior)。十二种标准循环都会持续等待消息，依次写两个循环时，第二个没有机会运行。需要多个步骤时，在一个循环里组合[辅助函数](composable-helpers.md)。
