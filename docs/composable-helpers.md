# Composable helpers

A helper processes one input and returns control to your code. Choose a [standard loop](standard-loops.md) to receive messages, then combine helpers inside its handler. Every TypeScript example below can serve as a complete entry file.

## Pick a pattern

| Goal | Helpers |
| --- | --- |
| [Answer a command or continue a conversation](#commands-and-conversation) | `turn` · `respond` |
| [Read earlier turns or save only the final answer](#scoped-memory) | `history` · `recall` · `context` · `remember` |
| [Preview a plan or carry out a task](#planning-and-execution) | `plan` · `execute` |
| [Draft, revise and handle failure](#writing-and-revision) | `evaluate` · `review` · `workflow` · `retry` |
| [Ask several workers for status](#delegating-work) | `delegate` · `batch` |
| [Handle different messages in one inbox](#routing-and-delivery) | `route` · `dispatch` |

**Who sends the reply?** Return a string or a `TurnResult` from `onText` or the `text` handler in `events`. The wrapper sends it. In a manual inbox, `dispatch` handles delivery for text and agent requests. Choose one delivery path per message.

**What can fail?** A successful `TurnResult` has `ok: true` and `text`. A failed result has `ok: false` and `reason`. Both report tool rounds and calls. Check `ok` before using `text`. Invalid inputs and some host operations can throw. See [failure reasons and limits](loops-reference.md#chat-and-turn-options) and the [TypeScript definitions](ts/standard_loops.d.ts).

## Commands and conversation

### `loops.turn`

`loops.turn(input, options?) → TurnResult` runs one bounded model exchange. A string includes the agent’s instructions. A `ChatMessage[]` supplies the entire context, including any system message you want. The helper leaves the input unchanged and does no automatic dialogue reads, writes or delivery.

Grant `llm.chat` for generation. To offer tools, pass model-facing names or `ToolSpec` entries in `options.tools` and check [registration and permissions](standard-tools.md). Use `maxToolRounds` and `maxToolCalls` to limit work in this exchange.

### Filter tools per message

Use `tools: tools.list()` when the model should see **every visible tool**, including custom and native tools. For a narrower selection, filter the `ToolSpec[]` inside the handler. In this example the agent registers two file tools. Only `/docs ` can ask the model to read a file. The model never receives the directory listing tool.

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

`tools.list()` runs inside the loop. Each entry has `type: "function"` and a nested `function.name`. The empty-selection check gives a direct reply when the reader is hidden. Without that check, `tools: []` would run a tool-free model turn. An exception from your own `tools.list()` call propagates to your handler.

Try this **Mock scenario**. The first message skips discovery. The second gets its answer from the file.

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

**Why two list operations?** The handler selects names from the first list. The turn checks those names against the latest visible definitions before calling the model. Dynamic factories can run on both calls. To use a fixed reader with one lookup, register it with `tool.set` and pass the returned list as in the [built-in example](built-in-loops.md#read-a-file-with-a-built-in-tool).

You can mix names and specs. For example, `tools: [...readers, "files_list"]` adds listing to this branch when both tools are visible. Each name must appear only once. The same selection works with `loops.respond(msg, { tools: readers })` for history or `loops.execute(msg.text, { tools: readers })` for planning followed by execution.

### `loops.respond`

`loops.respond(msg, options?) → TurnResult` builds a budgeted context from the incoming message and recent history, generates an answer and stores a successful text pair before returning it. This is the single-message form of [`loops.assistant`](standard-loops.md#loopsassistant). It needs `llm.chat`, `memory` and a dialogue store.

### Keep commands out of history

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

`/help` is local. `/once` uses the model without automatic dialogue storage. Other messages use the last six turns, subject to the token budget. Trace capture is configured separately.

## Scoped memory

These four helpers require `memory` and a [dialogue store](memory.md). They use the same partition as `respond`, derived from the session, channel, sender, user and membership identifiers. Pass the original user message so that identity stays intact.

### `loops.history`

`loops.history(msg, limit?) → ChatMessage[]` reads the user and assistant messages from recent turns. The limit counts turns, from 1 to 100, default 20. A turn can contain multiple messages. Tool transcripts are excluded.

### `loops.recall`

`loops.recall(msg, limit?) → TurnHit[]` searches the same partition using `msg.text`. Each hit includes `turn` and `key` and may include a score. The default is 6 hits, range 1–20. Use a searchable store and handle an empty result.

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

This example only reads. Run it against a thread with saved turns. A new thread can legitimately return zero for both queries.

### `loops.context`

`loops.context(msg, limit?) → ChatMessage[]` combines effective instructions, recent dialogue and the current user text, then applies the history token budget. The turn limit is the same as `history`. Pass the array directly to `turn` to avoid repeating the current message.

### `loops.remember`

`loops.remember(msg, text) → TurnRecord` stores the user text and final nonblank reply using the message ID. Use it when you control which answer deserves to be saved. Calling it after `respond` would attempt a second write.

### Save only the revised answer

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

The draft stays out of dialogue history. A failed model step skips the write. The write happens before delivery, so a failed send can still leave a saved exchange.

## Planning and execution

### `loops.plan`

`loops.plan(goal) → TurnResult` requests a short plan in one tool-free model call. Use it to preview an approach without executing the proposed actions.

### `loops.execute`

`loops.execute(goal, options?) → TurnResult` creates a plan, then runs one bounded turn with the goal and plan. Only that second step receives tool options. A failed plan ends the operation. Both helpers require `llm.chat`.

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

Send `/plan Write release notes` to preview a plan. Send `Write release notes` to plan and execute. The second message starts a fresh plan. If a specific plan needs approval, store it explicitly and check approval before taking action.

## Writing and revision

### `loops.evaluate`

`loops.evaluate(draft, criteria) → TurnResult` asks the model to revise an existing draft once. On success, `text` holds the revised draft. For example, `loops.evaluate(draft, "Keep the dates.")` asks for new wording while retaining dates.

### `loops.review`

`loops.review(draft, criteria, iterations?) → TurnResult` feeds each revision into the next pass. Choose 1–3 passes, default 1. The first failed result stops the process. [`loops.reviewer`](standard-loops.md#loopsreviewer) also generates the initial draft.

### `loops.workflow`

`loops.workflow(input, steps) → TurnResult` passes text through 1–16 sequential steps. A prompt string starts a model turn with the previous value. A callback can return nonblank text or a `TurnResult`. A failed result stops the chain, while exceptions propagate. Each model step has its own tool limits.

### `loops.retry`

`loops.retry(input, attempts?) → TurnResult` retries a tool-free model turn only for `model_failed`. The limit includes the first attempt, default 2, range 1–3. An empty reply ends the operation immediately. Keep writes, worker requests and other effects outside retry logic.

### Draft, revise and format a headline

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

The first two steps need `llm.chat`. Formatting runs locally. Paste this into **Mock scenario** and choose **Test draft**. On the successful path, expect two model calls and one uppercase reply.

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

## Delegating work

### `loops.delegate`

`loops.delegate(address, payload, timeoutSeconds?) → Record<string, unknown>` sends one request and returns its reply payload. The default timeout is 30 seconds. Grant `agent.request` and allow the destination in `can_contact`. Contact and timeout errors throw. Validate the reply before using it.

### `loops.batch`

`loops.batch(items, process) → R[]` calls `process(item, index)` sequentially for up to 32 items and returns results in input order. An exception stops the batch. A returned failure object is an ordinary array element.

### Keep partial results when a worker times out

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

This example allows five seconds per worker and returns a status line for each one. Catching failures inside the callback keeps the second request independent of the first. Use [`loops.supervisor`](standard-loops.md#loopssupervisor) when you need a model to combine successful replies.

## Routing and delivery

### `loops.route`

`loops.route(msg, options) → string or TurnResult` chooses a local handler or a fixed address using the first word or your `select(msg)` function. A remote target needs `agent.request` and contact permission. The caller decides how to deliver the result.

### `loops.dispatch`

`loops.dispatch(msg, handlers) → void` handles one event you already received. It sends the text handler’s reply, correlates a request handler’s payload with its request ID, and skips unhandled events without a fallback. Other callbacks handle their own effects.

### Mix local commands and worker requests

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

Here `route` selects the reply and `dispatch` sends it. To let the library read the inbox too, pass the same handlers to [`loops.events`](standard-loops.md#loopsevents). Use [mock requests and timer events](testing.md#test-a-behavior-preset) to test each branch.
