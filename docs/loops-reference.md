# Loop API

Look up the options, return values and failure modes of `sandclave:loops/v1`. For runnable examples, start with [Write a loop](loops.md). For direct calls such as `llm.chat` and `session.send`, see [Operations](ops-reference.md).

## Standard loops (`sandclave:loops/v1`)

Import `{ loops }` from `"sandclave:loops/v1"`. A [standard loop](standard-loops.md) waits for messages until the session stops. A [helper](composable-helpers.md) handles one input and returns control. All callbacks run synchronously. The [type declarations](ts/standard_loops.d.ts) list every overload and field.

### Chat and turn options

`chat` and `turn`, `assistant` and `respond`, and `agent` and `execute` all accept `LoopOptions`. Only `assistant` and `respond` also take `history`. Planning runs without tools.

| `LoopOptions` field | Type | Default | Bounds / Notes |
| --- | --- | --- | --- |
| `tools` | Names and/or `ToolSpec` entries | `[]` | Exactly one match per name in `tools.list()` |
| `maxToolRounds` | `number` | `3` | `1..8` |
| `maxToolCalls` | `number` | `8` | `1..32` |

- **Input** — A string adds the agent’s instructions. A `ChatMessage[]` supplies all context. Include the current question and match historical tool calls to results by ID. `turn` leaves the array unchanged and never executes historical calls.
- **Selection** — `tools` accepts `readonly (string | ToolSpec)[]`. A spec selects a tool by `function.name`. The runtime uses the visible schema and handler. [Register handlers](standard-tools.md#start-with-one-tool) separately. Empty names, malformed entries or duplicates throw.
- **Discovery** — Omit `tools` or pass `[]` to skip lookup. A nonempty selection adds one lookup per turn, even if [your code calls `tools.list()`](composable-helpers.md#filter-tools-per-message). If an older editor or runtime expects strings, use `selected.map(spec => spec.function.name)` or update both together.
- **Limits** — A round can contain several sequential calls. `maxToolCalls` counts them across all rounds. The model may still write a final answer without tools. A serialized tool result may use up to 16 KiB of UTF-8 and all results together up to 64 KiB.

### Turn failures

A `TurnResult` always reports `rounds` and `calls`. Read `text` when `ok` is true and `reason` otherwise. Returning a failure from `onText` triggers one generic reply. The wrapper never retries delivery. Invalid arguments and handler exceptions can still throw.

| `TurnFailure` reason | Meaning |
| --- | --- |
| `"tool_unavailable"` | Requested tool missing or duplicated in `tools.list()` |
| `"invalid_call"` | Model emitted a tool call outside the requested list or malformed arguments |
| `"tool_failed"` | `tools.run` failed, threw or returned an unusable result, including more than `16 KiB` for one result or `64 KiB` total |
| `"limit_reached"` | The model requested calls beyond `maxToolRounds` or `maxToolCalls` |
| `"model_failed"` | `llm.chat` failed |
| `"empty_response"` | Model returned no text and no tool calls |

### Built-in behaviors and single-message helpers

| Loop | Related call or return value | Contract |
| --- | --- | --- |
| [`chat(options?)`](standard-loops.md#loopschat) | [`turn(input, options?)`](composable-helpers.md#loopsturn) | One independent model exchange per nonblank user message. |
| [`onText(handler)`](standard-loops.md#loopsontext) | Return text or a `TurnResult` | The wrapper delivers the returned reply. A handler can run `workflow` or other helpers. |
| [`assistant(options?)`](standard-loops.md#loopsassistant) | [`respond(msg, options?)`](composable-helpers.md#loopsrespond) | Accepts the same tool options as chat plus `history` (1–100 recent turns, default 20). Requires `memory` and a dialogue store. |
| [`agent(options?)`](standard-loops.md#loopsagent) | [`execute(goal, options?)`](composable-helpers.md#loopsexecute) | Calls `plan(goal)` without tools, then runs one bounded turn with the plan. A failed plan stops execution. |
| [`events(handlers)`](standard-loops.md#loopsevents) | [`dispatch(msg, handlers)`](composable-helpers.md#loopsdispatch) | Handles one of `text`, `request`, `timer`, `cron`, `boot`, `shellResult` or `fallback`. Unhandled events are skipped. Text returns a reply. Requests return a payload. Other handlers own side effects. |
| [`worker(handler)`](standard-loops.md#loopsworker) | [`delegate(address, payload, timeoutSeconds?)`](composable-helpers.md#loopsdelegate) | Workers reply using host request IDs. Delegation returns the reply payload and defaults to 30 seconds. Requires `agent.request` and an authorized contact. Timeout and contact errors propagate. |
| [`router(options)`](standard-loops.md#loopsrouter) | [`route(msg, options)`](composable-helpers.md#loopsroute) | Match the first word exactly, or return a key from `select(msg)`. Provide a `routes` map and a `fallback`. Each destination is a function or a fixed address expecting a text reply. |
| [`schedule(when, handler)`](standard-loops.md#loopsschedule) | [`events({ timer: handler })`](standard-loops.md#loopsevents) for existing timers | Supply seconds (minimum 0.1) or a supported `scheduler.cron` expression. Requires the host scheduler and `session.state`. Reserves `sandclave.loops.v1.timer` to replace the previous timer on startup. Use one per session. |

### Research, review, coordination and monitoring

Each of these loops waits for the next event. Each accepts one options object. The [behavior guide](built-in-loops.md) shows how to configure them in Compose.

| Method | Options | Live behavior |
| --- | --- | --- |
| [`loops.researcher()`](standard-loops.md#loopsresearcher) | Optional `count` from 1 to 10, default 5 | Uses `net.search` and `llm.chat`. Sends titles, HTTP(S) links and up to 1,200 characters of each snippet to the model. With no usable sources it skips generation. It appends retrieved links missing from the answer. |
| [`loops.reviewer({ criteria })`](standard-loops.md#loopsreviewer) | Nonblank `criteria` and optional `iterations` from 1 to 3, default 1 | Generates a draft and calls `review` with the criteria. A failure ends the chain. Budget for 2–4 model calls per successful message. |
| [`loops.supervisor({ workers })`](standard-loops.md#loopssupervisor) | 1–8 distinct `agent:name` addresses, optional `timeoutSeconds` from 1 to 60 per worker, default 10 | Requires `agent.request`, authorized contacts and `llm.chat`. Requests run sequentially. An error, explicit `ok: false` or missing text stops the chain. Each reply contributes at most 4,000 characters to synthesis. |
| [`loops.monitor({ query, every })`](standard-loops.md#loopsmonitor) | Nonblank search query, seconds or cron expression, optional `channel` and `replyTo` together | Requires `scheduler`, `session.state` and `net.search`. Stores the query, title and URL in `sandclave.loops.v1.monitor`. Skips empty or unchanged results. An explicit destination also requires `channel.push`. |

Monitor shares the timer slot used by `schedule`. With notifications enabled, it pushes the first result and each change before saving state. A failure between delivery and the state write can result in a duplicate. Search snippets and worker responses are untrusted evidence. Verify important claims against the sources.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.supervisor({ workers: ["agent:writer", "agent:editor"], timeoutSeconds: 10 });
}
```

The caller needs `can_contact: [writer, editor]`. Each worker receives `{ text }` as the request payload and should return an object with nonblank `text`. Mock tests supply the reply via `ops.agent.request`.

### Conversation history

`history(msg, limit?)` reads recent user and assistant messages for the same session, sender, channel and tenant identity. `context(msg, limit?)` adds effective instructions and current input, then applies the history budget. `remember(msg, text)` saves a text pair. `respond` saves only a successful pair before delivery, so a failed send can still leave history. Fixed commands bypass that path. `recall(msg, limit?)` searches this partition (default 6, maximum 20). Storage durability and search support depend on the memory profile.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.events({
    text: msg => {
      const messages = loops.context(msg, 8);
      const result = loops.turn(messages);
      if (result.ok) loops.remember(msg, result.text);
      return result;
    },
    request: req => ({ text: String(req.payload.text ?? "").trim() }),
  });
}
```

### Combine steps

- `workflow(input, steps)` passes text through 1–16 prompts or callbacks. A failed result stops the chain. Each model step has its own limits.
- `evaluate(draft, criteria)` revises text once. `review(draft, criteria, iterations?)` applies 1–3 revisions. `retry(input, attempts?)` retries only tool-free model failures (default 2 attempts, maximum 3).
- `batch(items, process)` processes up to 32 items in order. Exceptions stop processing. Use `session.state` to checkpoint explicit progress. Host approval policies continue to govern tool execution.
- Test scenarios accept `type: timer` for a synthetic tick and `type: request` for a synthetic worker request. Mock `agent.request` under `ops` with a JSON message containing `payload`. The mock keeps up to 100 dialogue records within a run. Timer tests simulate delivery immediately. They do not verify real scheduling, hot reload, or delivery guarantees.
