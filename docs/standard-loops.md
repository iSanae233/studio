# Standard loops

Call one standard loop from `loop()`. It waits for messages and handles each one. To customize a single reply, call a [helper](composable-helpers.md#loopsturn) inside [`onText`](#loopsontext). Each example is a complete file. Choose one per session.

## Conversation

### `loops.chat`

Answer each question independently. The model sees your agent’s instructions and the latest user text. A live reply needs a model and `llm.chat`.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

**Add a command.** For ordinary text, `loops.chat()` does the same work as `loops.onText(msg => loops.turn(msg.text))`. Open up that one line to handle a command locally.

### `loops.onText`

Return a string for a fixed reply or a [`turn` result](composable-helpers.md#loopsturn) for a model answer. `onText` waits for nonblank user text and sends your return value once. Leave `session.send` out of this handler.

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

Try this in **Mock scenario → Test draft**. The first message takes the local branch. Only the second needs the model.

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

`loops.assistant(options?)` reads recent dialogue and saves successful exchanges before sending the reply. Set `history` to 1–100 turns, default 20. The history token budget may shorten the context. Grant `llm.chat` and `memory` and configure a [dialogue store](memory.md).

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

This assistant can answer “What does README.md say?” and then “Summarize that in one sentence.” Grant `tools` and `files` for the `app` workspace, and allow `files_read` in restricted skills. The follow-up sees the previous answer. A request for fresh file contents needs another read.

**Keep commands out of history.** Use [`respond(msg, options)`](composable-helpers.md#loopsrespond) in the fallback branch. Pass the whole message so the helper can find the right history. For a standalone question use `turn(msg.text)` instead.

## Choose tools for a loop

Register a built-in at the top of the file. `tool.set` returns the model-facing names, so the same `reader` works on both sides of this table. Keep `maxToolCalls` on the call that gets the tools.

| Inbox loop | Single exchange | When the model sees tools |
| --- | --- | --- |
| [`loops.chat`](standard-loops.md#loopschat) | [`loops.turn`](composable-helpers.md#loopsturn) | Each new question, without history |
| [`loops.assistant`](standard-loops.md#loopsassistant) | [`loops.respond`](composable-helpers.md#loopsrespond) | Each question with recent dialogue. Only the successful text pair is saved. |
| [`loops.agent`](standard-loops.md#loopsagent) | [`loops.execute`](composable-helpers.md#loopsexecute) | Execution only. Planning stays tool-free. |

Omit `tools` or pass `[]` to skip discovery. When tools are enabled, the defaults allow three rounds and eight calls **in total** per exchange. A final model call can still produce the answer. [Test the file reader](built-in-loops.md#read-a-file-with-a-built-in-tool), [select tools per message](composable-helpers.md#filter-tools-per-message) or [check the limits](loops-reference.md#chat-and-turn-options).

## Tasks and research

### `loops.agent`

`loops.agent(options?)` asks the model to plan each goal without tools, then runs one bounded exchange to execute the plan. A failed plan stops execution. Budget for at least two model calls on success. Only the execution step receives the selected tools.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.agent();
}
```

For a plan the user can inspect without taking action, return [`loops.plan`](composable-helpers.md#loopsplan) from a text handler.

To run the task only for selected messages, return [`execute(msg.text, options)`](composable-helpers.md#loopsexecute) from `onText`.

### `loops.reviewer`

`loops.reviewer({ criteria, iterations? })` generates an initial answer and revises it against nonblank criteria. Each pass costs one more `llm.chat` call. Choose 1–3 passes, default 1. A failed step stops the chain.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.reviewer({ criteria: "Keep the release note under 40 words.", iterations: 2 });
}
```

Already have a draft? Pass it directly to [`loops.review`](composable-helpers.md#loopsreview) to skip the initial generation.

For a sequence you design yourself, use the [`workflow` helper](composable-helpers.md#loopsworkflow). Studio’s **Workflow** preset combines it with `onText`.

### `loops.researcher`

`loops.researcher({ count })` searches the web for the user’s text. The options object is optional. Request 1–10 results, default 5. Configure search and a model, then grant `net.search` and `llm.chat`.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.researcher({ count: 3 });
}
```

The model sees titles, HTTP(S) links and snippets. Empty results skip the model call. The loop appends retrieved links missing from the answer. Open the sources to verify important claims.

## Working with other agents

### `loops.router`

`loops.router({ routes, fallback, select?, timeoutSeconds? })` matches the first word exactly, including the slash. A custom `select(msg)` can return a different key. Map keys to local functions or fixed addresses. A remote worker receives the full text, including the command.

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

For live use, give the router `agent.request` and set `can_contact: [worker]`. Keep destinations in trusted code or configuration. Contact and timeout errors propagate. Use [`loops.route`](composable-helpers.md#loopsroute) inside a handler to catch them.

### `loops.worker`

`loops.worker(handler)` responds only to agent requests with a request ID. The runtime correlates the returned object with the request. Save this example as an agent named `worker` to pair it with the router above.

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

Send `/ask hello` to the router and expect `HELLO`. To test the worker alone, use `type: request` in a [mock scenario](testing.md#test-a-behavior-preset). Ordinary chat messages are skipped.

Call this worker from your own code with [`delegate`](composable-helpers.md#loopsdelegate). The caller needs permission to contact it.

### `loops.supervisor`

`loops.supervisor({ workers, timeoutSeconds? })` sends the same text to 1–8 distinct `agent:name` addresses in order. Each worker has 1–60 seconds to respond, default 10. A model combines the replies. Grant `agent.request` and `llm.chat` and allow both names in `can_contact`.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.supervisor({ workers: ["agent:writer", "agent:editor"], timeoutSeconds: 10 });
}
```

Both workers must return nonblank `text`. An exception, `ok: false` or missing text stops further requests and skips synthesis. Earlier workers may already have acted.

To keep partial replies, [catch errors for each worker](composable-helpers.md#loopsbatch) and decide how to combine the answers.

## Handle several kinds of events

### `loops.events`

`loops.events(handlers)` handles several event types in one session. Return text or a turn result from `text` and a payload object from `request`. The `timer`, `cron`, `boot`, `shellResult` and `fallback` callbacks handle their own side effects. An event without a matching handler or fallback is skipped.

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

This example needs `session.state`. A `shell.result` event updates the answer to the next text message. The handler itself starts no jobs.

Already reading `session.inbox()` yourself? Pass one message and the same handlers to [`dispatch`](composable-helpers.md#loopsdispatch).

## Timers and monitoring

Both loops need `scheduler`, `session.state` and a running session. Choose **Config → Daemon (persistent)** for unattended work. Each uses the same timer slot in session state. For multiple timers in one session, register them directly and handle timer IDs in `loops.events`.

### `loops.schedule`

`loops.schedule(when, handler)` runs a callback for each matching tick. Pass an interval in seconds (minimum 0.1), or a supported cron expression such as `0 9 * * *` for 09:00 daily in the scheduler’s local time.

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

This counts hourly ticks without invoking a model. A timer has no user reply target. To deliver a message proactively, configure a destination and grant `channel.push`.

### `loops.monitor`

`loops.monitor({ query, every, channel?, replyTo? })` tracks the top web search result. Configure a search provider and grant `net.search`. This example records the first usable result and later changes to its title or URL.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.monitor({ query: "Sandclave releases", every: "*/15 * * * *" });
}
```

The interval here is 15 minutes. The latest result lives at `sandclave.loops.v1.monitor` in session state. To send notifications, supply both `channel` and `replyTo` and grant `channel.push`. Delivery precedes the state write, so a failed write can cause a duplicate notification.


## Choose an entry point

For an existing project, check `./sandclave loop catalog` or [compare Studio presets](built-in-loops.md#choose-a-behavior). Each of the twelve standard loops waits for messages, so calling a second loop below the first leaves it unreachable. Use [helpers](composable-helpers.md) to combine steps within one loop.
