# Standard loops

Choose one function to receive messages for a session. It waits for the next event, runs your handler and waits again. Use [composable helpers](composable-helpers.md) for individual steps inside that handler.

## Choose an entry point

| When you need to… | Start with |
| --- | --- |
| Answer independently or keep recent dialogue | [`loops.chat`](#loopschat) · [`loops.assistant`](#loopsassistant) |
| Plan a task, research a question or improve a draft | [`loops.agent`](#loopsagent) · [`loops.researcher`](#loopsresearcher) · [`loops.reviewer`](#loopsreviewer) |
| Write your own text or event handlers | [`loops.onText`](#loopsontext) · [`loops.events`](#loopsevents) |
| Forward a command, answer a request or coordinate workers | [`loops.router`](#loopsrouter) · [`loops.worker`](#loopsworker) · [`loops.supervisor`](#loopssupervisor) |
| Run periodically or track changes | [`loops.schedule`](#loopsschedule) · [`loops.monitor`](#loopsmonitor) |

Each example below is a complete entry file. Pick one. A second inbox loop placed after the first would wait indefinitely for the first to return. All 12 functions return `void` and use synchronous Prelude v2 callbacks.

In Studio, open **Projects → New agent** or **Compose → Behavior** on a standard draft. The [13 presets](built-in-loops.md#choose-a-behavior) include **Workflow**, which combines `loops.onText` with the [`workflow` helper](composable-helpers.md#loopsworkflow). Run `./sandclave loop catalog` to inspect the installed Runtime.

## Choose tools for a loop

Start with the [file reader walkthrough and mock scenario](built-in-loops.md#read-a-file-with-a-built-in-tool). Register tools once at the top of the file. Pass a selection to the specific loop or helper that should offer them.

| Inbox loop | Single exchange | When the model sees tools |
| --- | --- | --- |
| `loops.chat` | `loops.turn` | Each new question, without history |
| `loops.assistant` | `loops.respond` | Each question with recent dialogue. Only the successful text pair is saved. |
| `loops.agent` | `loops.execute` | Execution only. Planning stays tool-free. |

All six accept `tools`. For a fixed set, use `tool.set(["files.read"])` and pass the returned names. With `tool.use("files.read")`, supply `tools: ["files_read"]` yourself. To select tools at run time, pass [filtered ToolSpec entries](composable-helpers.md#filter-tools-per-message) from `tools.list()`. Omit `tools` or pass `[]` to skip discovery.

`loops.onText` and `loops.events` take handlers. Put tool options on the helper inside the handler. For a workflow, use a callback such as `value => loops.turn(value, { tools: reader })` for the step that needs files. `loops.researcher` calls search directly and takes `count`.

## Conversation

### `loops.chat`

`loops.chat(options?)` answers each nonblank user message with the agent’s instructions and the current text. Earlier replies visible in the chat window stay out of the model request. Live generation needs a model and `llm.chat`.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

Chat, Assistant and Task agent all accept `tools`, `maxToolRounds` and `maxToolCalls`. Tools are off by default. When enabled, the defaults are 3 tool rounds and 8 calls per exchange. A final model call can follow the last round. See [tool registration](standard-tools.md) and [option limits](loops-reference.md#chat-and-turn-options).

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

To keep commands like `/help` out of memory, use [`onText` with `respond`](composable-helpers.md#commands-and-conversation).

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

## Custom handlers

### `loops.onText`

`loops.onText(handler)` calls your handler for nonblank user text and skips other events. Return a nonblank string or a `TurnResult`. The wrapper sends the reply once. Calling `session.send` in the same handler risks a duplicate.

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

## Build your own handler

Start with [Composable helpers](composable-helpers.md) for commands, review pipelines and delegation. See the [Loop API](loops-reference.md#standard-loops-sandclaveloopsv1) for failure reasons or open the [TypeScript declarations](ts/standard_loops.d.ts) for exact types.
