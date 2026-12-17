# Loop API

> **Already in Studio?** [Try built-in loops](built-in-loops.md) to test a text assistant and add a command without code or a model key.

The runtime strips TypeScript annotations and runs JavaScript in QuickJS-NG on wazero. Use [Write a loop](loops.md) for the execution model, [Operations](ops-reference.md) for individual calls and [Types](types-reference.md) for request and result fields.

## Script Plugin Development

There are three kinds of plugin:

- **Loop plugin** — defines a global or exported `loop()` function that owns the session VM for its lifetime. The canonical pattern is `while (true) { const msg = session.inbox(); ... }`.
- **Support chunk** — loaded into every session state *before* the loop plugin. Support chunks define globals and helper functions the loop reads. Builtins like `plugin:token_budget`, `plugin:routing_table`, `plugin:recency` and `plugin:semantic` are support chunks.
- **Shadow** — a user plugin placed in `plugins/` with the same name as a builtin. It replaces the builtin instance-wide at load time.

### The async bridge

The core native primitive exposed to JS is `__af_op(json_request)`. When a script calls an op, the VM worker goroutine parks on a Go channel; Go executes the request (inline on the actor goroutine or on a worker pool); then the VM resumes with `[json_response, ok]`. The prelude wraps this raw primitive into the frozen global namespaces documented below. Because parked session goroutines wait on Go channels, a busy instance stays lightweight — no OS thread is stalled inside JS waiting for a model, database, or HTTP response.

```ts
// What the prelude does for you (conceptually):
function op(req: Record<string, unknown>) {
  const [resp, ok] = __af_op(json.encode(req));
  if (!ok) throw new Error(String(resp));
  return json.decode(resp);
}
```

Blocking ops include `session.send`, `session.reply`, `session.send_delta`, `session.push`, `session.push_user`, `session.state.*`, `llm.chat`, `llm.decide`, `llm.forward`, `llm.embed`, `llm.rerank`, `llm.stream` (open/next), `tools.run` (for native Go tools), all `store.*`, all `shell.*`, all `ssh.*`, `http.request`, `search.web`, all `browser.*`, all `files.*`, all `mail.*`, `user.*`, `credential.get`, `scheduler.*`, and `agent.{send,request,reply,list,spawn}`. Inline ops like `session.inbox`, `session.skip`, `session.exit`, `log.*`, `time.sleep`, `tools.list`, `os.env`, `search.engines`, `openai.request`, `runtime.triggers`, `agent.info`, and `agent.config` run fast on the actor goroutine. `json.*` and `os.{time,date}` run purely in JS.

### Message lifecycle

`session.inbox()` parks the session VM until the mailbox receives a message. A message is an object with at least:

```ts
{
  id: "msg-...",
  type: "user",           // "user" | "system" | "timer" | "cron" | "agent" | "shell.result" | "confirm.decision" | "boot"
  from: "webhook:alice",  // core-stamped sender
  to?: "agent:planner",
  text: "hello",
  channel: "webhook",
  reply_to: "...",
  origin_owner?: "...",
  payload?: { ... },      // timer_id, SandboxJob, chatapi metadata, or channel fields
  attachments?: [ ... ],  // MediaPart[]
  ts: 1234567890,
  // Core-assigned, never loop-controlled. user_uuid is the tenant this turn
  // belongs to; it is absent when nothing stamped the message, and "" when the
  // message belongs to no tenant (an unlinked handle). Read identity from here,
  // never from payload -- a hop's payload is rebuilt from the caller's script.
  provenance: { kind: "agent", principal: "agent:planner", user_uuid: "u_xxxx", parent?: "...", membership_uuid?: "...", request_id?: "..." },
}
```

`session.send(text)` replies through the active channel (the channel and reply target of the current message). `session.skip(reason?)` skips replying cleanly without ending the session and logs the reason in Event Center (useful in group chats using Telegram payload fields such as `chat_type`, `chat_title`, `mentioned`, `is_reply_to_bot`, `reply_to_text`, and `message_thread_id`). `session.push(channel, reply_to, text)` sends proactively and requires the `channel.push` capability. `session.push_user(uuid, text)` pushes to a user by identity UUID. `session.exit()` terminates the session cleanly.

### Writing a loop plugin

A minimal echo loop looks like this (every chunk starts with the prelude version directive):

```ts
// af-prelude-version: 2
log.info("echo agent online");

function loop() {
  while (true) {
    const msg = session.inbox();
    log.info("message from " + (msg.from || "?"));
    time.sleep(0.3);
    session.send("echo: " + (msg.text || ""));
  }
}
```

A ReAct-style loop calls an LLM and optionally tools: fetch history with `memory.recall`, pass tool definitions from `tools.list` to `llm.chat`, invoke any returned tool calls with `tools.run`, and reply with `session.send`. Write it as a plain `.ts` or `.js` loop file and point `loop:` at it.

## Built-in Script API reference

All namespaces below are injected and frozen read-only when loaded; capability-gated ops fail clearly at call time when the agent omits the required capability. See [Ops reference & examples](ops-reference.md) for per-op guides, [Types reference & examples](types-reference.md) for every interface and type alias, and [ts/af.d.ts](ts/af.d.ts) (available in the docs and editor) for full TypeScript declarations.

### `session` — core

```ts
session.inbox() -> Message            // parks until the next mailbox message
session.send(text)                    // reply to the active inbound message
session.send(text, { attachments: parts }) // send with media (see below)
session.reply(t)                      // finish the turn with a structured answer:
                                      // { text, tool_calls, finish_reason, usage, reasoning }
session.send_delta(text)              // one fragment of a streamed answer
session.push(channel, reply_to, text) // proactive egress; cap: channel.push
session.push(channel, reply_to, text, { attachments: parts })
session.push_user(uuid, text)         // proactive egress to a user UUID; cap: channel.push
session.skip(reason?)                 // skip replying cleanly and record reason
session.exit()                        // terminate this session (never returns)

session.state.set(key, value)         // cap: session.state (declare it)
session.state.get(key)                // null when the key was never set
session.state.delete(key)
session.state.list()                  // { [key]: value } for this session
```

Messages carry an `attachments` array of media part descriptors (`{ type, mime, handle, name }`) when the channel ingested media. Forward them unchanged into `llm.chat` or `session.send`; the runtime resolves blob handles (`"media:<sha256>"`) to bytes at the provider / channel boundary — raw media never enters the JS VM.

