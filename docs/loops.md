# Coding script loops

A practical guide to writing Sandclave session loops in TypeScript / JavaScript:
the execution model, the whole script API, worked patterns, and the mistakes that
are easy to make.

Runnable starter bots live in [`examples/`](https://github.com/sandclave/studio/tree/main/examples).

The bundled TypeScript declarations are at [ts/af.d.ts](ts/af.d.ts); open them from this page to inspect the API surface in an editor.

## Contents

1. [The smallest loop](#1-the-smallest-loop)
2. [Execution model](#2-execution-model)
3. [Messages](#3-messages)
4. [State and persistence](#4-state-and-persistence)
5. [Capabilities](#5-capabilities)
6. [API reference](#6-api-reference)
7. [Patterns](#7-patterns)
8. [Resilience](#8-resilience)
9. [Prompt assembly and token budgets](#9-prompt-assembly-and-token-budgets)
10. [Testing and debugging](#10-testing-and-debugging)
11. [Gotchas](#11-gotchas)
12. [Quick reference table](#12-quick-reference-table)
13. [Support chunks, shadows and route handlers](#13-support-chunks-shadows-and-route-handlers)
14. [Composing loops with `sandclave:loops/v1`](#14-composing-loops-with-sandclaveloopsv1)

---

## 1. The smallest loop

A session loop is a TypeScript / JavaScript module that defines a global or
exported `loop()` function. The runtime creates one fresh isolated QuickJS-NG VM state
per session and calls `loop()`; the function runs for the lifetime of that
session.

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();      // parks until the next message
    session.send("echo: " + (msg.text || ""));
  }
}
```

Point an agent at the file:

```yaml
agents:
  echo:
    loop: ./loops/echo.ts
```

Point an agent at the file and enable a webhook channel (note that `sandclave.example.yaml` starts with `channels: []`):

```bash
./sandclave run -config sandclave.yaml
curl -X POST localhost:8080/webhook/local/ \
     -H 'Content-Type: application/json' \
     -d '{"from":"alice","text":"hello"}'
# echo: hello
```

### The one required line

Every script chunk — loop, support chunk, or route handler — must declare the
prelude API version in its leading comment block:

```ts
// af-prelude-version: 2
```

A chunk with no directive, or with another version, is refused **before it
runs**. There is no compatibility window: the prelude and the scripts that use
it move together. The version is `vm.PreludeVersion` in the source (visible to
scripts as `af.version`) and is shown by `GET /admin/api/studio/catalog`; the
current value is **2**.

### Validate before you run

The Studio app (`/admin/api/studio/*`) validates a loop by checking the
directive, stripping TypeScript annotations, and compiling the chunk, then
applies it live. `POST /admin/api/studio/agents/validate` is the same check
without side effects. A plain compile check is also available from Go
(`vm.CompileCheck`).

A compile check proves syntax, not behavior: a loop that references a missing
global, calls a disabled capability, or does the wrong thing at runtime fails
on the first turn and shows up in the Studio trace.

---

## 2. Execution model

Each session is an **actor**:

- one actor goroutine, one mailbox, one isolated QuickJS-NG VM state + worker goroutine;
- messages are processed one at a time, in order;
- the loop never runs concurrently with itself.

The core native primitive exposed to JS is `__af_op(json_request)`. When a
script calls an op, the VM worker goroutine parks on a Go channel; Go executes
the request (inline for fast ops, on a worker pool for blocking ones), then
resumes the VM with `[json_response, ok]`. The prelude wraps this as `op(req)`
and throws an `Error` when `ok` is false. Because parked session goroutines wait
on Go channels, a parked session costs no OS thread.

```ts
// conceptually, what the prelude does for you:
const [resp, ok] = __af_op(json.encode(req));
if (!ok) throw new Error(String(resp));
return json.decode(resp);
```

### Park points and restarts

`session.inbox()` is the park point. While the session VM is parked waiting for
the next mailbox item, the session is idle and cheap. There is no need for
`time.sleep` polling loops — never write `while (true) { ... time.sleep(0.1); ... }`
to look for work; the mailbox is the work queue.

What happens around `loop()`:

| Event | Result |
|---|---|
| `session.inbox()` | parks until a message arrives |
| `session.send` / `reply` / `send_delta` / `push` / `push_user` / `session.state.*` / `llm.*` / `tools.run` / `store.*` / `shell.*` / `ssh.*` / `http.request` / `search.web` / `browser.*` / `files.*` / `mail.*` / `user.*` / `credential.get` / `scheduler.*` / `agent.{send,request,reply,list,spawn}` | yields across the Go bridge; resumes with the result |
| `session.exit`, `session.skip`, `log.*`, `time.sleep`, `agent.info`, `agent.config`, `tools.list`, `os.env`, `search.engines`, `openai.request`, `runtime.triggers`, `json.*`, `os.{time,date}` | inline / JS-local calls; no pool offload needed |
| `loop()` returns | the loop is **restarted** immediately (a finished loop is not an exited session) |
| an unhandled JS error escapes `loop()` | the loop crashes and restarts with exponential backoff (`1s` to `60s`), pausing for a 60s cooldown (or until hot reload) if 5 crashes occur within 60s |
| `session.exit()` | the session ends; the VM is torn down; timers/requests are reaped |
| `session.skip(reason?)` | skips replying without ending the session; records an `ignored` entry (`turn.skip` trace) visible in Event Center |

Two consequences worth internalizing:

- **To end a session, call `session.exit()`.** Returning from `loop()` restarts it.
- **Wrap fallible work in `try { ... } catch (err) { ... }`.** An uncaught
  provider error is a crash loop, not a single failed turn.

**In-memory JS variables are a cache, not storage.** A turn may start with a
fresh QuickJS-NG VM state: hot reload, failover, a lost lease, or the idle unload
(`runtime.sessions.idle_unload`, default 30m) all restart the loop from the top.
Anything a correct loop needs to remember between turns belongs in
`session.state.*`, memory or the store — a module variable that survives today's
restart may not survive the next one. A loop that keeps its cursor in a JS
variable is correct only until the conversation goes 30 idle minutes without a
message.

### Hot reload

An edit to the loop file (or any file inside a multi-file loop bundle such as `./loops/my-agent/` using relative or ES `import`s) restarts the session's VM from a fresh state at its next park point. Instructions and file-backed prompts reload in place; a route
handler rebuilds between messages; a shadowed support chunk restarts every live
session. A new version that does not compile leaves the running version in
place. Each session is one conversation: a single edit can restart every
instance's copy of that session, and the restart loses all JS memory state that
was not in `session.state`, memory, the store, or files.

### One op at a time

Each session runs a single-threaded QuickJS-NG runtime driven one op at a time by the
session actor (there is no `setTimeout` / `setInterval` event loop). Helper
functions and `tool.def` handlers run synchronously on that same VM goroutine
when called and may invoke host ops sequentially, returning control normally
when finished.

---

## 3. Messages

`session.inbox()` returns an object like this:

```ts
{
  id: "msg-...",                 // stable message id (audit joins on it)
  type: "user",                  // user | agent | timer | shell.result | cron | confirm.decision | boot | system
  from: "webhook:alice",         // core-stamped sender
  to?: "agent:planner",          // optional target address
  text: "hello",                 // channel text; may be empty
  channel: "webhook",            // origin channel (absent on timer/cron/boot)
  reply_to: "...",               // channel-specific recipient for a reply
  origin_owner?: "...",          // originating session key when relayed
  ts: 1730000000,                // Unix seconds
  payload: { ... },              // op-specific data (see below)
  attachments: [ ... ],          // MediaPart descriptors ({ type, text?, mime?, handle?, url?, data?, name?, size? })
  provenance: {                  // CORE-STAMPED; never loop-controlled
    kind: "channel",             // channel | agent | timer | shell | scheduler | system | studio
                                 // timer = a session.scheduler.* fire, scoped to the
                                 // tenant that scheduled it; scheduler = an engine
                                 // trigger and the only maintenance timer provenance
    principal: "webhook:alice",
    parent: "...",               // parent session id (agent messages)
    request_id: "...",           // correlation id (agent.request / agent.reply)
    user_uuid: "u_...",          // tenant this turn acts for (string; absent or "" when unlinked)
    membership_uuid: "...",      // group context, when one was validated
  },
}
```

### Message types

| `type` | Where it comes from | `payload` |
|---|---|---|
| `user` | a channel or the Studio playground | channel-specific (`chat_id`, `chat_type`, `chat_title`, `mentioned`, `is_reply_to_bot`, `reply_to_text`, `message_thread_id`, `text`, `openai.chat` fields, ...) |
| `agent` | `agent.send` / `agent.request` / `agent.spawn` traffic | the sender's payload object |
| `timer` | `scheduler.every/after/cron` | `{ timer_id: "..." }` |
| `shell.result` | a `shell.start` job ending | full `SandboxJob`: `{ ok, id, state, project, command, started_at, ended_at?, stdout, stderr, exit_code, timed_out, truncated, duration_ms, error?, changed?, deleted?, conflicts?, skipped? }` |
| `cron` | an engine `every:` / `cron:` trigger | the trigger's `payload:` copied verbatim |
| `boot` | the supervisor, for `persistent: true` agents | none |
| `system` | engine lifecycle messages (e.g. `agent.died`) | event-specific |

`timer`, `shell.result`, `cron` and `boot` turns have **no channel**. `session.send` replies
only to an active inbound message and fails with `no active message to reply
to`; use `session.push(channel, reply_to, text)` (cap `channel.push`) or
`session.push_user(uuid, text)` when there is a real recipient, or record state
for the next user turn.

### Identity comes from provenance

Read identity from `msg.provenance`, never from `msg.payload`:

- `user_uuid` is the tenant the turn acts for. It is **absent** when nothing
  stamped the message, and **empty** when the message belongs to no tenant.
- `membership_uuid` is set when the router proposed a group and the engine
  validated the sender's membership.
- A delegation hop carries the sender's tenant forward; the engine stamps it,
  and `payload.user_uuid` is ignored no matter who wrote it.

A loop cannot widen a tenant by putting a UUID in a payload.

### Attachments

When a channel ingested media, the message carries small descriptors:

```ts
{
  type: "image", mime: "image/png",
  handle: "media:<sha256>", name: "photo.png",
}
```

Forward them unchanged into `llm.chat` (`parts: msg.attachments`) or
`session.send` (`{ attachments: msg.attachments }`). Raw bytes never enter the
JS VM; the runtime resolves handles at the provider/channel boundary.

### Sending

```ts
session.send(text);                              // reply to the active message
session.send(text, { attachments: parts });      // with media
session.push(channel, reply_to, text);           // proactive egress; cap channel.push
session.push_user(uuid, text);                   // by identity uuid; cap channel.push
```

`session.send` and `session.push` pass through the core-owned safety egress
chain and the audit journal; a loop cannot bypass either. `session.push_user`
requires the identity layer and a bare UUID (the prelude adds `user:`).

---

## 4. State and persistence

There are four persistent places state can live, plus turn-local JS variables. Pick the smallest one that survives the
thing you need to survive.

| Mechanism | Scope | Survives hot reload | Survives restart | Multi-instance | Use for |
|---|---|---|---|---|---|
| JS local variables | this VM state | **no** | no | no | scratch within one turn |
| `session.state` | one session | yes | yes (runtime store) | yes, follows the session | cursors, counters, timer ids |
| memory profile (`memory.*`) | one agent (per user/key scope) | yes | yes | yes | conversational history, facts |
| `store.*` | a named table, with scopes | yes | yes | yes | raw key/value or vector data |
| `files.*` | one user/agent project tree | yes | yes | yes | documents and snapshots |

### `session.state`

A small durable key/value store for one session. It requires the
`session.state` capability (not in the default set).

```ts
session.state.set(key, value);   // value is any JSON-encodable JS value
session.state.get(key);          // null/undefined when never set
session.state.delete(key);
session.state.list();            // { [key]: value }
```

Limits: keys up to 128 characters from letters, digits, `. _ - :`; values up to
64 KiB; 256 keys per session. It is the right place for a timer id, a cursor, or
a step count — not for conversation history.

### Memory

`memory.write` routes a record through the profile's write chain (by default
`plugin:routing_table`) into the declared stores. `memory.recall` dispatches to
the profile's recall handler (`plugin:recency` by default, or
`plugin:semantic`).

```ts
// A canonical turn record: routed to the "dialogue" store by the default chain.
memory.turns.save({
  id: msg.id,
  messages: [
    { role: "user", content: msg.text },
    { role: "assistant", content: reply.text },
  ],
});

// A fact: routed to the "facts" store (top-level `text` triggers auto-embedding).
memory.write({ type: "fact", key: "name:" + msg.from, text: "..." });

// Explicit targets bypass the routing table.
memory.write({ targets: [{ store: "dialogue", key: "custom:" + msg.id, value: "..." }] });
```

`memory.recall` returns a **list** of records, each `{ key, value, meta }` — not
a `{ records }` wrapper. The query shape depends on the handler:

| Handler | Query |
|---|---|
| `plugin:recency` (default) | `{ store?, kind: "all" \| "prefix" \| "text" \| "time", prefix?, text?, k?, from?, to? }` |
| `plugin:semantic` | `{ text, store?, k? }` (needs an `embed_model` on the profile) |

Without a `store`, recency reads `dialogue`, so name the store for a text
search on `facts` (`{ kind: "text", store: "facts", text: "...", k: 5 }`).
A time window is `kind: "time"` with RFC3339 `from` and `to`. Recall returns
whatever the handler returns; recency and semantic both return the record
list. The [Memory](memory.md) guide covers profiles, stores and isolation.

### Raw stores

`store.*` is the lower-level table API. It is gated by the `memory` capability
and scoped by the engine (a private store keys rows per user, plus the service
and pre-upgrade rows; a pool-bound store is governed by tenancy grants).

```ts
store.put("table", "key", value, { ttl: 3600, vector: [...] });
store.get("table", "key");                 // { value, found }
store.query("table", { kind: "all" });     // { records: [{ key, value, meta }, ...] }
store.delete("table", "key");
```

Query kinds: `all`, `prefix` (`prefix: "..."`), `text` (`text: "...", k: n`),
`vector` (`vector: [...], k: n`), `time_range` (`from`, `to` as RFC3339).
The backend must support the kind: a store that declares `requires: ["vector"]`
(or `["text_search"]`) fails at boot when its backend cannot. Passing a vector
to a backend without the `vector` feature is an explicit error, never a silent
empty result.

### Files

The user-scoped file store (`files` capability) holds project trees with
engine-native snapshot versioning. Bytes stay engine-side; `put` takes text or
base64, `meta` returns metadata and a handle, and `read` returns bounded UTF-8 text (with `grep` and `patch` for search and surgical edits).

```ts
files.put("notes", "inbox/1.md", msg.text);
files.list("notes", "inbox/");
files.commit("notes", { ref: "main", message: "note " + msg.id });
files.checkout("notes", "main");
```

Scratch is per-session and TTL'd:

```ts
files.scratch.put("page.html", body);
files.scratch.read("page.html");
files.scratch.list();
```

---

## 5. Capabilities

Capabilities gate the script surface at runtime. A refused op throws a clear
`Error` naming the op, the agent and the missing capability — it does not vanish
into an undefined-property error.

| Capability | Gates |
|---|---|
| `llm.chat` | `llm.chat`, `llm.stream`, `llm.forward`, `llm.decide`, `llm.embed`, `llm.rerank`, `openai.request` |
| `memory` | `memory.*`, `store.*` |
| `tools` | `tools.list`, `tools.run` (declared tools follow visibility rules) |
| `agent.send` | `agent.send` (`agent.reply` is authorized by request ownership, `agent.list` is contact-scoped and ungated) |
| `agent.request` | `agent.request` |
| `agent.spawn` | `agent.spawn` |
| `net.http` | `http.request`, `http.get`, `http.post` |
| `os.env` | `os.env` (disabled in hosted/cell mode) |
| `net.search` | `search.engines`, `search.web` |
| `net.browser` | `browser.*` |
| `net.mail` | `mail.*` |
| `shell.exec` | `shell.*` |
| `net.ssh` | `ssh.*` |
| `files` | `files.*` |
| `scheduler` | `scheduler.*` |
| `session.state` | `session.state.*` |
| `users` | `user.current`, `user.usage`, `user.has_credential`, `user.get`, `user.list` |
| `channel.push` | `session.push`, `session.push_user` |

Defaults when an agent omits `capabilities`: `llm.chat`, `memory`, `tools`,
`agent.send`, `net.http`, `users`. Declare `net.search`, `net.browser`, `net.mail`, `shell.exec`,
`net.ssh`, `files`, `session.state`, `scheduler`, `channel.push`, `os.env`, `agent.request`, and `agent.spawn` explicitly.

Not gated by this table:

- `runtime.triggers()` — read-only deployment data;
- `credential.get(name)` — ungated but allow-listed per agent
  (`credentials: [...]`); every access is logged and counted.

`plugins.allow_capabilities` is the deployment ceiling: an agent cannot declare
more than it allows, a spawn child gets the intersection of parent and template,
and `plugins.enforce_capabilities: false` restores declare-only behavior for
old configurations. Do not rely on it.

---

## 6. API reference

All signatures below are the prelude's. Failures throw an `Error`; use
`try { ... } catch (err) { ... }` where a failure should not crash the loop.

### 6.1 `session`

```ts
session.inbox() -> Message                  // parks
session.send(text, opts?)                   // reply to the active message
session.send(text, { attachments: parts })
session.reply(t)                            // structured reply -> boolean
                                              // { text?, tool_calls?, finish_reason?, usage?, reasoning?, thinking? }
session.send_delta(text) -> boolean           // streaming delta
session.push(channel, reply_to, text, opts?) -> boolean // cap: channel.push
session.push_user(uuid, text) -> boolean      // cap: channel.push; identity layer
session.skip(reason?) -> boolean              // skip replying cleanly; records reason in Event Center
session.exit() -> never                       // end the session (never resumes)
session.state.set(key, value) -> boolean      // cap: session.state
session.state.get(key) -> value | null
session.state.delete(key) -> boolean
session.state.list() -> { [key]: value }
```

### 6.2 Logging and time

```ts
log.debug(msg) / log.info(msg) / log.warn(msg) / log.error(msg)
time.sleep(seconds)       // yields; the session is idle while parked
os.time() -> Unix seconds // UTC; takes no arguments
os.date([format,] t?) -> date object | string
os.env(name) -> string    // engine env var; "" when unset
```

`os.date` returns an object by default: `{ year, month, day, hour, min, sec, wday,
yday, isdst }`, `wday` 1 = Sunday, all UTC. Pass a strftime string for text:
`os.date("%Y-%m-%d %H:%M:%S", t)`. Supported directives: `%Y %y %m %d %e %H %I
%M %S %p %A %a %B %b %j %w %u %Z %%`. There is no local timezone; a leading `!`
is accepted as a no-op. Cron triggers, by contrast, match in
`runtime.timezone_offset_hours`.

### 6.3 `agent`

```ts
agent.info() -> {
  name, session_id, address, model, instructions,
  history_budget,
  memory: { stores?: { [name]: { backend, table, features: string[] | null, locality } },
            write?, recall?, embed_model?, rerank_model?, oversample? },
  shell: AgentShellInfo | null, ssh: Record<string, unknown> | null,
  skills: string[] | null, capabilities: string[] | null,
  agent_model?, instructions_append?            // per-user overrides
}
agent.config() -> {
  name, model, instructions_path, instructions_prompt?,
  prompts: { [key]: "text" },
  goal?: unknown,
  extras: { ... }
}
agent.send(address, payload?) -> boolean        // cap: agent.send
agent.request(address, payload?, timeout_s?) -> Message // cap: agent.request
agent.reply(request_id, payload?) -> boolean    // authorized by the request owner
agent.list() -> [ { session_id, agent, parent_id? } ]   // contact-scoped
agent.spawn(profile, spec?) -> { address, session_id, agent } // cap: agent.spawn
```

- `agent.info().instructions` is the system prompt after any per-user layer is
  applied; `agent_model` and `instructions_append` expose the override pieces
  if a loop wants to branch on them.
- `agent.info().memory.stores[name].locality` is `deployment`, `region` or
  `instance`: how far the store's data reaches. Durable conversation data (the
  `dialogue`/`facts` stores) belongs on a `deployment` or `region` store; an
  `instance` store dies with the process, which makes it a cache, not history.
  A single-instance deployment may use one deliberately, and a regional cell
  must set `locality_ok: true` on a durable store to do so.
- `agent.info().shell` (when a shell profile is bound) returns `AgentShellInfo` with resolved timeout bounds (`timeout`, `max_timeout`, `background_max_timeout`) and profile fields (`provider`, `environment`, `project`, `workdir`, `network`, `ignore`, `memory_bytes`).
- `agent.config()` is the deployment profile as data. Secret references render
  as opaque markers `{env: "VAR"}` / `{cred: "service"}`; resolved values never
  cross the bridge.
- Addresses: `agent:<name>` for a configured static agent, `session:<id>` for a
  live session (and for a spawned child — use `spawn_result.address`). `:new`
  is not accepted by `send`/`request`.
- `agent.request` cancels on timeout; the timeout is in **seconds**.
- `agent.reply` must use the request id from the core-stamped provenance:
  `msg.provenance.request_id`. Never build it from `msg.payload`.
- `agent.spawn` requires a `profiles.agent` template. The child's capabilities
  are parent ∩ template, and its contacts are the parent's contacts ∩ the
  template's. `spec` is accepted for compatibility but is **not applied** in
  this build; configure the template instead.

### 6.4 `scheduler`

```ts
scheduler.every(interval_s) -> { id }
scheduler.after(delay_s) -> { id }
scheduler.cron(expr) -> { id }
scheduler.cancel(id)
```

Timers deliver `Message{ type: "timer", payload: { timer_id: id } }` into the
same session. When `runtime.persistence` is configured (or `topology: regional`), timers are backed by SQL (`scheduled_timers`) and survive restarts and idle unloads; otherwise they live in memory only. A hot reload restarts the loop **without** clearing timers, so re-registering blindly duplicates them. Cancel the remembered id first (see [Timers and periodic work](#76-timers-and-periodic-work)).

`scheduler.cron` is a subset: `*/N * * * *` and fixed forms like `30 9 * * *`;
day-of-month, month and weekday must be `*`, and a `*/N` minute cannot be paired
with a fixed hour. Use `every`/`after` (or engine triggers) for richer schedules.

### 6.5 `llm`

```ts
llm.chat(messages, opts?) -> {
  text, thinking, thinking_blocks?, finish_reason, usage, tool_calls?, media?
}
llm.stream(messages, opts?) -> IterableIterator<string> & { close(): void }
llm.forward(opts?) -> { text, tool_calls?, finish_reason, usage, thinking, thinking_blocks?, media? }
openai.request() -> { model, stream, messages, params, tools?, tool_choice?, user?, metadata? }
llm.decide(input, questions, opts?) -> { answers, usage, model }
llm.embed(inputs, opts?) -> { vectors, usage }     // opts: { model?, task?, dimensions?, merged? }
llm.rerank(query, documents, opts?) -> { results: [ { index, score } ] } // opts: { model?, top_n? }
```

`messages` is an array of `{ role, content }` turns, or `{ role, parts: [...] }`
for multimodal turns. Tool history uses `tool_calls`, `tool_call_id`, and
`tool_result`/`content` on a `role: "tool"` turn. Replay `thinking_blocks` on
the assistant turn when continuing an Anthropic tool loop with thinking on.

`opts` for `llm.chat`:

```ts
{
  model: "default",          // a models: entry; "" = agent default
  temperature: 0.7,
  max_tokens: 4096,
  top_p: 0.9,
  stop: ["END"],             // string or string[]
  seed: 42,
  thinking: "off"|"low"|"medium"|"high"|"xhigh"|"max",
  tools: tools.list(),       // model-visible tool specs
  tool_choice: "auto",       // "auto"|"none"|"required"|"function:<name>"|{ name }|{ type?: "function", function: { name } }
  parallel_tool_calls: true,
  response_format: { type: "json_object" }, // or { type: "text" } | { type: "json_schema", json_schema: {...} }
}
```

`usage` is `{ input, output, cached, cache_write, reasoning }` where the
provider reports them.

**Streaming.** `llm.stream` returns a standard ES6 iterable. Iterate it with
`for (const delta of llm.stream(messages, opts))`; breaking out early triggers
`return()`, closing the underlying stream automatically (or call `iter.next()` /
`iter.close()` manually). It yields text deltas only — use `llm.chat` for usage
and tool calls. See [Streaming](#73-streaming).

**Embeddings.** `llm.embed` takes a single string, an array of strings, or a
mixed array of strings and part objects (`{ type: "image", handle: ..., url: ... }`);
`merged: true` folds everything into one vector (a Jina content group).
`llm.rerank` returns 0-based indexes into `documents`.

### 6.6 `memory` and `store`

```ts
memory.write(record, opts?) -> true
memory.recall(query, opts?) -> [ { key, value, meta } ]
memory.turns.save(turn, opts?) -> TurnRecord
memory.turns.recent(opts?) -> TurnRecord[]
memory.turns.messages(opts?) -> ChatMessage[]
memory.turns.search(query, opts?) -> TurnHit[]
memory.turns.to_messages(items, opts?) -> ChatMessage[]

store.put(table, key, value, opts?)   // opts: { ttl: seconds, vector: [...] }
store.get(table, key) -> { value, found }
store.query(table, query) -> { records: [ { key, value, meta } ] }
store.delete(table, key)
store.scopes(table) -> [ "user:<uuid>", ... ]   // maintenance provenance only
```

The memory record and query shapes are in [Memory](#memory). `store.scopes` is
only reachable from engine-fired maintenance provenance (`system` / `scheduler`
turns); a channel or agent-hop turn is denied. It is how a nightly distiller
enumerates user scopes without reading one user's turn.

### 6.7 `tools` and `tool.def`

```ts
tool.use(name, opts?)
tool.builtin(name, opts?) -> StandardToolDefinition
tool.def(spec | factory)
tools.list() -> [ { type: "function", function: { name, description, parameters } } ]
tools.run(name, args?, opts?) -> unknown
// opts: { idempotency_key?: "..." }
```

To expose an existing operation, choose a [standard tool, group or preset](standard-tools.md) with `tool.use`. For a custom tool, declare `tool.def` at the top level before `loop()`.

```ts
tool.def({
  name: "script:shout",
  description: "Uppercase the text and return it.",
  params: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  handler: function(args) {
    return { ok: true, shouted: String(args.text || "").toUpperCase() };
  },
});
```

Declared tools merge into `tools.list()` and dispatch in `tools.run`; a handler
that throws returns `{ ok: false, tool, error }` instead of killing the loop (returning `null`/`undefined` yields `{ ok: true, tool }`).
Visibility follows the agent's `skills` and `tools.policy.default` exactly as
Go-registered tools do — a hidden declared tool is not listed and not
dispatchable. The Go policy (`forbidden`, `needs_confirm`) does not gate the
loop's own declared handlers.

The standard `files_delete` handler always requests approval. Requiring confirmation for another standard tool hides it.

If a native tool has `needs_confirm: true`, the
runtime intercepts the call, mints a single-use approval record bound to the
session, workspace, eligible approver, action revision, arguments, and target
destination, and pauses for verified confirmation (channel `[ref:<id>]` /
`confirm.decision` or Studio inline approval with redacted argument preview).
Script inputs cannot forge or pass `confirmed: true`, and `opts.idempotency_key`
records durable write intent in the runtime store so retries replay completed
results and fail closed on uncertain interruptions (the prompt wait is bounded to
ten minutes).

### 6.8 `shell`

```ts
shell.run(command, opts?)   -> { ok, exit_code, stdout, stderr, duration_ms, timed_out,
                                 truncated, project, environment, changed?, deleted?, conflicts?, skipped? }
shell.start(command, opts?) -> SandboxJob                // result arrives in inbox
shell.status(job_id) -> SandboxJob
shell.cancel(job_id) -> SandboxJob
shell.packages(opts?)       -> { ok, action, project, manifest_path, packages, profile_packages?,
                                 environment_packages?, effective_packages, added?, removed?,
                                 translated?, apt_hints?, verified }

// opts: { project?, environment?, packages?, workdir?, env?, timeout? } // timeout in seconds
// shell.packages opts: { action?: "list"|"add"|"remove"|"set"|"clear"|"install"|"uninstall"|"replace",
//                        packages?, project?, verify?, translate_apt? }
```

Each call is one command in one sandbox on one project from the files store.
What the command writes in the project is stored when it ends; nothing else
survives to the next call, and the next call can run on any instance. A non-zero
exit code is a result; a job that could not run throws an error. Remote SSH connections use `ssh.spawn`,
`ssh.exec`, `ssh.read`, `ssh.write` and `ssh.close` instead (`net.ssh`). The
full rules are in the Script Plugin Development reference.

```ts
const conn = ssh.spawn({ host: "box:22", user: "dev" }) // -> { id, provider, state: 1 | 3 }
const out  = ssh.exec(conn.id, "uname -a")          // -> { stdout, stderr, exit_code, duration_ms }
ssh.write(conn.id, "/tmp/flag", "1")                // -> boolean
const txt  = ssh.read(conn.id, "/tmp/flag")         // -> { ok, path, content }
ssh.close(conn.id)                                  // -> boolean
```

### 6.9 `http` and `os`

```ts
http.request(opts) -> {
  ok, status, headers, body,
  truncated?, saved?, save_error?
}
http.get(url, opts?)
http.post(url, body, opts?)

// opts: {
//   method, url, headers, body, json, query, timeout,
//   auth: { service: "..." },      // stored credential, resolved by Go
//   save_to: "name",               // body also lands in files scratch
//   idempotency_key: "...",        // optional durable idempotency key
// }
```

Any HTTP status is a successful request result (`ok` says the request
completed; `status` says what the server said). The body is capped at 10 MiB
(`truncated` is set when it was cut); `save_to` also writes the full response
bytes to scratch (`saved: { name, handle, size, truncated? }`) while still returning `body`
up to the 10 MiB cap. Private, loopback, link-local and reserved destinations
are refused in the dialer unless allowed by `net` ACLs. `http.*` requires `net.http`; `os.env` requires the `os.env` capability (`os.env` returns `""` when unset and errors in hosted/cell mode).

Declarative `tools.http` entries also register as model-visible tools under `http:<name>`, governed by the same `net` ACL policy. Use those when the model should call a structured HTTP tool directly; use `http.request` when the loop itself needs a request.

### 6.10 `mail`

```ts
mail.imap_fetch(opts) -> { ok, mailbox, count, messages }
// opts: { host, port: 993, user, mailbox: "INBOX", unseen: false,
//         limit: 10, auth: { service: "..." } }
// messages: [ { seq, uid, flags, subject, from, to, date, body } ]

mail.smtp_send(opts) -> { ok, sent }
// opts: { host, port: 465, user, from, to: [...], subject,
//         text_body (or body), auth: { service: "..." } }
```

The password is resolved from the credential store at call time and never
crosses the bridge. `mail.*` obeys the unified `net` ACL policy and credential `allowed_hosts`.
Needs `net.mail`.

### 6.11 `files`

```ts
files.put(project, path, text | { data: base64, mime? } | { handle: "media:...", mime? }, opts?) -> { ok, entry }
files.meta(project, path) -> { ok, entry }
files.read(project, path, opts?) -> { ok, entry, content, total_lines, start_line, end_line, truncated }
files.grep(project, pattern, opts?) -> { ok, matches, files_scanned, files_matched, truncated, skipped_binary, skipped_large }
files.patch(project, path, patch, opts?) -> { ok, entry, replacements, previous_revision }
files.list(project, prefix?) -> { ok, entries }
files.delete(project, path) -> { ok: boolean }
files.projects() -> string[]
files.commit(project, { ref: "main", message: "..." }?) -> { ok, commit }
files.checkout(project, ref | commit_id) -> { ok, manifest }

files.scratch.put(name, text | { data: base64, mime? } | { handle: "media:...", mime? }, opts?) -> { ok, entry }
files.scratch.meta(name) -> { ok, entry }
files.scratch.read(name, opts?) -> { ok, entry, content, total_lines, start_line, end_line, truncated }
files.scratch.grep(pattern, opts?) -> { ok, matches, files_scanned, files_matched, truncated, skipped_binary, skipped_large }
files.scratch.patch(name, patch, opts?) -> { ok, entry, replacements, previous_revision }
files.scratch.list() -> { ok, entries }
```

Scope is engine-resolved from the turn's identity; a loop cannot name another
user's project. A commit is a full-tree snapshot with a parent pointer and a
named ref — versioning is engine-native, not a git server. Needs `files`.

### 6.12 `user`

```ts
user.current() -> { registered: false } | { registered: true, id, display_name?, identities }
user.usage() -> { registered: false } | { registered: true, input, output, cached, reasoning,
                  calls, failed, billable, used?, limit?, remaining?, unlimited?, in_flight? }
user.has_credential(service) -> { service, present }
user.get(id) -> UserProfile       // maintenance provenance only
user.list() -> UserProfile[] | null // maintenance provenance only
```

Read-only facts about the person the turn serves. `has_credential` answers
whether a key exists, never its value. `get`/`list` are limited to
engine-fired maintenance turns.

### 6.13 `runtime` and `credential`

```ts
runtime.triggers() -> {
  ok,
  triggers: [ {
    name, kind, run_on_boot,
    target: { profile }, payload,
    event: { channel, match } | cron | every,
  } ]
}

credential.get(name) -> { ok, name, value }
```

`runtime.triggers()` is the merged trigger list snapshotted at boot, available
to loops and route handlers. `credential.get` succeeds only for names in the
agent's `credentials:` allow-list; every access is logged and counted, and the
value should never be sent to a user.

### 6.14 `json`

```ts
json.encode(value) -> string
json.decode(text) -> value
```

Everything crossing the bridge is JSON-encoded. Consequences:

- JS distinguishes empty arrays `[]` from empty objects `{}` natively; arrays
  serialize as JSON arrays and plain objects serialize as JSON objects;
- functions, symbols, and cyclic objects cannot cross;
- `undefined` properties are omitted, while `undefined` array slots and
  `NaN`/`±Infinity` encode as `null`;
- `json.decode` requires a string and throws on malformed input.

### 6.15 `search`

```ts
search.engines() -> { engines, default }
search.web(query, opts?) -> { ok, query, engine, count, results, time_cost_ms }
// opts: { engine?, count?, time_range? }
// results[]: { title, url?, site?, summary?, snippet?, content?, published?, score?, engine? }
```

### 6.16 `browser`

```ts
browser.open(opts?) -> { ok, handle, id, url?, title?, status? }
browser.goto(id, url, opts?) -> { ok, url, title?, status? }
browser.click(id, selector, opts?) -> { ok }
browser.fill(id, selector, value, opts?) -> { ok }
browser.type(id, selector, text, opts?) -> { ok }
browser.press(id, selector, key, opts?) -> { ok }
browser.wait_for(id, selector, opts?) -> { ok }
browser.content(id, opts?) -> { ok, url, title?, mode, text?, html?, markdown?, links?, count?, chars?, truncated?, saved?, save_error? }
browser.screenshot(id, opts?) -> { ok, url, format, mime, size, handle?, path?, data_base64?, base64_truncated?, saved?, save_error? }
browser.eval(id, expression, arg?) -> { ok, value }
browser.close(id) -> { ok }
```

---

## 7. Patterns

Each pattern below shows the core loop code. For whole deployments that combine them — QQ and Telegram group chatbots with FTS5 or vector memory — see [`examples/qq-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-fts), [`examples/qq-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/qq-group-bot-vec), [`examples/telegram-group-bot-fts`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-fts), and [`examples/telegram-group-bot-vec`](https://github.com/sandclave/studio/tree/main/examples/telegram-group-bot-vec).

### 7.1 Request/response

The smallest loop reads from `session.inbox()` and replies with `session.send()`:

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    session.send("echo: " + (msg.text || ""));
  }
}
```

### 7.2 Conversational agent with memory

Recall recent turns, build the prompt, trim it to `history_budget`, reply, and record the turn:

```ts
const info = agent.info();
let messages: ChatMessage[] = [
  { role: "system", content: info.instructions || "You are a helpful assistant." },
  ...memory.turns.messages({ limit: 20 }),
  { role: "user", content: msg.text || "" },
];
messages = token_budget(messages, info.history_budget || 6000);
const reply = llm.chat(messages);
session.send(reply.text || "");
memory.turns.save({
  id: msg.id,
  messages: [
    { role: "user", content: msg.text || "" },
    { role: "assistant", content: reply.text || "" },
  ],
});
```

`token_budget` is a support chunk loaded into every session; it keeps the system
message and the newest message and drops the oldest history until the estimate
fits. A tool exchange — an assistant turn that asked for tools and the results
that answer it — is kept or dropped as one, so a trimmed history is always one a
provider accepts.

### 7.3 Streaming

Iterate `llm.stream(messages, opts)` with `for ... of` and push deltas with `session.send_delta()`. Breaking out early triggers `return()` to close the stream automatically (or call `iter.close()` manually). Remember: `llm.stream` yields text delta strings only — use `llm.chat` when you need `usage` or `tool_calls`.

```ts
let full = "";
for (const delta of llm.stream(messages, { model: agent.info().model })) {
  full += delta;
  session.send_delta(delta);
}
session.send(full);
```

### 7.4 Multi-round tool loop

The full tool-calling shape:

1. send the user turn with `tools: tools.list()`;
2. if the reply has `tool_calls`, append the **assistant** turn (including its
   tool calls and `thinking_blocks`);
3. run each call, append a `role: "tool"` turn with `tool_call_id`;
4. ask again — and keep looping, because the model may request another tool;
5. stop at a final text reply or a round cap.

```ts
const available = tools.list();
for (let round = 0; round < 6; round++) {
  const reply = llm.chat(messages, { tools: available, tool_choice: "auto" });
  if (!reply.tool_calls || reply.tool_calls.length === 0) {
    session.send(reply.text || "");
    break;
  }
  messages.push({
    role: "assistant",
    content: reply.text || "",
    tool_calls: reply.tool_calls,
    thinking_blocks: reply.thinking_blocks || undefined,
  });
  for (const call of reply.tool_calls) {
    const args = call.args || (typeof call.arguments === "string"
      ? json.decode(call.arguments)
      : {});
    const res = tools.run(call.name, args);
    messages.push({
      role: "tool",
      tool_call_id: call.id,
      content: json.encode(res),
    });
  }
}
```

A loop that runs tools but never sends their results back, or never asks again,
produces a model that appears to ignore its tools.

### 7.5 Declaring a tool in TypeScript/JS

Use `tool.def` at top level, before `loop()`. The handler runs on the
session VM and may call any op; a thrown error becomes `{ ok: false, tool, error }` (and `null`/`undefined` returns `{ ok: true, tool }`):

```ts
// af-prelude-version: 2
tool.def({
  name: "script:word_count",
  description: "Count words in a string.",
  params: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  handler: (args) => {
    const words = String(args.text || "").trim().split(/\s+/).filter(Boolean);
    return { ok: true, count: words.length };
  },
});

function loop() {
  while (true) {
    const msg = session.inbox();
    session.send(String(tools.run("script:word_count", { text: msg.text || "" }).count));
  }
}
```

### 7.6 Timers and periodic work

Register timers idempotently using `session.state` so hot reloads do not create duplicates, and distinguish them by `payload.timer_id`. Timer turns have no channel; use `session.push` / `session.push_user` instead of `session.send`:

```ts
// af-prelude-version: 2
function loop() {
  const prev = session.state.get("heartbeat_timer_id");
  if (typeof prev === "string" && prev) scheduler.cancel(prev);
  const t = scheduler.every(300);
  session.state.set("heartbeat_timer_id", t.id);

  while (true) {
    const msg = session.inbox();
    if (msg.type === "timer" && msg.payload?.timer_id === t.id) {
      log.info("heartbeat tick");
    } else if (msg.type === "user") {
      session.send("ok");
    }
  }
}
```

### 7.7 Daemon agents

A `persistent: true` agent receives a synthetic `boot` message at startup, then serves user messages and its own timer ticks. A daemon is one session; in a fleet exactly one instance owns it:

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "boot") {
      log.info("daemon booted");
      continue;
    }
    if (msg.type === "user") {
      session.send("daemon active: " + (msg.text || ""));
    }
  }
}
```

### 7.8 Multi-agent delegation

Spawn a child from a `profiles.agent` template and wait for a request/reply:

```ts
const child = agent.spawn("researcher");
const answer = agent.request(child.address, { question: msg.text }, 120);
```

On the worker side, answer a request with the core-stamped id:

```ts
if (msg.type === "agent") {
  const rid = msg.provenance && msg.provenance.request_id;
  if (rid) agent.reply(rid, { answer: "..." });
} else if (msg.type === "user") {
  session.send("...");
}
```

A static peer can be addressed as `agent:<name>` (subject to `can_contact`).
The tenant follows the hop; the child writes the same user's scopes unless it
opted out with `inherit_user: false`.

### 7.9 Files and snapshots

Write files, inspect the tree, commit a snapshot, or run a command on the working tree with `shell.run`:

```ts
files.put("notes", "inbox/1.md", msg.text || "");
const tree = files.list("notes", "inbox/");
const snap = files.commit("notes", { ref: "main", message: "note " + msg.id });
const res = shell.run("wc -l inbox/1.md", { project: "notes" });
session.send(`saved ${tree.entries.length} files (${snap.commit.id}): ${res.stdout.trim()}`);
```

`files.checkout("notes", "main")` returns the snapshot manifest and leaves the working tree unchanged. To restore one file, pass its snapshot handle to [`files.put`](ops-reference.md#filesput).

### 7.10 HTTP with a stored credential

```ts
const r = http.request({
  url: "https://api.example.com/v1/items",
  headers: { Accept: "application/json" },
  auth: { service: "example_api" },   // resolved by Go; never in JS
  query: { limit: "10" },
  timeout: 20,
});
if (r.status === 200) {
  const data = json.decode(r.body);
  session.send("found " + String((data.items || []).length) + " items");
} else {
  session.send("upstream said " + String(r.status));
}
```

For a large body, add `save_to: "response.json"` and read it with
`files.scratch.read`. Destinations are address-guarded unless allowed by the
deployment's `net` ACLs (`net:` / `profiles.net`).

### 7.11 Mail

```ts
const inbox = mail.imap_fetch({
  host: "imap.example.com", user: "bot@example.com",
  mailbox: "INBOX", unseen: true, limit: 5,
  auth: { service: "mail_password" },
});
```

### 7.12 Maintenance loops

A `system`/`scheduler`-provenance turn may enumerate scopes and profiles:

```ts
for (const scope of store.scopes("dialogue")) {
  // scope is "user:<uuid>"; read and write with scope-explicit keys
}
```

Engine-fired work (nightly compaction, a distiller) is the intended use.
Channel turns are denied, so one user can never enumerate another's scopes.

---

## 8. Resilience

### Catch failures per turn

```ts
try {
  handler(msg);
} catch (err) {
  log.error("turn failed: " + String(err));
  session.send("Sorry — that turn failed.");
}
```

An uncaught error crashes the loop and it restarts with exponential backoff (`1s` to `60s`, pausing for a 60s cooldown or until hot reload after 5 crashes in 60s); a user-facing
error is almost always better than a crash loop.

### Retry with backoff

```ts
function withRetry(fn: () => unknown, attempts: number): [boolean, unknown] {
  for (let i = 1; i <= attempts; i++) {
    try {
      return [true, fn()];
    } catch (_) {
      if (i < attempts) time.sleep(0.5 * i);
    }
  }
  return [false, "retries exhausted"];
}
```

`time.sleep` yields to Go; it does not block an OS thread.

### Idempotency

A session can restart mid-turn (crash, hot reload, instance failover). If a
turn performs an external side effect, record a marker in `session.state`
before or after it and check it on the way in. There is no exactly-once
guarantee across a restart.

### Bound every external call

Set `timeout` on `http.request`; use the `agent.request` timeout; cap tool
rounds; cap history with `token_budget`. A loop that can wait forever will
eventually hold a session forever.

---

## 9. Prompt assembly and token budgets

A reliable prompt shape:

```ts
const info = agent.info();
let messages = [
  { role: "system", content: info.instructions || "" },
];
// recalled history (oldest -> newest)
// current user turn
messages = token_budget(messages, info.history_budget || 6000);
const reply = llm.chat(messages, { model: info.model });
```

- `info.instructions` already includes any per-user instruction layer.
- `token_budget` estimates tokens as `ceil(chars / 4)`, keeps the system message
  and the newest message, and drops the oldest history until it fits. The
  estimate covers a message's text, replayed thinking blocks and the arguments
  of the tool calls it made.
- **A tool exchange is never split.** An assistant turn with `tool_calls` and
  the `role: "tool"` messages after it are kept or dropped together. Between
  the rounds of a tool loop the newest message is a tool result, so the whole
  current exchange is kept even when it alone is over the budget.
- **A large tool result costs what it weighs.** It is counted like any other
  message, so one huge body can evict real history, and nothing in the engine
  truncates a tool result: bound tool output (`tools.http` `max_bytes` / script summaries) and summarize large results in the loop.
- `token_budget` trims; it does not repair. A history that already holds a
  tool result with no matching call is passed through as it is.
- Budgets are enforced before the call: a declared `budget.tokens_per_day` is a
  hard per-agent pool; per-user quotas are charged from the ledger.
- Thinking tokens are reported in `usage.reasoning`; they count toward the
  budget.

---

## 10. Testing and debugging

### In Studio

1. Start the runtime and connect Studio (`runtime.studio.enabled`, default on).
2. In **Projects**, edit the loop in the **Editor** tab or use the **Compose** dock (guided `sandclave:loops/v1` composition with diff preview, undoable edits, expand to `loops.turn`, **Standard tools**, and **Recipes**), configure agent settings and instructions in **Agents**, and inspect the live control-flow graph in **Topology**; press **Test draft** for a zero-write mocked run (`Unasserted` when a scenario has 0 assertions) or **Validate** to check the prelude directive, strip TypeScript annotations, compile the chunk, and validate the agent definition.
3. **Apply** and open **Playground** (**Chat** + **Flow**, **Trace**, **Replay & Eval**, and **Compare** tabs). Each turn streams a trace: `turn.start`, `op.start`/`op.end` (model, tool, duration, tokens), safety decisions, replies, and loop errors; **Flow** renders compact `loops.chat` and `loops.turn` nodes alongside custom control flow.
4. Set `runtime.studio.trace_payloads: true` to capture prompt and reply text
   in the trace (off by default).

### From a terminal

```bash
./sandclave run -config sandclave.yaml -log-level debug
```

`debug` logs every op dispatch, LLM request, memory operation and tool call.
`log.info` from a loop appears in the same stream. Sandclave Studio's Logs
view (`/admin/api/logs` SSE) is the same feed.

### Hot reload

Save the loop file; the running session restarts from a fresh state at its next
park point. If the new file does not compile or declares the wrong prelude
version, the running version stays in place. `session.state`, memory, stores and
files survive the restart; JS local variables do not.

### Starter deployments

Every starter under `examples/` uses the current prelude version and passes `sandclave validate`. Use them as starting points, then point an agent's `loop:` at your copy.

---

## 11. Gotchas

- **No directive, no run.** `// af-prelude-version: N` in the leading comment
  block is mandatory. A mismatch is a hard refusal, not a warning.
- **Returning from `loop()` restarts it.** Call `session.exit()` to end a
  session.
- **An uncaught error is a crash loop.** Wrap turns in `try { ... } catch (err) { ... }`.
- **`session.send` needs an active inbound message.** On `timer`, `cron` and
  `boot` turns it fails; use `push`/`push_user` or keep state.
- **Timers duplicate across hot reloads.** Cancel the remembered id before
  registering again; timers persist in SQL (`scheduled_timers`) when `runtime.persistence` is set or `topology: regional`, and are in-memory only otherwise.
- **`llm.stream` yields text deltas only.** Iterate with
  `for (const delta of llm.stream(...))`; breaking early triggers `return()` to
  close the stream automatically (or call `iter.close()` manually).
- **The tool loop needs the second round.** Append the assistant tool-call turn
  and each tool result; then ask again. `token_budget` counts tool results
  alongside text and thinking blocks, but never truncates them — bound or
  summarize large tool outputs in the loop.
- **`agent.spawn(profile, spec)` ignores `spec`.** Configure the spawn template.
- **`agent.request` timeout is seconds**, and `agent.reply` needs
  `msg.provenance.request_id`, not a payload field.
- **Identity comes from provenance.** `payload.user_uuid` is ignored; a loop
  cannot widen a tenant.
- **`memory.recall` returns a list**, while `store.query` returns `{ records }`.
- **Scopes are enforced engine-side.** `store.scopes` and `user.get/list` are
  maintenance-only; a channel turn is denied.
- **`os` is not a full Node `os` library.** Only `os.env`, `os.time`, and
  `os.date` exist, all UTC. There is no `require`, `fs`, `process`, `fetch`,
  `setTimeout`, or socket library.
- **Values crossing the bridge are JSON-encoded.** Empty arrays `[]` and empty
  objects `{}` preserve distinct JSON types, while functions, symbols, and
  cyclic objects cannot cross the bridge.
- **Capabilities are enforced, not advisory.** A withheld op throws a refusal
  naming the capability; declare `files`, `net.search`, `net.browser`, `net.mail`, `shell.exec`, `net.ssh`,
  `session.state`, `scheduler`, `channel.push`, `agent.request`, and `agent.spawn` explicitly.
- **Hooks.** The engine dispatches only `safety.script_filters`,
  `safety.ingress`, `safety.egress`, and `gateway.route` directly; everything
  else inside a session VM is a global convention called by the prelude or your
  loop (`memory_routing_table`, `memory_recall_handler`, `token_budget`, ...).
- **`scheduler.cron` is a subset.** Use `every`/`after` or engine triggers for
  day/month/weekday schedules.
- **`http.request` refuses private destinations** in the dialer (redirect hops
  included) unless allowed by `net` ACL rules (`net:` / `profiles.net`).

---

## 12. Quick reference table

| Op | Capability | Blocking | Notes |
|---|---|---|---|
| `session.inbox` | — | parks | the mail loop |
| `session.send` | — | yes | reply to the active message; safety + journal |
| `session.reply` / `send_delta` | — | yes | structured reply / streaming delta |
| `session.push` / `push_user` | `channel.push` | yes | proactive egress |
| `session.exit` | — | no | ends the session |
| `session.skip` | — | inline | skips reply and logs reason |
| `session.state.*` | `session.state` | yes | durable per-session KV |
| `log.*` | — | inline | log levels |
| `time.sleep` | — | yields | idle, not blocking |
| `agent.info` / `config` | — | inline | identity and profile |
| `agent.send` | `agent.send` | yes | `can_contact` |
| `agent.reply` / `agent.list` | — | yes | request ownership / contact-scoped |
| `agent.request` | `agent.request` | yes | seconds |
| `agent.spawn` | `agent.spawn` | yes | spawn template |
| `scheduler.*` | `scheduler` | yes | session timers |
| `llm.chat` / `stream` / `forward` / `decide` / `embed` / `rerank` | `llm.chat` | yes | metered/budgeted |
| `openai.request` | `llm.chat` | inline | raw OpenAI channel payload |
| `memory.*` / `store.*` | `memory` | yes | scoped |
| `tools.list` / `run` | `tools` | inline/yes | confirm interception |
| `shell.*` | `shell.exec` | yes | one-off sandbox jobs & `shell.packages` |
| `ssh.*` | `net.ssh` | yes | persistent remote SSH connections |
| `http.*` | `net.http` | yes | `net` ACL + private-address guard |
| `os.env` | `os.env` | inline | disabled in hosted/cell mode |
| `search.*` | `net.search` | inline/yes | web search engines & queries |
| `browser.*` | `net.browser` | yes | Playwright browser automation |
| `mail.*` | `net.mail` | yes | `net` ACL + credential `allowed_hosts` |
| `files.*` | `files` | yes | user-scoped |
| `user.*` | `users` | yes | maintenance-only get/list |
| `runtime.triggers` | — | inline | deployment data |
| `credential.get` | allow-list | yes | logged; never echo |
| `json.*` | — | inline | bridge encoding |

---

## 13. Support chunks, shadows and route handlers

### Support chunks

Four builtins are evaluated into every session state **before** the loop:
`token_budget`, `routing_table`, `recency`, `semantic`. They define globals your
loop may call:

| Chunk | Global | Used by |
|---|---|---|
| `plugin:token_budget` | `token_budget(messages, budget)` | your loop |
| `plugin:routing_table` | `memory_routing_table(record)` | `memory.write` |
| `plugin:recency` | `memory_recall_handler(query, opts)` | `memory.recall` |
| `plugin:semantic` | `memory_semantic_recall_handler(query, opts)` | `memory.recall` |

To replace one, put a same-named file in `plugins.dir` (e.g.
`plugins/recency.ts`). It shadows the builtin for the whole deployment; the
shadow is watched, and it is loaded on every session start, so an edit takes
effect without a process restart. A shadow is still version-gated.

### Route handlers

`gateway.route` (default `plugin:per_chat`) is a different surface: a sharded pool of QuickJS-NG router worker VMs (`gateway.router_workers`, default 4) outside any session. Its `loop()` receives
`{ message: Message, agent: "..." }` items and decides where a message goes:

```ts
function loop() {
  while (true) {
    const item = session.inbox();
    const msg = item.message;
    af.op({
      type: "deliver",
      agent: item.agent,
      key: (msg.channel || "?") + ":" + (msg.from || "?"),
      message: msg,
    });
  }
}
```

`deliver` takes `{ type: "deliver", agent, key, message, identity_group?, kind? }`. With no
`kind`, the message goes to the conversation session for `key`, created on the
first message and kept. `kind: "ephemeral"` gives the message a session of its
own that serves exactly one turn and is gone: it takes no lease, writes no inbox
row and its id is never retired, so it is the right choice for stateless
traffic. Give it a key that is unique per request; the built-in handler does
this for the [OpenAI-compatible channel](openai-api.md):

```ts
if (msg.payload && msg.payload.api === "openai.chat") {
  const conv = msg.payload.conversation_id;
  if (conv !== null && conv !== undefined && conv !== "") {
    af.op({
      type: "deliver", agent: item.agent, message: msg,
      key: "conv:" + msg.channel + ":" + String(conv),
    });
  } else {
    af.op({
      type: "deliver", agent: item.agent, message: msg, kind: "ephemeral",
      key: "req:" + String(msg.payload.request_id),
    });
  }
}
```

An unknown `kind` is refused and the message is not delivered, and an ephemeral
delivery cannot carry `identity_group`. Keying such a request by `msg.from`, as
the example above does for chat channels, would be a mistake on a channel with a
shared key: every caller has the same sender, so they would all share one
session. A handler that takes a message and does not deliver it before asking
for the next one has dropped it; a channel that is waiting on the request (the
OpenAI-compatible channel) answers 503 at once.

A route handler may call only `inbox`, `deliver`, `router.state.*`,
`runtime.triggers`, `json`, `af`, and `log`; everything else is refused by name. It cannot
send a channel reply or call a model — it routes, the session loop does the
work. `router.state` is durable, deployment-wide state (30-day default TTL per
key) for things like a chat's routing mode. The default `per_chat` handler also
implements the `/group <uuid>` / `/personal` toggle, with the engine validating
the proposed membership; replace the handler wholesale if your product wants a
different policy, but the engine-side validation is not optional.

---

## 14. Composing loops with `sandclave:loops/v1`

For standard stateless text and tool-calling agents, import `loops` from `"sandclave:loops/v1"` (see [ts/standard_loops.d.ts](ts/standard_loops.d.ts)).

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

tool.use("files.read");

function loop() {
  loops.chat({ tools: ["files_read"], maxToolRounds: 3 });
}
```

- **Options (`LoopOptions`)**: `tools?: readonly string[]` (each entry requires an exact `1` match in `tools.list()`), `maxToolRounds?: number` (default `3`, bounds `1..8`), and `maxToolCalls?: number` (default `8`, bounds `1..32`). Serialized tool results are bounded to `16 KiB` UTF-8 per result and `64 KiB` cumulative per turn.
- **Return value (`TurnResult`)**: `loops.turn(input, opts?)` returns `{ ok: true, text, rounds, calls }` or `{ ok: false, reason, rounds, calls }` where `reason` is one of `"tool_unavailable"`, `"invalid_call"`, `"tool_failed"`, `"limit_reached"`, `"model_failed"`, or `"empty_response"`.
- **In Studio**: open the **Compose** dock in **Projects** or **Builder** to switch between `loops.chat(...)` and custom TypeScript, toggle offered tools, adjust round/call limits, preview code and capability/skill changes in **Review changes** (**Undo compose edit** reverts the last edit), inspect **View loops.turn implementation**, or **Expand chat into editable TypeScript** into a `session.inbox()` loop like the one below; verify changes without saving via **Test draft**.

When you need custom routing, slash commands, or multi-turn branching, expand `loops.chat` into a normal `session.inbox()` loop and call `loops.turn(msg.text, opts)` per turn:

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

tool.use("files.read");

function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || typeof msg.text !== "string" || !msg.text.trim()) {
      session.skip("expected_user_text");
      continue;
    }
    if (msg.text === "/help") {
      session.send("Tell me which workspace and file to read.");
      continue;
    }
    const result = loops.turn(msg.text, { tools: ["files_read"], maxToolRounds: 3 });
    session.send(result.ok ? result.text : "I couldn't complete that request.");
  }
}
```

---

## Further reading

- [Full config reference](configuration.md) —
  agents, memory, capabilities, triggers, MCP, channels.
- [Script plugin development](loops-reference.md) — the
  embedded docs' API tables and multimodal matrix.
- [`examples/`](https://github.com/sandclave/studio/tree/main/examples) — complete starter bot deployments.
- [`sandclave.example.yaml`](https://github.com/sandclave/sandclave/blob/main/sandclave.example.yaml) — the annotated example configuration in the runtime repo (the tracked starter deployments live under `examples/`).
