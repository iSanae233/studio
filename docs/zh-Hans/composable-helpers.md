# 可组合辅助函数

让 [`loops.onText`](standard-loops.md#loopsontext) 继续负责收消息和发回复。哪些步骤需要自己决定，就在里面调用相应的辅助函数。下面这个助手既能响应命令，也能回答独立问题，还能接着上文聊。

## 命令与对话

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

先发 `/help`，它会在本地直接回答。发 `/once What is Git?`，模型会独立作答。再依次发 `My project is Juniper` 和 `What is my project?` 测试历史记录。最后两条消息需要对话存储和 `memory`。调用模型的分支都需要 `llm.chat`。追踪记录另行配置。

### `loops.turn`

用 `turn(msg.text, options)` 获得与 [`chat`](standard-loops.md#loopschat) 相同的独立回复。传字符串会带上智能体指令。传数组时，请自行提供完整对话，按需加入系统消息。`turn` 保留原始输入，返回 `TurnResult`，发送和存储由调用方决定。

直接返回结果时，`onText` 会发送答案或通用失败提示。要自定义失败提示，先检查 `ok`。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const answer = loops.turn(msg.text);
    if (answer.ok) return answer.text;
    if (answer.reason === "empty_response") return "Could you rephrase that?";
    return "I couldn't answer this time.";
  });
}
```

成功和失败的结果都包含 `rounds` 和 `calls`。无效选项和部分宿主操作会抛出异常。参见[失败原因](loops-reference.md#turn-failures)和[处理异常](loop-recipes.md#catch-failures-per-turn)。

### `loops.respond`

`loops.respond(msg, options?) → TurnResult` 使用当前消息与近期历史构建符合预算的上下文，生成回答，成功后先保存问答再返回。这是 [`loops.assistant`](standard-loops.md#loopsassistant) 的单条消息处理方式。需要 `llm.chat`、`memory` 和对话存储。

## 按消息筛选工具

工具固定时，[注册一次](standard-tools.md#start-with-one-tool)并传入名称列表即可。如果要提供**所有可见工具**（包括自定义工具），可以返回 `loops.turn(msg.text, { tools: tools.list(), maxToolCalls: 2 })`。这里的上限只限制工具调用次数，模型仍可从整个列表中选择。

要控制模型能看到哪些工具，在处理函数内筛选 `ToolSpec[]`。这里仅 `/docs` 分支允许读取文件。模型在所有分支都看不到目录列表工具。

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

每条消息都需要规划和执行时，可直接用 [`loops.agent`](standard-loops.md#loopsagent)。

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

接收方使用 [`loops.worker`](standard-loops.md#loopsworker) 返回请求结果。由调用方决定用户看到什么。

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
如果只需要分发消息，直接把选项传给 [`loops.router`](standard-loops.md#loopsrouter) 即可。