`session.reply(t)` is the structured form of a reply: `tool_calls` (`{ id, name, args, arguments }`), `finish_reason` (`stop`, `tool_calls`, `length`, `content_filter`), `usage` and `reasoning` are carried to channels that can express them, and its text goes through the same safety and journal path as `session.send`. A result from `llm.forward` or `llm.chat` can be passed as it is: its `thinking` is read as the reply's reasoning, which only a channel configured to expose it sends. A tool call's `arguments` (the model's own raw JSON text) is sent in preference to its `args` object so exact provider formatting is preserved; set `arguments` to `null` or `undefined` on a call whose `args` you changed. At most one reply per turn; on a channel that cannot express tool calls, a reply carrying them fails rather than silently dropping them. A reply whose text egress safety refused is delivered with `finish_reason = "content_filter"`, no tool calls, no reasoning, and empty `text` (if the profile configures a fallback text, that fallback is sent separately).

`session.send_delta(text)` is for streaming answers. The engine relays fragments live only when the safety profile cannot drop egress; otherwise it holds them and releases the checked whole at end of turn. A loop that streams and also calls `session.reply` should let the reply carry the full text: the reply adds only what the fragments did not already carry, whether or not the client asked for a stream.

`session.state` is a small durable key/value store for this session alone: a cursor, a step count, the last thing said. It survives a restart, and in a fleet it follows the session to whichever instance owns it next, because the rows live in the shared store. Keys may contain letters, digits and `. _ - :` up to 128 characters; a value is any JSON-encodable JS value up to 64 KiB, and a session may hold 256 keys. It is opt-in — declare `session.state` in the agent's `capabilities`, because it is a persistence surface rather than something to hand out by default.

### `llm` — cap: `llm.chat`

```ts
llm.chat(messages, opts?) -> { text, thinking, thinking_blocks?, finish_reason, usage, tool_calls?, media? }
llm.stream(messages, opts?) -> IterableIterator<string> & { close(): void }
llm.forward(opts?) -> { text, tool_calls?, finish_reason, usage, thinking, thinking_blocks?, media? }
llm.decide(input, questions, opts?) -> { model, answers, usage }
llm.embed(inputs, opts?) -> { vectors, usage }     // string, MediaPart, or mixed array ({ model?, task?, dimensions?, merged? })
llm.rerank(query, documents, opts?) -> { results } // opts: { model?, top_n? }; results: [{ index, score }], 0-based

// opts: { model?: "default", temperature?: 0.7, max_tokens?: 4096,
//         thinking?: "low"|"medium"|"high"|"xhigh"|"max"|"off",
//         tools?: [...], tool_choice?: "auto" | "none" | "required" | "function:<name>" | { name } | { type?: "function", function: { name } },
//         parallel_tool_calls?: true, top_p?: 0.9, stop?: [...] | string, seed?: 1,
//         response_format?: { type: "text" | "json_object" } | { type: "json_schema", json_schema: {...} } }

// forward opts: { model?, messages?, prepend?, append?, tools?, max_tokens_cap?,
//                 params?: { temperature?, max_tokens?, top_p?, stop?, seed?, response_format?, parallel_tool_calls?, tool_choice?, thinking? } }
// openai.request() -> { model, stream, messages, params, tools?, tool_choice?, user?, metadata? }
```

`llm.forward` is the OpenAI channel's pass-through. With no arguments it forwards the client's own request — messages, tools, tool_choice and sampling parameters — to the model the turn runs on (the agent's, or the user's profile model), on the same metered stream path as `llm.stream`: budget and quota apply, and the usage ledger gets one row of kind `forward`. `opts.messages` replaces the client's list, `prepend`/`append` add turns around it, `tools` adds definitions, `params` overrides sampling and `max_tokens_cap` clamps the client's value. An option the provider cannot express is dropped rather than refused, except `response_format` and a named `tool_choice`, which fail the call. The result's `finish_reason` is the model's own (`length` when the output limit cut the answer short), and each tool call carries `arguments`, the model's argument text, next to the decoded `args`. It relays text deltas live only when the client asked for a stream and the agent's safety profile has no filters; otherwise the whole text is returned for `session.reply`. It does not finish the HTTP response. A failure of the model call throws an error that begins `upstream_error:`. Outside an OpenAI-channel turn with no `opts.messages` it returns an error. `openai.request()` returns the full request as an object, refused above 4 MiB of JSON — forward that request instead of materialising it. Both need the `llm.chat` capability. The reply of `llm.chat` and the last frame of `llm.stream` carry `finish_reason` too.

Messages are arrays of `{ role: "system"|"user"|"assistant"|"tool"|"developer", content?, parts?, tool_calls?, tool_call_id?, tool_result?, thinking_blocks? }`. **Multimodal turns** use `{ role, parts: [...] }`; each part is an object:

```ts
{ type: "text", text: "..." }
{ type: "image"|"audio"|"video"|"file", mime: "image/png", handle: "media:...",
  name: "photo.jpg" }   // handle from msg.attachments (data base64 / url also valid)
```

Provider support matrix (unsupported part types error honestly; sources are base64 `data`, `url`, or a provider file reference):

| Provider | image | audio | video | PDF / files |
| --- | --- | --- | --- | --- |
| anthropic | ✅ base64/url | ❌ | ✅ base64/url (MiniMax video block) | ✅ document (base64) |
| openai (chat) | ✅ image\_url | ✅ input\_audio (wav/mp3) | ✅ video\_url — MiniMax/Kimi/GLM convention | ✅ file\_url (url) — GLM |
| openai-responses | ✅ input\_image | ✅ input\_audio (wav/mp3) | ✅ input\_video (url/file ref) | ✅ input\_file (data or file\_id) |
| gemini (interactions) | ✅ files api | ✅ files api | ✅ files api | ✅ files api |

Video sources follow the ecosystem conventions — MiniMax `mm_file://<file_id>`, Kimi `ms://<file_id>` — and are passed through verbatim as URL/file references. The shapes the SDKs' typed request unions do not model (`video_url`, GLM's `file_url`, the Anthropic video block, the Responses `input_video` and `input_audio` items) are built with `param.Override` — the SDKs' own raw-JSON escape hatch, which marshals verbatim when no typed variant is set. Blob-store `handle`s are resolved to base64 automatically.

For gemini, every media part is uploaded to the **Gemini Files API** (resumable upload) and referenced by URI — never inline base64. `data` (base64), `url`, and blob-store `handle` sources all work (urls are downloaded first); repeat uploads of identical bytes are deduped by content hash for the file's 48-hour lifetime, after which Google deletes it automatically. Anthropic/openai also accept `url` sources directly. `llm.stream` returns a standard ES6 iterable (`[Symbol.iterator]`, `next()`, `close()`, `return()`). Iterate it with `for (const delta of llm.stream(messages, opts))`; breaking early triggers `return()`, which closes the underlying stream cleanly (or call `iter.next()` and `iter.close()` manually). It yields text delta strings only — use `llm.chat` for usage and tool calls.

