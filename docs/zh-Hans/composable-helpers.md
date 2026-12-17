# 可组合辅助函数

辅助函数处理一次输入后将控制权交还给你的代码。先选择一个[标准循环](standard-loops.md)接收消息，再在处理函数中组合多个步骤。下方每个 TypeScript 示例都可以独立用作入口文件。

## 选择组合方式

| 目标 | 辅助函数 |
| --- | --- |
| [响应命令或继续对话](#commands-and-conversation) | `turn` · `respond` |
| [读取以往对话或只保存最终回复](#scoped-memory) | `history` · `recall` · `context` · `remember` |
| [预览计划或执行任务](#planning-and-execution) | `plan` · `execute` |
| [生成、修改并处理失败](#writing-and-revision) | `evaluate` · `review` · `workflow` · `retry` |
| [查询多个工作智能体的状态](#delegating-work) | `delegate` · `batch` |
| [在同一个收件箱中处理不同消息](#routing-and-delivery) | `route` · `dispatch` |

**谁发送回复？** 在 `onText` 或 `events` 的 `text` 回调中返回字符串或 `TurnResult`，由循环负责发送。自行读取收件箱时，`dispatch` 会处理文本和智能体请求的回复。每条消息只选择一种发送方式。

**如何处理失败？** 成功的 `TurnResult` 包含 `ok: true` 和 `text`，失败时包含 `ok: false` 和 `reason`。两种结果都报告工具调用轮数和次数。读取 `text` 前先检查 `ok`。无效输入和部分宿主操作可能抛出异常。详见[失败原因与限制](loops-reference.md#chat-and-turn-options)和 [TypeScript 定义](../ts/standard_loops.d.ts)。

## 命令与对话

### `loops.turn`

`loops.turn(input, options?) → TurnResult` 执行一次有调用上限的模型交互。传入字符串时自动加入智能体指令。传入 `ChatMessage[]` 时，由调用方提供完整上下文，包括需要的系统消息。此函数保留原始输入，不会自动读写对话或发送回复。

生成内容需要 `llm.chat`。提供工具时，在 `options.tools` 中传入模型工具名或 `ToolSpec`，并检查[注册和权限](standard-tools.md)。用 `maxToolRounds` 和 `maxToolCalls` 限制本次交互的工具调用。

### 按消息筛选工具

只有在模型应当看到**所有可见工具**（包括自定义工具和原生工具）时，才使用 `tools: tools.list()`。需要缩小范围时，在处理函数内筛选 `ToolSpec[]`。下例注册了两个文件工具，只有以 `/docs ` 开头的消息才允许模型读取文件。模型始终看不到目录列表工具。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

tool.use("files", { only: ["list", "read"], fixed: { workspace: "app" } });

function loop() {
  loops.onText(msg => {
    if (!msg.text.startsWith("/docs ")) return loops.turn(msg.text);

    const readers = tools.list().filter(spec => spec.function.name === "files_read");
    if (!readers.length) return "File reading is unavailable.";
    return loops.turn(msg.text, { tools: readers, maxToolCalls: 1 });
  });
}
```

在循环内调用 `tools.list()`。每项都带有 `type: "function"`，工具名位于 `function.name`。当读取工具不可见时，示例直接回复用户。如果省略空列表检查，`tools: []` 会让模型在没有工具的情况下生成回答。自行调用 `tools.list()` 抛出的异常需要在处理函数中捕获。

试试以下**模拟场景**。第一条消息跳过工具发现，第二条消息从文件中获取答案。

```yaml
messages:
  - text: Hello
  - text: /docs What is the release name in README.md?
llm:
  - match: Hello
    text: Hi!
  - match: Juniper
    text: The release is Juniper.
  - tool_calls:
      - id: read1
        name: files_read
        args: { path: README.md }
ops:
  files.read: '{"ok":true,"content":"Release name = Juniper","truncated":false}'
expect: ["Hi!", "The release is Juniper."]
expect_ops_exact: [llm.chat, tools.list, tools.list, llm.chat, files.read, llm.chat]
```

**为何有两次工具查询？** 处理函数从第一份列表中选择名称，轮次在调用模型前再次检查当前可见的工具定义。动态工厂可能执行两次。若工具固定，可按[内置循环示例](built-in-loops.md#read-a-file-with-a-built-in-tool)使用 `tool.set` 注册并传入返回的列表，这样每轮只需查询一次。

名称和工具规格可以混用。例如，当两个工具都可见时，`tools: [...readers, "files_list"]` 会在这个分支增加列出文件的能力。每个名称只能出现一次。需要历史时可用 `loops.respond(msg, { tools: readers })`，需要先规划再执行时可用 `loops.execute(msg.text, { tools: readers })`。

### `loops.respond`

`loops.respond(msg, options?) → TurnResult` 使用当前消息与近期历史构建符合预算的上下文，生成回答，成功后先保存问答再返回。这是 [`loops.assistant`](standard-loops.md#loopsassistant) 的单条消息处理方式。需要 `llm.chat`、`memory` 和对话存储。

### 让命令绕过历史记录

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const text = msg.text.trim();
    if (text === "/help") return "Use /once for a standalone question.";
    if (/^\/once(?:\s|$)/.test(text)) {
      const question = text.slice(5).trim();
      return question ? loops.turn(question) : "Please add a question.";
    }
    return loops.respond(msg, { history: 6 });
  });
}
```

`/help` 在本地处理。`/once` 调用模型，但不自动读写对话存储。其余消息按令牌预算使用最近六轮对话。追踪记录由独立配置控制。

## 按范围隔离的记忆

以下四个函数都需要 `memory` 和[对话存储](memory.md)。它们与 `respond` 使用相同的分区，分区由会话、渠道、发送者、用户及成员身份标识共同确定。请传入原始用户消息，保留完整身份信息。

### `loops.history`

`loops.history(msg, limit?) → ChatMessage[]` 读取近期对话中的用户消息和助手消息。限制按轮计算，范围为 1–100，默认 20。一轮可以包含多条消息。结果不含工具调用记录。

### `loops.recall`

`loops.recall(msg, limit?) → TurnHit[]` 使用 `msg.text` 在同一分区内搜索。每项结果包含 `turn` 和 `key`，也可能带有分数。默认返回 6 条，范围为 1–20。请使用支持搜索的存储，并处理没有匹配结果的情况。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/recent") {
      return "Recent messages: " + loops.history(msg, 3).length;
    }
    const hits = loops.recall(msg, 3);
    return hits.length ? "Matching turns: " + hits.length : "No matches.";
  });
}
```

本例只读取数据，请在已有对话记录的线程上尝试。新线程中两种查询都可能返回零。

### `loops.context`

`loops.context(msg, limit?) → ChatMessage[]` 组合生效的指令、近期对话和当前用户文本，再按历史令牌预算裁剪。轮数限制与 `history` 一致。将数组直接传给 `turn`，避免重复加入当前消息。

### `loops.remember`

`loops.remember(msg, text) → TurnRecord` 使用消息 ID 保存用户原文与最终的非空回复。需要自行决定保存哪条回答时使用它。在 `respond` 之后再次调用会重复尝试写入。

### 只保存修改后的回答

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const draft = loops.turn(loops.context(msg, 6));
    if (!draft.ok) return draft;
    const final = loops.evaluate(draft.text, "Use short sentences. Keep all dates.");
    if (final.ok) loops.remember(msg, final.text);
    return final;
  });
}
```

初稿不会进入对话历史。任一模型步骤失败都会跳过写入。写入早于投递，因此发送失败时仍可能留下对话记录。

## 规划与执行

### `loops.plan`

`loops.plan(goal) → TurnResult` 通过一次不带工具的模型调用生成简短计划。可先查看方案，无需执行其中的操作。

### `loops.execute`

`loops.execute(goal, options?) → TurnResult` 先制定计划，再根据目标和计划执行一次有调用上限的交互。只有第二步接收工具选项。规划失败时直接结束。这两个函数都需要 `llm.chat`。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const text = msg.text.trim();
    if (/^\/plan(?:\s|$)/.test(text)) {
      const goal = text.slice(5).trim();
      return goal ? loops.plan(goal) : "Please add a goal.";
    }
    return loops.execute(msg.text);
  });
}
```

发送 `/plan Write release notes` 可预览计划。发送 `Write release notes` 则会重新制定计划并执行。若需要批准特定计划，请明确保存该计划，并在采取行动前检查审批状态。

## 写作与修改

### `loops.evaluate`

`loops.evaluate(draft, criteria) → TurnResult` 要求模型按标准修改一次现有初稿。成功时 `text` 是修改后的文稿。例如，`loops.evaluate(draft, "Keep the dates.")` 要求改写时保留日期。

### `loops.review`

`loops.review(draft, criteria, iterations?) → TurnResult` 将每轮修改结果交给下一轮。可选 1–3 轮，默认 1 轮。遇到首次失败即停止。[`loops.reviewer`](standard-loops.md#loopsreviewer) 还会负责生成初稿。

### `loops.workflow`

`loops.workflow(input, steps) → TurnResult` 按顺序执行 1–16 步。字符串提示词会携带上一步的值调用模型。回调可以返回非空文本或 `TurnResult`。返回失败结果时停止，抛出的异常则向上传递。每个模型步骤都有独立的工具调用限制。

### `loops.retry`

`loops.retry(input, attempts?) → TurnResult` 只在不带工具的模型交互返回 `model_failed` 时重试。次数包含首次尝试，默认 2 次，范围为 1–3。收到空回复时立即结束。写入、工作请求等有副作用的操作应放在重试逻辑之外。

### 起草、修改和整理标题

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => loops.workflow(msg.text, [
    topic => loops.retry("Write a headline for " + topic, 2),
    draft => loops.review(draft, "Use at most five words.", 1),
    headline => headline.trim().toUpperCase(),
  ]));
}
```

