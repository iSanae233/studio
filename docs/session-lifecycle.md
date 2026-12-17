# Session lifecycle

Each conversation has a session. Its loop handles one message at a time. When you need to decide what to save, ask what the next message would need if the runtime started `loop()` again. For an example you can run first, see [Write a loop](loops.md).

## Execution model

Sandclave strips TypeScript annotations and runs your code in QuickJS-NG on wazero. Each session has an isolated VM while active. A host call such as `llm.chat` looks synchronous to the script. While Go handles the operation, the VM can wait without occupying an OS thread. Other sessions can keep working.

### Park points and restarts

`session.inbox()` waits for the next message. Standard loops call it for you. Avoid polling or sleeping between messages. The runtime can unload an idle VM and start a fresh one when more work arrives.

| Event | What your code should expect |
| --- | --- |
| `loop()` returns | The runtime starts it again. Use `session.exit()` to end a session. |
| `session.skip(reason)` | The turn ends without a reply. Look for `turn.skip` in the trace. |
| Unhandled error | The loop restarts with backoff from 1 to 60 seconds. Five crashes in 60 seconds trigger a 60-second pause or a wait until reload. |
| Idle unload, reload or failover | Local variables and the call stack can disappear. Save progress explicitly. |

Check `runtime.sessions.idle_unload` for the idle timeout. See [Operations](ops-reference.md) for the execution behavior of each call and [Loop recipes](loop-recipes.md#catch-failures-per-turn) for error handling.

### Hot reload

A valid change to the loop, a file in its bundle or its instructions takes effect at a safe park point. The current turn finishes on the old definition. A compile error leaves the running version in place. After reload, the VM starts from the top. Recover pending work from [session state](#sessionstate) or your configured stores.

### One op at a time

Each session runs a single-threaded QuickJS-NG runtime driven one op at a time by the
session actor (there is no `setTimeout` / `setInterval` event loop). Helper
functions and `tool.def` handlers run synchronously on that same VM goroutine
when called and may invoke host ops sequentially, returning control normally
when finished.

## Messages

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

## State and persistence

Choose storage by scope and lifetime. Hot reload replaces the VM. Restart recovery depends on the configured backend. A regional deployment also needs shared storage and session ownership.

| Mechanism | Scope | Use for |
| --- | --- | --- |
| JS variables | Current VM | Temporary values within a turn |
| `session.state` | One session | Cursors, counters and timer IDs |
| [Memory](memory.md) | Configured profile and user scope | Conversation history and facts |
| `store.*` | Scoped table | Keyed records and vector data |
| [Project files](shell-jobs.md) | Project working tree | Documents and snapshots |
| `files.scratch.*` | Session with a time limit | Temporary files |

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

## Capabilities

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

## Validate an entry file

Put `// af-prelude-version: 2` in the leading comments of each loop, support chunk and route handler. Check `af.version` or `GET /admin/api/studio/catalog` for the active version. A missing or mismatched directive prevents the file from loading.

`POST /admin/api/studio/agents/validate` checks the version and compiles the script without applying it. Go callers can use `vm.CompileCheck` for compilation. Next, [test the draft](testing.md) to exercise branches and check permissions on a live development runtime.

## Support chunks, shadows and route handlers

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