**Multimodal embeddings** follow the Jina convention: `llm.embed` accepts a mixed array of strings and part objects, and batches carrying media serialize each item as a typed doc (`{"text"}`, `{"image"|"video"|"audio"|"pdf": url|base64}`) — the shape used by `jina-embeddings-v5-omni-small` (text, image, video, audio, and PDF in one vector space) and `jina-clip-v2`. Text-only batches stay plain strings, so any OpenAI-compatible `/embeddings` endpoint (OpenAI, Ollama, vLLM, TEI, OpenRouter) sees the exact historical request. Opts: `task` (`retrieval.query` | `retrieval.passage` | `text-matching` | `clustering` | `classification`), `dimensions` (Matryoshka truncation), `merged: true` (fold all inputs into one embedding — a Jina content group; PDFs are single-input only). The Anthropic and Gemini providers have no embeddings API here and fail explicitly. `llm.rerank` requires a `provider: rerank` model entry speaking `POST {base_url}/rerank` (TEI, vLLM, Jina, Cohere). `provider: sandclave` also supports `llm.embed` via `{base_url}/embeddings` (defaulting to `bge-m3`). `llm.embed` is token-metered when the agent declares a budget. The `gemini` provider (Interactions API) is non-streaming: `llm.stream` over it yields the full reply as a single delta.

**Thinking content (response side).** Whatever reasoning content a provider sends is surfaced passively on the reply — `reply.thinking` is the human-readable text (empty string when none), `reply.thinking_blocks` the raw provider blocks (Anthropic `{type: "thinking", thinking, signature}` / `redacted_thinking`, Responses reasoning items, Gemini `thought` parts; null/undefined on Chat Completions, where reasoning is a bare string), and `usage.reasoning` counts thinking tokens where the provider reports them separately. Reasoning content presence is a per-provider, per-model-alias runtime property, not a contract: a serving config can bill reasoning tokens while withholding reasoning content from the stream entirely, so `usage.reasoning` is the reliable audit signal and an empty `reply.thinking` is not by itself a malfunction. The engine never asks for reasoning beyond what the thinking level already requests and never stores it — persistence is the loop's choice. For Anthropic multi-round tool use with thinking enabled, pass the blocks back verbatim on the assistant turn: `thinking_blocks: reply.thinking_blocks` (the Messages API rejects the continuation otherwise; other providers ignore the field).

```ts
// multimodal embed (jina-embeddings-v5-omni-small via api.jina.ai/v1)
const r = llm.embed([
  "find me the cat photo",                                // text
  { type: "image", handle: msg.attachments[0].handle },   // blob-store media
], { model: "omni", task: "retrieval.query", dimensions: 512 });

// one vector for a whole multimodal record (memory.write does this for
// records carrying attachments when the profile names an omni embed_model):
const r2 = llm.embed(["trip to the beach", imgPart], { model: "omni", merged: true });
```

```ts
// llm.decide: closed-set classification and scoring (providers: openai-decisions,
// gemini-decisions, systemone, or standard openai/gemini).
const verdict = llm.decide(
  msg.text || "",
  {
    needs_tools: {
      type: "boolean",
      instructions: "Return true if answering requires running shell commands or reading files.",
    },
    intent: {
      type: "choice",
      instructions: "Pick the primary user intent.",
      choices: [
        { value: "question", description: "General explanation or Q&A" },
        { value: "task", description: "Action or code modification request" },
      ],
    },
    urgency: {
      type: "score",
      instructions: "Rate urgency from 0 (low) to 2 (urgent).",
      levels: ["low", "normal", "urgent"],
    },
  },
  { model: "decide" },
);
if (verdict.answers.needs_tools.value) {
  log.info("routing to tool loop; confidence=" + String(verdict.answers.intent.confidence));
}
```

### `agent` — caps: `agent.send`, `agent.request`, `agent.spawn`

```ts
agent.info() -> { name, session_id, address, model, agent_model?, instructions,
                  instructions_append?, history_budget,
                  memory: { stores?: { [name]: { backend, table, features: string[] | null, locality } },
                            write?, recall?, embed_model?, rerank_model?, oversample? },
                  shell: AgentShellInfo | null, ssh: Record<string, unknown> | null,
                  skills: string[] | null, capabilities: string[] | null }
agent.config() -> { name, model, instructions_path, instructions_prompt?,
                    prompts: { [name]: "", ... },
                    goal?: unknown,
                    extras: { ... } }
agent.send(address, payload?) -> boolean
agent.request(address, payload?, timeout?) -> Message
agent.reply(request_id, payload?) -> boolean
agent.list() -> [{ session_id, agent, parent_id? }]
agent.spawn(profile, spec?) -> { address, session_id, agent }
```

A store's `locality` is `deployment`, `region` or `instance`. Durable conversation data belongs on a deployment- or region-wide store; an instance-local store is a cache whose contents die with the process (in a regional cell, a durable store on one is refused at validation unless it sets `locality_ok: true`).

`agent.spawn` requires a `profiles.agent` template; the child’s capabilities are the intersection of the parent’s and the template’s. The second argument accepted by earlier builds is reserved and is not applied — configure the template instead.

`agent.config()` returns this agent's own profile as data: the config name, model, the instructions *path* (or `instructions_prompt` when the system prompt came from the `prompts` registry — `instructions_path` is then empty), the deployment's resolved `prompts` registry keyed by name, the profile's `extras.goal` hoisted to `goal`, and the remaining `extras` (a pm options block, a workflow name, …). Secret references inside render as opaque markers (`{env: "VAR"}` / `{cred: "service"}`) — a resolved secret never crosses the script bridge.

### `user` — cap: `users`

```ts
user.current() -> { registered: false } | { registered: true, id, display_name?, identities: [{ channel, username?, name? }] }
user.usage() -> { registered: false }
             | { registered: true, input, output, cached, reasoning, calls,
                 failed, billable, used?, limit?, remaining?, unlimited?, in_flight? }
user.has_credential(service) -> { service, present }
user.get(id) -> { id, display_name?, identities }    // maintenance provenance only
user.list() -> [ { id, display_name?, identities } ] | null // maintenance provenance only
```

Read-only facts about the person this turn belongs to. `users` is a default capability, so a loop can call these without declaring anything. A loop learns a name and a channel, never an email and never a credential value — `has_credential` answers whether a key exists, not what it is. `get`/`list` are restricted to engine-fired maintenance provenance (a `system` or `scheduler` turn), which is what makes a per-user maintenance loop possible without exposing one user's profile to another user's turn.

### `runtime` and `credential` — deployment config as data

```ts
runtime.triggers() -> { ok, triggers: [ { name, kind, run_on_boot,
                          target: { profile }, payload,
                          event: { channel, match }   // kind = "event"
                          | cron                      // kind = "cron"
                          | every } ] }               // kind = "every"

credential.get(name) -> { ok, name, value }           // allow-listed only
```

