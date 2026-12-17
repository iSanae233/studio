# Composable helpers

Keep [`loops.onText`](standard-loops.md#loopsontext) in charge of receiving messages and sending replies. Inside it, use a helper for the part that changes. Here the same assistant can answer a command, take a one-off question or continue the conversation.

## Commands and conversation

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

Try `/help` first. It works locally. Send `/once What is Git?` for a single model answer. Send `My project is Juniper` and then `What is my project?` to exercise history. The last two messages need a dialogue store and `memory`. All model paths need `llm.chat`. Trace capture has separate settings.

### `loops.turn`

Use `turn(msg.text, options)` for the same independent answer as [`chat`](standard-loops.md#loopschat). A string includes the agent’s instructions. An array supplies the complete conversation, so include your own system message if needed. `turn` leaves the input unchanged and returns a `TurnResult` without sending or saving it.

Return the result directly to let `onText` send the answer or a generic failure message. To write your own fallback, check `ok` first.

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

Both outcomes report `rounds` and `calls`. Invalid options and some host operations throw exceptions. See [failure reasons](loops-reference.md#turn-failures) and [handling exceptions](loop-recipes.md#catch-failures-per-turn).

### `loops.respond`

`loops.respond(msg, options?) → TurnResult` builds a budgeted context from the incoming message and recent history, generates an answer and stores a successful text pair before returning it. This is the single-message form of [`loops.assistant`](standard-loops.md#loopsassistant). It needs `llm.chat`, `memory` and a dialogue store.

## Filter tools per message

For a fixed selection, [register the tools once](standard-tools.md#start-with-one-tool) and pass the names. To offer **every visible tool**, including custom tools, you can return `loops.turn(msg.text, { tools: tools.list(), maxToolCalls: 2 })`. The limit covers two calls in total, even across several rounds. It leaves the entire list available to the model.

To control which tools the model sees, filter the `ToolSpec[]` inside the handler. Here `/docs` allows a read. The directory listing stays hidden from the model on every branch.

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

For the same plan and execution on every message, use [`loops.agent`](standard-loops.md#loopsagent).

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

Use [`loops.worker`](standard-loops.md#loopsworker) on the receiving side. A worker responds to a request with a payload. The caller decides what the user sees.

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
If routing is all you need, pass the options directly to [`loops.router`](standard-loops.md#loopsrouter).