前两步需要 `llm.chat`，格式转换在本地完成。将下列内容粘贴到**模拟场景**并选择**测试草稿**。正常完成时应看到两次模型调用和一条大写回复。

```yaml
messages:
  - text: the winter release
llm:
  - match: "Use at most five words."
    text: "Winter release arrives"
  - text: "Our new winter release is here"
expect: ["WINTER RELEASE ARRIVES"]
expect_ops_exact: [llm.chat, llm.chat]
```

## 委派任务

### `loops.delegate`

`loops.delegate(address, payload, timeoutSeconds?) → Record<string, unknown>` 发送一次请求并返回回复载荷。默认超时为 30 秒。请授予 `agent.request` 权限并在 `can_contact` 中允许目标。联系人权限错误和超时会抛出异常。使用回复前应先校验内容。

### `loops.batch`

`loops.batch(items, process) → R[]` 对最多 32 个元素依次调用 `process(item, index)`，按输入顺序返回结果。抛出异常时停止处理。作为返回值的失败对象会成为普通数组元素。

### 工作智能体超时时保留部分结果

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const reports = loops.batch(["agent:writer", "agent:editor"], address => {
      try {
        const reply = loops.delegate(address, { text: msg.text }, 5);
        if (reply.ok !== false && typeof reply.text === "string" && reply.text.trim()) {
          return address + " — " + reply.text;
        }
      } catch {
        // A timed-out worker may already have acted.
      }
      return address + " — unavailable";
    });
    return reports.join("\n");
  });
}
```

本例为每个工作智能体预留五秒，逐个返回状态。回调内部捕获异常后，即使首个请求失败，仍会继续第二个请求。需要模型汇总成功回复时，请使用 [`loops.supervisor`](standard-loops.md#loopssupervisor)。

## 路由与投递

### `loops.route`

`loops.route(msg, options) → 字符串或 TurnResult` 根据首词或自定义的 `select(msg)` 函数选择本地处理函数或固定地址。远端目标需要 `agent.request` 权限和联系人授权。由调用方决定如何发送结果。

### `loops.dispatch`

`loops.dispatch(msg, handlers) → void` 处理已经收到的一条事件。它发送文本处理函数的回复，将请求处理函数返回的载荷与请求 ID 关联；没有匹配处理函数或后备函数时跳过事件。其他回调自行处理副作用。

### 同时处理本地命令和工作请求

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  while (true) {
    const msg = session.inbox();
    loops.dispatch(msg, {
      text: input => loops.route(input, {
        routes: { "/status": () => "Ready." },
        fallback: () => "Try /status.",
      }),
      request: () => ({ text: "Ready." }),
    });
  }
}
```

本例中 `route` 选择回复，`dispatch` 负责发送。如需由标准库同时负责收件，可将相同的处理函数传给 [`loops.events`](standard-loops.md#loopsevents)。用[模拟请求和定时事件](testing.md#test-a-behavior-preset)测试各个分支。