`runtime.triggers()` returns the merged `triggers/*.yaml` (or top-level `triggers:`) list snapshotted at boot — read your CRON\_TASKS/ROUTES from the engine instead of hardcoding tables into script source. It is answered the same way in **both** script surfaces: an agent loop and the gateway route handler (the router op switch serves the identical payload), so an event route can read the trigger list that drives it. Expressions pass through verbatim, and the shape is unchanged by engine scheduling: `every:`/`cron:` entries are also fired by the engine itself (see `triggers` in the config reference), so a loop only needs this call to *observe* the deployment's schedule. `credential.get(name)` fetches an engine-wide stored secret **only** when the agent's profile lists the name under `credentials: [...]` (empty or missing list = denied with an error saying so). Every access is logged (agent, name, granted/denied) and counted (`sandclave_credential_gets` / `sandclave_credential_gets_denied`); the value is never journaled and should never be echoed into a reply.

`router.state` is the route handler's own durable key/value store — where a handler keeps what it must not forget, such as which agent a chat was last routed to. It lives in the runtime store, so every instance reads the same value and nothing is lost to a restart or a failover: `router.state.get(key)` (null/undefined when the key was never set), `router.state.set(key, value, { ttl_seconds: n })`, `router.state.delete(key)`, and `router.state.list(prefix)`. A value is any JSON-encodable JS value up to 64 KiB; a key may contain letters, digits and `. _ - :` (128 characters). A key is kept for 30 days after its last write unless the handler asks for a different lifetime (`ttl_seconds: 0` keeps it until it is deleted), which is what bounds the store when a handler is keyed by something high-cardinality. The namespace is defined only in the router's state, so it is not reachable from an agent loop — and it is consistency, not serialization: two instances can interleave a read-modify-write on one key, while delivery itself is serialized by the session lease.

### `scheduler` — session timers

```ts
scheduler.every(interval) -> { id }      // seconds
scheduler.after(delay) -> { id }
scheduler.cron(expr) -> { id }           // cron subset (see below)
scheduler.cancel(timer_id)
```

Timers enqueue a `Message{ type: "timer" }` into the owning session's mailbox — carrying `msg.payload.timer_id` so one session can tell its timers apart. They never invoke scripts from a timer goroutine, so each session VM stays single-threaded. `scheduler.cron` supports a **subset** of 5-field cron: `*/N * * * *` (every N minutes) and fixed minute/hour forms like `30 9 * * *`; the day-of-month, month, and weekday fields must be `*`, and a `*/N` minute cannot be paired with a fixed hour (a step cannot be anchored to one, so it would be silently dropped). Anything else is refused rather than reinterpreted — use `every`/`after` (or self-rescheduling) for richer schedules.

Declare `scheduler` for session timers. It is outside the default capability set. The [scheduler group](standard-tools.md#scheduler) also requires `tools` for model access. Deployment triggers are configured separately.

### `memory` and `store` — cap: `memory`

```ts
memory.write(record, opts?) -> boolean                  // routed by plugin:routing_table
memory.recall(query?, opts?) -> [ { key, value, meta } ] // query: { store?, kind?, text?, q?, k?, limit?, prefix?, from?, to? }
memory.turns.save(turn, opts?) -> TurnRecord             // normalize & store canonical TurnRecord
memory.turns.recent(opts?) -> TurnRecord[]               // chronological recent turns (ts ASC)
memory.turns.messages(opts?) -> ChatMessage[]            // recent turns flattened for llm.chat()
memory.turns.search(query, opts?) -> TurnHit[]           // text/semantic turn search with thread filter
memory.turns.to_messages(items, opts?) -> ChatMessage[]  // pure helper: TurnRecord/TurnHit -> ChatMessage[]

store.put(table, key, value, opts?)                     // opts: { ttl: seconds, vector: [...] }
store.get(table, key) -> { value, found }               // value is null when found is false
store.query(table?, query?) -> { records }              // records is StoreRecord[] | null
store.delete(table, key)
store.scopes(table?) -> string[]                        // maintenance-only
```

Store queries accept `{ kind: "all" | "prefix" | "text" | "vector" | "time_range", ... }`; vector queries take `{ kind: "vector", vector: [...], k: n }`. Passing a `vector` to a store whose backend lacks the `vector` feature is an explicit error, never a silent drop. Prefer `memory.write`/`memory.recall` for agent memory; use `store.*` only when you need raw table access.

**Per-user scoping (private stores).** A channel-originated turn reads and writes only its own user scope, plus `service` rows (written by contexts with no tenant of their own: engine-fired work, unlinked handles, and agents that opted out with `inherit_user: false`) and `legacy` rows (written before this shipped — pre-upgrade history stays readable by every user of the agent and is never written again). Engine-fired contexts (`system`/`scheduler` provenance — nightly maintenance like the distiller) read every scope with scope-visible keys and write scope-explicitly; a maintenance session can enumerate a binding's user scopes via `store.scopes` (maintenance-only: channel and agent-hop sessions are denied). This is engine-enforced: no loop-code filtering. pool-bound stores (`pool: <name>`) are governed by tenancy grants instead, and a private store may opt back into one pool per agent with `scope: agent`.

### `tools` — cap: `tools`

```ts
tool.use(name, opts?)
tool.set(items) -> readonly string[]
tool.builtin(name, opts?) -> StandardToolDefinition
tool.def(spec | factory)
tools.list() -> [ToolSpec]
tools.run(name, args?, opts?) -> unknown
// opts: { idempotency_key?: "..." }

tool.def({
  name: "script:shout",
  description: "Shout the text back",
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

If a tool declares `needs_confirm: true`, the runtime mints a single-use approval record bound to the session, workspace, eligible approver, action revision, normalized arguments, and destination, pauses for verified confirmation (authorized channel reply or Studio approval card), and claims the approval atomically for one run. Script options cannot pass `confirmed: true`; `opts.idempotency_key` persists durable write intent across retries and fails closed on uncertain timeouts/cancellations. Your loop sees only the final result. (The prompt wait is bounded: ten minutes, after which the call is denied — a confirm-gated tool on a scheduler turn has no channel to answer on, and an unbounded wait parked the session for good.)

**The tool loop is the loop's.** The engine executes a tool when asked and returns the result; it does not drive the conversation. Calling `llm.chat` with `tools`, running what came back through `tools.run`, and sending the results as a `role: "tool"` turn before asking again is the chunk's job — including going round a *second* time, which is the easy one to forget: a model that asks for another tool after seeing the first result will not get it unless the chunk checks `reply.tool_calls` again. The same applies to what a loop persists: a tool call and its result are history the next turn should see, and a chunk that stores only the assistant's text recalls a conversation in which the model refers to a tool result that is no longer there.

**Custom handlers.** Declare `tool.def` before `loop()`. A visible custom definition takes precedence over a native tool of the same name. Its handler runs synchronously in the VM and may call permitted host operations. A thrown error returns `{ ok: false, tool, error }`. Returning `null` or `undefined` yields `{ ok: true, tool }`.

**Visibility.** Use the model-facing name in `skills`. A nonempty list selects only those names. Otherwise `tools.policy.default` applies. Check `tools.list()` before dispatch. [Standard tools](standard-tools.md) also check capabilities and forbidden names. Avoid collisions with native tools. The runtime hides a colliding standard definition.

**Policy.** A text override in `tools.policy.overrides` can replace the description or parameter descriptions at list time, including via a prompt key. The schema and required fields stay intact. Native confirmation rules do not wrap arbitrary JavaScript handlers. The standard `files_delete` handler requests approval. Setting `needs_confirm: true` for another standard tool hides it.

### `shell` — cap: `shell.exec`

```ts
shell.run(cmd, opts?)    -> { ok, exit_code, stdout, stderr, duration_ms, timed_out, truncated,
                              project, environment, changed?, deleted?, conflicts?, skipped? }
shell.start(cmd, opts?)  -> SandboxJob                        // full job; result arrives in inbox
shell.status(job_id)     -> SandboxJob
shell.cancel(job_id)     -> SandboxJob
shell.packages(opts?)    -> { ok, action, project, manifest_path, packages, profile_packages?,
                              environment_packages?, effective_packages, added?, removed?,
                              translated?, apt_hints?, verified }

// opts: { project: "site", environment: "python", packages: ["jq"],
//         workdir: "app", env: { KEY: "val" }, timeout: 120 } // timeout in seconds
// packages opts: { action?: "list" | "add" | "remove" | "set" | "clear" | "install" | "uninstall" | "replace",
//                  packages?: ["jq"], project?: "site", verify?: true, translate_apt?: false }
```

**A sandbox shell is not a thing that exists.** `shell.run` is one command in an ephemeral sandbox ([gVisor](https://gvisor.dev) `runsc`, [microsandbox](https://github.com/superradcompany/microsandbox) `msb`, or a remote `sandclave worker` via `runtime.sandbox.provider: remote`), started for that command and destroyed after it. The sandbox gets a declared **environment** (plus optional Nix/`nova-nix` declarative `packages` when configured) as its toolchain root, and one **project** from the files store mounted read-write at `/workspace`, where the command starts. Temporary state outside `/workspace` is discarded. Network access defaults to `none` (and when `network: public` is enabled, outbound traffic is governed by unified `net` ACLs and daily bandwidth caps). When the command ends, the engine compares the project directory with what it put there and writes the difference back to the project's working tree — the same tree `files.*` reads and writes (in remote execution, cancellation suppresses write-back). The loop decides when to `files.commit`.

So the rules for a loop are short:

- **What a command writes in the project is kept; nothing else is.** No background process, shell variable, installed package or file outside `/workspace` survives to the next call.
- **A non-zero `exit_code` and `timed_out` are results**, like an HTTP 500 from `http.request`. A job that could not run at all — no sandbox on this host, an unknown environment, a queue timeout, a sandbox killed for exceeding its memory limit — throws an error, so wrap the call in `try { ... } catch (err) { ... }`. What the command wrote before it was killed is still stored.
- **One job per project at a time** on an instance; a second call on the same project waits for the first (up to `runtime.sandbox.queue_timeout`).
- **Write-back never overwrites a newer file.** A path the job changed that someone else changed while it ran keeps the store's version and is listed in `conflicts`. Paths that could not be stored (larger than the per-file limit, over the job's write-back limits, a symbolic link) are listed in `skipped` with the reason, and removed from the directory so it never holds something the store does not.
- **Any instance can run the next command.** The project directory on an instance is only a cache of the files store.

Settings layer: the call's `opts` override the project's `.sandclave/shell.yaml`, which overrides the agent's shell profile. The environment must be one the deployment declares; the time limit is capped by `runtime.sandbox.max_timeout`. A project's manifest may set `environment`, `packages`, `env`, `workdir`, `timeout` and `ignore`, and nothing else:

```yaml
# .sandclave/shell.yaml, in the project's working tree
environment: node
packages: ["jq"]
env: { NODE_ENV: test }
workdir: app
timeout: 120s
ignore: ["node_modules/", "dist/"]
```

Paths matched by `ignore` (from the profile or the manifest) are neither stored nor cleaned up: they stay on the instance that made them as a best-effort cache — a dependency directory, a build cache — and are simply absent on another.

**Background jobs.** `shell.start` queues the same job and returns at once, with a longer time limit (`runtime.sandbox.background_max_timeout`). Its result arrives in the session's inbox as a message with `type: "shell.result"` and the job in `msg.payload` (`state` is `finished`, `failed` or `cancelled`; `stdout` and `stderr` are the last 16 KiB). The result turn runs as the user who started the job. `shell.status` reads a job while it runs — from any instance — and `shell.cancel` stops it on the instance that runs it. A job whose instance died is reported as `failed`; it is not run again. A session's background jobs are cancelled when the session ends.

For model access, register [standard tools](standard-tools.md) such as `tool.use("shell.exec")` or `tool.use("files.read")`. Both require `tools` plus the corresponding `shell.exec` or `files` capability. Use `tool.def` for custom behavior.

### `ssh` — cap: `net.ssh`

```ts
ssh.spawn(opts?)             -> { id, provider, state }       // state: 1 = running, 3 = destroyed
ssh.exec(id, cmd, opts?)     -> { stdout, stderr, exit_code, duration_ms } // no `ok` field
ssh.read(id, path)           -> { ok, path, content }
ssh.write(id, path, content) -> true
ssh.close(id)                -> true
```

**Remote SSH handles.** `ssh.spawn` opens a persistent connection to a real remote machine (`host`, `user`, `password` or `key_file`, `workdir`, `env`, `shell_opts`), inheriting defaults from any bound `agents.<name>.ssh` profile unless overridden in `opts` (overriding `host` requires `allow_host_override: true` on the bound SSH profile); `ssh.exec`, `ssh.read`, `ssh.write` and `ssh.close` act on it. The connection lives in the instance that dialled it and closes on `ssh.close` or when the session ends. An `ssh.spawn` call may also carry `project` + `ref` and a `volumes: ["x:/dir"]` entry to copy a files snapshot into `/dir` on the remote machine before the handle reports ready, or `scratch_mount` to copy the session's scratch files.

Use the [research preset](standard-tools.md#presetresearch) for web search and page reading. For SSH and HTTP, wrap `ssh.*` or `http.request` with `tool.def` or configure suitable HTTP or MCP tools. Network access remains subject to `net` policy.

### `search` — cap: `net.search`

```ts
search.engines() -> { engines, default }
search.web(query, opts?) -> { ok, query, engine, count, results, time_cost_ms }
// opts: { engine?, count?, time_range?: "OneDay"|"OneWeek"|"OneMonth"|"OneYear"|"YYYY-MM-DD..YYYY-MM-DD" }
// results[]: { title, url?, site?, summary?, snippet?, content?, published?, score?, engine? }
```

Built-in engine drivers: `doubao`, `ollama`, `google_search`, `x_search`, `stackoverflow`, `github`, `youtube`.

### `browser` — cap: `net.browser`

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

// Always close handles in `try { ... } finally { browser.close(id); }`.
// browser.screenshot auto-saves to session scratch when `files` is enabled;
// browser.content supports `mode: "text" | "html" | "markdown" | "links"` and `save_to` (except "links").
```

### `http` and `os` — caps: `net.http`, `os.env`

`http.*` requires `net.http`; `os.env` requires `os.env` (disabled in hosted/cell mode); `os.time` and `os.date` are ungated.

```ts
http.request(opts) -> { ok, status, headers, body, truncated?, saved?, save_error? }
http.get(url, opts?)
http.post(url, body?, opts?)

// opts: { method, url, headers, body, json, query, timeout, auth,
//         save_to: "name", idempotency_key: "..." }
// `body` is still returned to JS (up to 10 MiB) even when `save_to` is set.
// auth: { service: "..." } resolves a stored credential at request time.

os.env(name) -> string                    // "" if unset; errors in hosted/cell mode
os.time() -> number                       // Unix seconds (UTC)
os.date([format,] time?) -> OSDateFields | string // UTC; object unless a format is given
```

**Wall clock.** `os.time()` returns whole Unix seconds and takes no arguments. `os.date()` returns the date object — `{ year, month, day, hour, min, sec, wday, yday, isdst }` with `wday` 1 = Sunday … 7 = Saturday, `yday` 1–366, and `isdst` always `false` — and takes an optional Unix-seconds time (default: now). The object is JSON-encodable, so it can ride in a payload. Pass a strftime string to get text instead: `os.date("%Y-%m-%d %H:%M:%S", t)`. Supported directives are `%Y %y %m %d %e %H %I %M %S %p %A %a %B %b %j %w %u %Z %%`; an unknown one is left verbatim. **Everything is UTC** — the sandbox has no local timezone, so the fields are identical on every host, and a leading `!` (`os.date("!*t")`) is accepted as a no-op. Cron triggers, by contrast, are matched in `runtime.timezone_offset_hours`; converting between the two is your loop's business.

### `files` — cap: `files`

```ts
files.put(project, path, string | { data, mime? } | { handle, mime? }, { mime }?) -> { ok, entry }
files.meta(project, path) -> { ok, entry }         // entry: { path, handle, size, mime?, ts, revision, exec?, scope? }
files.read(project, path, opts?) -> { ok, entry, content, total_lines, start_line, end_line, truncated }
files.grep(project, pattern, opts?) -> { ok, matches, files_scanned, files_matched, truncated, skipped_binary, skipped_large }
files.patch(project, path, patch, opts?) -> { ok, entry, replacements, previous_revision }
files.list(project, prefix?) -> { ok, entries }
files.projects() -> string[]                       // the projects in this turn's scope
files.delete(project, path) -> { ok: boolean }
files.commit(project, { ref: "main", message }?) -> { ok, commit } // commit: { id, parent?, ts, message, tree, sizes?, exec? }
files.checkout(project, ref | commit_id) -> { ok, manifest }       // manifest: { commit, files: FileEntry[] }
files.scratch.put(name, string | { data, mime? } | { handle, mime? }, opts?) -> { ok, entry }
files.scratch.meta(name) -> { ok, entry }
files.scratch.read(name, opts?) -> { ok, entry, content, total_lines, start_line, end_line, truncated }
files.scratch.grep(pattern, opts?) -> { ok, matches, files_scanned, files_matched, truncated, skipped_binary, skipped_large }
files.scratch.patch(name, patch, opts?) -> { ok, entry, replacements, previous_revision }
files.scratch.list() -> { ok, entries }
```

A **user-scoped file store**: named project trees whose scope is resolved by the engine from the turn's identity (`user:<uuid>` for channel-originated turns and for delegated turns that inherited a tenant, `agent:<name>` otherwise) — a loop can never name another scope. Bytes live in the content-addressed blob store (`files:` config; local filesystem or S3-compatible — unchanged files dedupe across snapshots for free); snapshot metadata (working tree, commits, refs, scratch) lives in the runtime store's `files_meta` table, engine-owned and inspectable with plain SQL. Versioning is **engine-native snapshots, not a git server**: a commit records the full tree (path → handle) with a parent pointer and message, and moves a named ref; checkout resolves a ref or a commit id. `files.meta` / `files.scratch.meta` return only the handle + metadata, `files.read` / `files.scratch.read` return bounded UTF-8 text (default 256 KiB, max 1 MiB, or line ranges via `opts: { start_line, end_line, limit, max_bytes }`), and binary materialization is engine-side: shell spawn checkout, `scratch_mount`, or `save_to` from `http.request` / `browser.content` / `browser.screenshot`. Scratch is per-session (keyed by the calling session, not user), TTL'd by `files.scratch_ttl` (default 24h, lazy expiry on read + boot sweep). One `files` capability gates the whole family; it is not in the default set — declare it explicitly. With the store disabled at boot (e.g. unresolvable S3 credentials) every op fails honestly.

### `mail` — cap: `net.mail`

```ts
mail.imap_fetch(opts) -> { ok, mailbox, count, messages }
// opts: { host, port: 993, user, mailbox: "INBOX", unseen: false,
//         limit: 10, auth: { service: "..." } }
// messages: [{ seq, uid, flags, subject, from, to, date, body }]
// connects over implicit TLS; bodies capped at 256 KiB (truncated with a marker)

mail.smtp_send(opts) -> { ok, sent }
// opts: { host, port: 465, user, from, to: [...], subject, text_body (or body), auth }
// port 465 = implicit TLS; 587/25 = STARTTLS; sent is the integer recipient count
```

Like `http.request`, `auth: { service: "..." }` names a stored credential resolved by Go at call time — the password never crosses the script bridge. Host, port, and username come from the loop (typically via `os.env`), so no secret sits in script source. `net.mail` is not in the default capability set; the agent must declare it.

### Core utilities

```ts
log.debug(msg) / log.info(msg) / log.warn(msg) / log.error(msg)
json.encode(value) / json.decode(text)
time.sleep(seconds)        // yields to Go timer; never blocks an OS thread
```

## Writing support chunks

Support chunks are evaluated into the session state before the loop plugin. They can define globals that the loop or other support chunks read. For example, to replace the default recall strategy, shadow `plugin:recency` with a file in `plugins/recency.ts` that defines `memory_recall_handler(query, opts)`.

```ts
// af-prelude-version: 2
// plugins/recency.ts (shadow example)
function memory_recall_handler(query: Record<string, unknown>, opts?: Record<string, unknown>) {
  const info = agent.info();
  const storeName = (info.memory && info.memory.stores && info.memory.stores.dialogue) ? "dialogue" : "dialogue";
  const res = store.query(storeName, { kind: "all" });
  return res.records || [];
}
```

### Error handling

Always wrap external calls in `try { ... } catch (err) { ... }` so a sick provider or bad command does not crash-loop the session:

```ts
try {
  const reply = llm.chat(messages, { model: info.model });
} catch (err) {
  log.warn("llm.chat failed: " + String(err));
  session.send("⚠️ I couldn't reach my model right now.");
  return;
}
```

The bridge throws `Error` values unwrapped from Go responses so stack traces point to your code, not the prelude.

### Confirmation and permissions

Tools can declare `needs_confirm`. When confirmation is required, the runtime creates a single-use approval record bound to the session, workspace, eligible approver, action revision, normalized arguments, and destination, asks the user (or streams a redacted approval prompt to Studio), and atomically consumes that approval for one execution; scripts cannot pass `confirmed: true`. Use `opts.idempotency_key` on side-effecting calls to reconcile or replay uncertain outcomes cleanly. Your loop sees only the final result, so in most cases you do not need to handle confirmation manually.

### Restrictions and caveats

- `llm.stream` returns an ES6 iterable — use `for (const delta of llm.stream(...))` or call `iter.next()` / `iter.close()` manually.
- The standard library is QuickJS-NG's ES2023+ ECMAScript runtime (`Object`, `Array`, `Map`, `Set`, `JSON`, `RegExp`, `Math`, `Date`, `Proxy`, `Reflect`, `BigInt`, `Promise` without an event loop, and typed arrays). Node/browser APIs (`require`, `fs`, `process`, `fetch`, `setTimeout`, `setInterval`) are not available, and neither is a host `os` library: the prelude provides only `os.env`, `os.time`, and `os.date` (all UTC — there is no local timezone in the sandbox).
- Raw network access from scripts is only through `http.request`, `search.*`, `browser.*`, and the `mail.*` ops. There is no socket library. HTTP, browser, sandbox shell, SSH, and `mail.*` paths obey the unified `net` ACL policy (blocking private, loopback, link-local, and reserved destinations by default unless configured otherwise; `mail.*` also honors credential `allowed_hosts`).
- All values crossing the bridge are JSON-encoded. Objects and arrays must be serializable; functions and symbols cannot cross.
- Plugins are hot-reloadable: an edit to a loop file (including multi-file loop bundles like `./loops/my-agent` with relative or ES `import`s) or an instructions file restarts the session VM from scratch on the next turn; an edit to the file behind `gateway.route` rebuilds the router's state between messages (routing runs there, not in a session), and an edit to a shadowed support chunk restarts every live session, which is where the new chunk is loaded. None of them needs a process restart, and none of them is applied if the new version does not compile — the version already running stays in place.

## Practical examples

Drop any of these into a loop file and point an agent's `loop:` at it:

### Multi-round tool loop

```ts
// af-prelude-version: 2
tool.def({
  name: "sum_numbers",
  description: "Add two numbers.",
  params: {
    type: "object",
    properties: { a: { type: "number" }, b: { type: "number" } },
    required: ["a", "b"],
  },
  handler(args: Record<string, unknown>) {
    return { sum: Number(args.a || 0) + Number(args.b || 0) };
  },
});

function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      const info = agent.info();
      const toolsList = tools.list();
      const messages: ChatMessage[] = [{ role: "user", content: msg.text }];
      try {
        for (let round = 0; round < 6; round++) {
          const reply = llm.chat(messages, {
            model: info.model,
            tools: toolsList,
            tool_choice: "auto",
          });
          const calls = reply.tool_calls || [];
          if (calls.length === 0) {
            session.send(reply.text || "");
            break;
          }
          messages.push({
            role: "assistant",
            content: reply.text || "",
            tool_calls: calls,
            thinking_blocks: reply.thinking_blocks || undefined,
          });
          for (let i = 0; i < calls.length; i++) {
            const tc = calls[i];
            const args = tc.args || (tc.arguments ? json.decode<Record<string, unknown>>(tc.arguments) : {});
            const result = tools.run(tc.name, args);
            messages.push({
              role: "tool",
              tool_call_id: String(tc.id || "call_" + round + "_" + i),
              content: json.encode(result),
            });
          }
        }
      } catch (err) {
        session.send("error: " + String(err));
      }
    }
  }
}
```

### Shell & Nix packages loop

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      try {
        shell.packages({ project: "workspace", action: "add", packages: ["jq"], verify: true });
        const r = shell.run("echo hello from " + msg.text, { project: "workspace" });
        session.send("exit=" + r.exit_code + " stdout=" + r.stdout);
      } catch (err) {
        session.send("the shell is not available: " + String(err));
      }
    }
  }
}
```

### Browser & search loop

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      const hits = search.web(msg.text, { count: 3 });
      const topUrl = hits.results[0] && hits.results[0].url;
      if (!topUrl) {
        session.send("No search results found.");
        continue;
      }
      const page = browser.open({ url: topUrl, wait_until: "domcontentloaded" });
      try {
        const doc = browser.content(page.handle, { mode: "markdown", max_chars: 4000 });
        session.send(doc.markdown || "");
      } finally {
        browser.close(page.handle);
      }
    }
  }
}
```

### Files read, grep, and CAS patch

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      const found = files.grep("docs", "TODO", { max_matches: 5 });
      const first = found.matches[0];
      if (!first) {
        session.send("No TODOs found.");
        continue;
      }
      const file = files.read("docs", first.path, { start_line: 1, limit: 50 });
      const patched = files.patch("docs", first.path, {
        old_text: "TODO",
        new_text: "DONE",
        expected_revision: file.entry.revision,
      });
      session.send("Updated " + patched.entry.path + " (rev " + patched.entry.revision + ")");
    }
  }
}
```

### Multi-agent request

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      try {
        const answer = agent.request("agent:expert", { question: msg.text }, 30);
        session.send("expert says: " + ((answer.payload && answer.payload.answer) || "?"));
      } catch (err) {
        session.send("expert unavailable: " + String(err));
      }
    }
  }
}
```

## Standard loops (`sandclave:loops/v1`)

Import `{ loops }` using ES named import syntax (`import { loops } from "sandclave:loops/v1"`). See [ts/standard_loops.d.ts](ts/standard_loops.d.ts) for the exact TypeScript contract.

For complete entry files, see [Standard loops](standard-loops.md). For examples of chaining operations, handling failures and controlling delivery, see [Composable helpers](composable-helpers.md).

### Built-in behaviors and single-message helpers

Call only one inbox owner in `loop()`. Use a single-message helper inside a handler. All calls use the synchronous Prelude API. Callbacks must return synchronously.

| Inbox owner | Callable inside your code | Contract |
| --- | --- | --- |
| `chat(options?)` | `turn(input, options?)` | One independent model exchange per nonblank user message. |
| `onText(handler)` | Return text or a `TurnResult` | The wrapper delivers the returned reply. A handler can run `workflow` or other helpers. |
| `assistant(options?)` | `respond(msg, options?)` | Accepts the same tool options as chat plus `history` (1–100 recent turns, default 20). Requires `memory` and a dialogue store. |
| `agent(options?)` | `execute(goal, options?)` | Calls `plan(goal)` without tools, then runs one bounded turn with the plan. A failed plan stops execution. |
| `events(handlers)` | `dispatch(msg, handlers)` | Handles one of `text`, `request`, `timer`, `cron`, `boot`, `shellResult` or `fallback`. Unhandled events are skipped. Text returns a reply. Requests return a payload. Other handlers own side effects. |
| `worker(handler)` | `delegate(address, payload, timeoutSeconds?)` | Workers reply using host request IDs. Delegation returns the reply payload and defaults to 30 seconds. Requires `agent.request` and an authorized contact. Timeout and contact errors propagate. |
| `router(options)` | `route(msg, options)` | Match the first word exactly, or return a key from `select(msg)`. Provide a `routes` map and a `fallback`. Each destination is a function or a fixed address expecting a text reply. |
| `schedule(when, handler)` | `events({ timer: handler })` for existing timers | Supply seconds (minimum 0.1) or a supported `scheduler.cron` expression. Requires the host scheduler and `session.state`. Reserves `sandclave.loops.v1.timer` to replace the previous timer on startup. Use one per session. |

### Research, review, coordination and monitoring

These four methods own the inbox. Each accepts one options object. The [behavior guide](built-in-loops.md) shows how to configure them in Compose.

| Method | Options | Live behavior |
| --- | --- | --- |
| `loops.researcher()` | Optional `count` from 1 to 10, default 5 | Uses `net.search` and `llm.chat`. Sends titles, HTTP(S) links and up to 1,200 characters of each snippet to the model. With no usable sources it skips generation. It appends retrieved links missing from the answer. |
| `loops.reviewer({ criteria })` | Nonblank `criteria` and optional `iterations` from 1 to 3, default 1 | Generates a draft and calls `review` with the criteria. A failure ends the chain. Budget for 2–4 model calls per successful message. |
| `loops.supervisor({ workers })` | 1–8 distinct `agent:name` addresses, optional `timeoutSeconds` from 1 to 60 per worker, default 10 | Requires `agent.request`, authorized contacts and `llm.chat`. Requests run sequentially. An error, explicit `ok: false` or missing text stops the chain. Each reply contributes at most 4,000 characters to synthesis. |
| `loops.monitor({ query, every })` | Nonblank search query, seconds or cron expression, optional `channel` and `replyTo` together | Requires `scheduler`, `session.state` and `net.search`. Stores the query, title and URL in `sandclave.loops.v1.monitor`. Skips empty or unchanged results. An explicit destination also requires `channel.push`. |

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

- `workflow(input, steps)` passes text through 1–16 prompts or callbacks. A failed result stops the chain. Each model step has its own limits.
- `evaluate(draft, criteria)` revises text once. `review(draft, criteria, iterations?)` applies 1–3 revisions. `retry(input, attempts?)` retries only tool-free model failures (default 2 attempts, maximum 3).
- `batch(items, process)` processes up to 32 items in order. Exceptions stop processing. Use `session.state` to checkpoint explicit progress. Host approval policies continue to govern tool execution.
- Test scenarios accept `type: timer` for a synthetic tick and `type: request` for a synthetic worker request. Mock `agent.request` under `ops` with a JSON message containing `payload`. The mock keeps up to 100 dialogue records within a run. Timer tests simulate delivery immediately. They do not verify real scheduling, hot reload, or delivery guarantees.

### Chat and turn options

- `loops.chat(options?)`: validates `options`, parks on `session.inbox()`, skips non-user or blank messages with `"expected_user_text"`, calls `loops.turn(msg.text, options)`, and sends the reply (or generic failure message) once.
- `loops.onText(handler)` parks on `session.inbox()`, calls the handler for each nonblank user-text message and attempts to send its string or turn result once. The handler can use its own TypeScript and call `loops.turn` as needed.
- `loops.turn(input, options?)`: validates `input` and `options`, uses effective agent instructions for string input or uses the complete caller-supplied `ChatMessage[]`, calls `tools.list()` once when `options.tools` is non-empty (requiring exact `1` match per requested name), runs up to `maxToolRounds` (default `3`, bounds `1..8`) and `maxToolCalls` (default `8`, bounds `1..32`) with sequential `tools.run` dispatch, bounds serialized UTF-8 tool results (`16 KiB` per result, `64 KiB` cumulative), and returns `{ ok: true, text, rounds, calls }` or `{ ok: false, reason, rounds, calls }`.

Return nonblank text or a `TurnResult` from the handler. A failed result produces a generic reply. Handler exceptions propagate. The wrapper does not retry failed delivery. To customize the failure reply, check `result.ok` and return your own text.

A message array supplies the entire context. Include instructions, any history and the current input yourself. Pair historical tool calls and results by ID. `loops.turn` leaves the input unchanged, never executes historical calls and does not automatically read or write memory. Invalid arguments throw. A final model call without tools may follow the last allowed tool round.

`tools` accepts a `readonly (string | ToolSpec)[]`. A spec selects its `function.name`. The loop uses the current registered description and schema. Passing a spec never registers a handler or grants permission. Register `tool.builtin(...)` with `tool.set` or `tool.def` first. A flat `{ name, parameters }` schema belongs to `llm.chat`. See [registration forms](standard-tools.md#start-with-one-tool) and [per-message filtering](composable-helpers.md#filter-tools-per-message).

Empty names, malformed selectors and duplicate requested names throw during option validation. A missing or ambiguous visible definition returns `tool_unavailable` before the tool-enabled model call. A nonempty selection adds one discovery call per turn, in addition to any `tools.list()` call in your code.

If your editor still shows `readonly string[]` or the runtime says each entry must be a string, update Studio and the runtime together. With an older runtime, pass `selected.map(spec => spec.function.name)` for a list of selected specs.

| `LoopOptions` field | Type | Default | Bounds / Notes |
| --- | --- | --- | --- |
| `tools` | Names and/or `ToolSpec` entries | `[]` | Exact `1` match per name in `tools.list()` |
| `maxToolRounds` | `number` | `3` | `1..8` |
| `maxToolCalls` | `number` | `8` | `1..32` |

| `TurnFailure` reason | Meaning |
| --- | --- |
| `"tool_unavailable"` | Requested tool missing or duplicated in `tools.list()` |
| `"invalid_call"` | Model emitted a tool call outside the requested list or malformed arguments |
| `"tool_failed"` | `tools.run` failed, threw or returned an unusable result, including more than `16 KiB` for one result or `64 KiB` total |
| `"limit_reached"` | The model requested calls beyond `maxToolRounds` or `maxToolCalls` |
| `"model_failed"` | `llm.chat` failed |
| `"empty_response"` | Model returned no text and no tool calls |

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

Use `loops.onText` for [text commands](build-an-assistant.md). To handle other events or control delivery, call `loops.turn` inside your own `session.inbox()` loop.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

tool.use("files.read");

function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    const res = loops.turn(msg.text, { tools: ["files_read"], maxToolRounds: 3 });
    session.send(res.ok ? res.text : "Unable to answer right now.");
  }
}
```
