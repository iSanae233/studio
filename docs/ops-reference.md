# Operations

Search by the method you call, such as `files.read`. Each entry gives the signature, required permission and an example. For a model choosing tools, use [Standard tools](standard-tools.md). For a whole exchange, see [`loops.turn`](composable-helpers.md#loopsturn).

| Task | Calls to start with |
| --- | --- |
| Receive and reply | [`session.inbox`](#sessioninbox) · [`session.send`](#sessionsend) · [`agent.request`](#agentrequest) |
| Ask a model | [`llm.chat`](#llmchat) · [`llm.stream`](#llmstream) · [`llm.forward`](#llmforward) |
| Save progress | [`session.state`](#sessionstate) · [`memory`](#memory) · [`store`](#store) |
| Offer and run a tool | [`tool.set`](#toolset) · [`tools.list`](#toolslist) · [`tools.run`](#toolsrun) |
| Work on a project | [`files.read`](#filesread) · [`shell.run`](#shellrun) · [`shell.start`](#shellstart) |

For field definitions see [Types](types-reference.md). For model-facing registrations see [Standard tools](standard-tools.md). The raw declarations are in [af.d.ts](ts/af.d.ts) and [standard_loops.d.ts](ts/standard_loops.d.ts).

## `session`

### `session.inbox`

- **Signature**: `session.inbox(): Message` — [Message](types-reference.md#message)
- **Capability**: none · **Execution**: inline (parks session)

Parks the session until the next inbound message arrives in the mailbox, closing any previous turn. Never call `session.inbox()` at chunk top level; call it inside `loop()`. Returns `Message` (`id`, `type`, `from`, `to?`, `text?`, `channel?`, `reply_to?`, `origin_owner?`, `payload?`, `attachments?`, `provenance?`, `ts?`), where `msg.payload` carries type/channel metadata (`timer_id` for `timer`, `SandboxJob` for `shell.result`, `openai.chat` metadata, or channel fields).

```ts
// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (!msg.text) {
      session.skip("empty_message");
      continue;
    }
    session.send("Received: " + msg.text);
  }
}
```

### `session.send`

- **Signature**: `session.send(text: string, opts?: SessionSendOpts): void` — [SessionSendOpts](types-reference.md#sessionsendopts)
- **Capability**: none · **Execution**: blocking

Sends a text reply (optionally with `attachments` referencing `media:<sha256>` handles) to the active inbound message. Requires an active inbound message; timer, cron, and boot turns have no reply target and must use `session.push` or `session.push_user`.

```ts
// af-prelude-version: 2
function handleReply(msg: Message, fileHandle: string): void {
  session.send("Here is the generated report.", {
    attachments: [{ type: "file", mime: "text/plain", handle: fileHandle, name: "report.txt" }],
  });
}
```

### `session.reply`

- **Signature**: `session.reply(reply: ReplySpec): boolean` — [ReplySpec](types-reference.md#replyspec)
- **Capability**: none · **Execution**: blocking

Finishes the turn with a structured assistant reply (`text`, `tool_calls`, `finish_reason`, `usage`, `reasoning` / `thinking`). At most one reply may be sent per turn; when forwarding an `llm.forward()` or `llm.chat()` result, convert null `tool_calls` to undefined.

```ts
// af-prelude-version: 2
function relayTurn(): void {
  const res = llm.forward();
  session.reply({ ...res, tool_calls: res.tool_calls ?? undefined });
}
```

### `session.send_delta`

- **Signature**: `session.send_delta(text: string): boolean`
- **Capability**: none · **Execution**: blocking

Emits one incremental text fragment for a streamed response. Live fragments are forwarded immediately only when the safety profile cannot drop egress; otherwise the runtime buffers them and releases the checked whole at end of turn.

```ts
// af-prelude-version: 2
function streamAnswer(messages: ChatMessage[]): void {
  let full = "";
  for (const delta of llm.stream(messages)) {
    full += delta;
    session.send_delta(delta);
  }
  session.reply({ text: full, finish_reason: "stop" });
}
```

### `session.push`

- **Signature**: `session.push(channel: string, reply_to: string | null, text: string, opts?: SessionSendOpts): boolean` — [SessionSendOpts](types-reference.md#sessionsendopts)
- **Capability**: `channel.push` · **Execution**: blocking

Delivers a proactive outbound message to a configured channel and optional `reply_to` target (pass `null` for default channel target). Useful in `timer`, `cron`, and `boot` turns where `session.send` has no active inbound target.

```ts
// af-prelude-version: 2
function notifyChannel(summary: string): void {
  session.push("ops-alerts", null, "Daily digest: " + summary);
}
```

### `session.push_user`

- **Signature**: `session.push_user(uuid: string, text: string): boolean`
- **Capability**: `channel.push` · **Execution**: blocking

Resolves a user by UUID across their linked channel identities and sends a proactive message to them.

```ts
// af-prelude-version: 2
function notifyUser(): void {
  const u = user.current();
  if (u.registered) {
    session.push_user(u.id, "Your background build finished.");
  }
}
```

### `session.skip`

- **Signature**: `session.skip(reason?: string): boolean`
- **Capability**: none · **Execution**: inline

Cleanly skips replying to the active inbound message without terminating the session, recording the optional `reason` in the Event Center.

```ts
// af-prelude-version: 2
function ignoreNoise(msg: Message): boolean {
  if ((msg.text || "").trim() === "") {
    return session.skip("blank_input");
  }
  return false;
}
```

### `session.exit`

- **Signature**: `session.exit(): never`
- **Capability**: none · **Execution**: inline

Terminates the current session permanently. The loop never resumes after `session.exit()`.

```ts
// af-prelude-version: 2
function stopOnCommand(msg: Message): void {
  if (msg.text === "/terminate") {
    session.send("Session closing.");
    session.exit();
  }
}
```

## `session.state`

### `session.state.set`

- **Signature**: `session.state.set(key: string, value: unknown): boolean`
- **Capability**: `session.state` · **Execution**: blocking

Persists a JSON-encodable value under `key` for this session (keys up to 128 chars of `[A-Za-z0-9._:-]`, values up to 64 KiB, max 256 keys per session; `null` and `undefined` values are rejected). Survives unload, hot reload, and regional failover.

```ts
// af-prelude-version: 2
function bumpCounter(): number {
  const prev = session.state.get<number>("turn_count") ?? 0;
  const next = prev + 1;
  session.state.set("turn_count", next);
  return next;
}
```

### `session.state.get`

- **Signature**: `session.state.get<T = unknown>(key: string): T | null`
- **Capability**: `session.state` · **Execution**: blocking

Reads a stored session state value, returning `null` if the key has never been set.

```ts
// af-prelude-version: 2
function loadCursor(): string {
  return session.state.get<string>("sync_cursor") ?? "";
}
```

### `session.state.delete`

- **Signature**: `session.state.delete(key: string): boolean`
- **Capability**: `session.state` · **Execution**: blocking

Removes `key` from the session's durable key-value store, returning `true` if removed.

```ts
// af-prelude-version: 2
function clearDraft(): void {
  session.state.delete("pending_draft");
}
```

### `session.state.list`

- **Signature**: `session.state.list(): Record<string, unknown>`
- **Capability**: `session.state` · **Execution**: blocking

Returns an object containing every key and value currently stored in this session's state.

```ts
// af-prelude-version: 2
function dumpStateSummary(): string {
  const all = session.state.list();
  return "Keys stored: " + Object.keys(all).join(", ");
}
```

## `log`

### `log.debug`

- **Signature**: `log.debug(msg: unknown): void`
- **Capability**: none · **Execution**: inline

Writes a structured debug-level log entry tagged with the session and agent.

```ts
// af-prelude-version: 2
function traceStep(step: string): void {
  log.debug("entering step: " + step);
}
```

### `log.info`

- **Signature**: `log.info(msg: unknown): void`
- **Capability**: none · **Execution**: inline

Writes a structured info-level log entry tagged with the session and agent.

```ts
// af-prelude-version: 2
function recordStart(from: string): void {
  log.info("handling message from " + from);
}
```

### `log.warn`

- **Signature**: `log.warn(msg: unknown): void`
- **Capability**: none · **Execution**: inline

Writes a structured warning-level log entry for recoverable anomalies.

```ts
// af-prelude-version: 2
function warnFallback(reason: string): void {
  log.warn("falling back to default path: " + reason);
}
```

### `log.error`

- **Signature**: `log.error(msg: unknown): void`
- **Capability**: none · **Execution**: inline

Writes a structured error-level log entry when an operation fails.

```ts
// af-prelude-version: 2
function reportFailure(err: unknown): void {
  log.error("turn failed: " + String(err));
}
```

## `time`

### `time.sleep`

- **Signature**: `time.sleep(seconds: number): void`
- **Capability**: none · **Execution**: inline (parks actor)

Parks the session actor for `seconds` without busy-waiting. Interruptible by hot reload or graceful shutdown.

```ts
// af-prelude-version: 2
function backoffAttempt(attempt: number): void {
  const delay = Math.min(5, attempt * 0.5);
  time.sleep(delay);
}
```

## `agent`

### `agent.info`

- **Signature**: `agent.info(): AgentInfo` — [AgentInfo](types-reference.md#agentinfo)
- **Capability**: none · **Execution**: inline

Returns the running agent's effective `AgentInfo` (`name`, `session_id`, `address`, `model`, `agent_model?`, `instructions`, `instructions_append?`, `history_budget`, `memory`, `shell`, `ssh`, `skills`, `capabilities`), reflecting per-user and turn-level overrides. See [AgentInfo](types-reference.md#agentinfo) for `memory`, `shell`, and `ssh` subfields.

```ts
// af-prelude-version: 2
function describeSelf(): string {
  const info = agent.info();
  return info.name + " (" + info.model + ") at " + info.address;
}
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

### `agent.config`

- **Signature**: `agent.config(): AgentConfig` — [AgentConfig](types-reference.md#agentconfig)
- **Capability**: none · **Execution**: inline

Returns deployment configuration as `AgentConfig` (`name`, `model`, `instructions_path`, `instructions_prompt?`, `prompts`, `extras`, `goal?`) with secrets masked as `{ env }` or `{ cred }` markers. `extras.goal` is hoisted to `goal`, and `instructions_path` is empty when `instructions_prompt` is used.

```ts
// af-prelude-version: 2
function readPromptTemplate(): string {
  const cfg = agent.config();
  return cfg.prompts["system"] || "You are a helpful assistant.";
}
```

### `agent.send`

- **Signature**: `agent.send(address: string, payload?: Record<string, unknown>): boolean`
- **Capability**: `agent.send` · **Execution**: blocking

Asynchronously delivers a message to `agent:<name>` or `session:<id>`, subject to `can_contact` policy.

```ts
// af-prelude-version: 2
function notifyWorker(taskId: string): void {
  agent.send("agent:indexer", { action: "reindex", task_id: taskId });
}
```

### `agent.request`

- **Signature**: `agent.request(address: string, payload?: Record<string, unknown>, timeoutSeconds?: number): Message` — [Message](types-reference.md#message)
- **Capability**: `agent.request` · **Execution**: blocking

Sends a request to another agent or session and blocks until a reply arrives or `timeoutSeconds` (default 30s) elapses. Subject to `can_contact`.

```ts
// af-prelude-version: 2
function askReviewer(diff: string): string {
  const reply = agent.request("agent:reviewer", { text: diff }, 20);
  return String(reply.text || reply.payload?.summary || "");
}
```

### `agent.reply`

- **Signature**: `agent.reply(request_id: string, payload?: Record<string, unknown>): boolean`
- **Capability**: none · **Execution**: blocking

Answers an incoming `agent.request` using `msg.provenance.request_id`.

```ts
// af-prelude-version: 2
function answerPeer(msg: Message, result: string): void {
  const reqId = msg.provenance?.request_id;
  if (reqId) {
    agent.reply(reqId, { summary: result });
  }
}
```

### `agent.list`

- **Signature**: `agent.list(): AgentSummary[]` — [AgentSummary](types-reference.md#agentsummary)
- **Capability**: none · **Execution**: blocking

Lists visible sessions scoped to agents this agent is permitted to contact.

```ts
// af-prelude-version: 2
function activePeerCount(): number {
  const peers = agent.list();
  return peers.length;
}
```

### `agent.spawn`

- **Signature**: `agent.spawn(profile: string, spec?: Record<string, unknown>): AgentSpawnResult` — [AgentSpawnResult](types-reference.md#agentspawnresult)
- **Capability**: `agent.spawn` · **Execution**: blocking

Spawns a child session from a configured `profiles.agent` spawn profile and returns its `address`, `session_id`, and `agent` name (`spec` is reserved/unused).

```ts
// af-prelude-version: 2
function delegateSubtask(prompt: string): string {
  const child = agent.spawn("research-worker");
  const res = agent.request(child.address, { text: prompt }, 60);
  return res.text || "";
}
```

## `scheduler`

### `scheduler.every`

- **Signature**: `scheduler.every(intervalSeconds: number, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **Capability**: `scheduler` · **Execution**: blocking

Registers a repeating session-scoped timer (`>= 0.1` seconds) that delivers `{ type: "timer" }` messages to `session.inbox()`. `opts` is reserved/unused.

```ts
// af-prelude-version: 2
function startHeartbeat(): string {
  const ref = scheduler.every(60);
  return ref.id;
}
```

### `scheduler.after`

- **Signature**: `scheduler.after(delaySeconds: number, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **Capability**: `scheduler` · **Execution**: blocking

Schedules a one-shot timer (`>= 0` seconds) that delivers a `{ type: "timer" }` message once. `opts` is reserved/unused.

```ts
// af-prelude-version: 2
function scheduleReminder(): string {
  const ref = scheduler.after(300);
  return ref.id;
}
```

### `scheduler.cron`

- **Signature**: `scheduler.cron(expr: string, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **Capability**: `scheduler` · **Execution**: blocking

Schedules a cron timer supporting `*/N * * * *` (every N minutes) or fixed `M H * * *`. `opts` is reserved/unused.

```ts
// af-prelude-version: 2
function scheduleDaily(): string {
  const ref = scheduler.cron("0 9 * * *");
  return ref.id;
}
```

Timers deliver `Message{ type: "timer", payload: { timer_id: id } }` into the
same session. When `runtime.persistence` is configured (or `topology: regional`), timers are backed by SQL (`scheduled_timers`) and survive restarts and idle unloads; otherwise they live in memory only. A hot reload restarts the loop **without** clearing timers, so re-registering blindly duplicates them. Cancel the remembered id first (see [Timers and periodic work](loop-recipes.md#timers-and-periodic-work)).

`scheduler.cron` is a subset: `*/N * * * *` and fixed forms like `30 9 * * *`;
day-of-month, month and weekday must be `*`, and a `*/N` minute cannot be paired
with a fixed hour. Use `every`/`after` (or engine triggers) for richer schedules.

### `scheduler.cancel`

- **Signature**: `scheduler.cancel(timer_id: string): boolean`
- **Capability**: `scheduler` · **Execution**: blocking

Cancels a previously registered timer by ID. Timers survive hot reload, so cancel stale timer IDs stored in `session.state` before re-registering.

```ts
// af-prelude-version: 2
function resetTimer(newInterval: number): void {
  const oldId = session.state.get<string>("timer_id");
  if (oldId) scheduler.cancel(oldId);
  const next = scheduler.every(newInterval);
  session.state.set("timer_id", next.id);
}
```

## `llm`

### `llm.chat`

- **Signature**: `llm.chat(messages: ChatMessage[], opts?: LLMChatOpts): ChatResponse` — [ChatMessage](types-reference.md#chatmessage), [LLMChatOpts](types-reference.md#llmchatopts), [ChatResponse](types-reference.md#chatresponse)
- **Capability**: `llm.chat` · **Execution**: blocking

Executes one chat completion request against the configured model (defaulting to the agent's model or user override). Supports tool definitions (`ToolSpec` or `FlatToolSpec` with `parameters`), `thinking` level, `response_format`, and multimodal `parts`.

```ts
// af-prelude-version: 2
function answerWithTools(prompt: string): string {
  const res = llm.chat(
    [{ role: "user", content: prompt }],
    { temperature: 0.2, tools: tools.list(), tool_choice: "auto" },
  );
  return res.text;
}
```

### `llm.stream`

- **Signature**: `llm.stream(messages: ChatMessage[], opts?: LLMChatOpts): LLMStream` — [ChatMessage](types-reference.md#chatmessage), [LLMChatOpts](types-reference.md#llmchatopts), [LLMStream](types-reference.md#llmstream)
- **Capability**: `llm.chat` · **Execution**: blocking

Opens a streaming completion and returns an ES6 iterable yielding `string` text deltas. Iterate with `for (const delta of llm.stream(...))`; breaking early triggers `.return()` and closes the stream automatically.

```ts
// af-prelude-version: 2
function streamToUser(messages: ChatMessage[]): string {
  let out = "";
  for (const delta of llm.stream(messages, { temperature: 0.5 })) {
    out += delta;
    session.send_delta(delta);
  }
  return out;
}
```

### `llm.forward`

- **Signature**: `llm.forward(opts?: LLMForwardOpts): ChatResponse` — [LLMForwardOpts](types-reference.md#llmforwardopts), [LLMForwardParams](types-reference.md#llmforwardparams), [ChatResponse](types-reference.md#chatresponse)
- **Capability**: `llm.chat` · **Execution**: blocking

Forwards the current OpenAI-compatible channel request on the metered path (`opts.messages` replaces client messages, while `opts.tools` appends to client tools). Sampling parameters MUST be nested under `opts.params` (`LLMForwardParams`), unlike `llm.chat` where they sit at top level.

```ts
// af-prelude-version: 2
function proxyWithSystemPrompt(): void {
  const res = llm.forward({
    prepend: [{ role: "system", content: "Be concise." }],
    params: { temperature: 0.3, max_tokens: 1024 },
  });
  session.reply({ ...res, tool_calls: res.tool_calls ?? undefined });
}
```

### `llm.embed`

- **Signature**: `llm.embed(inputs: string | MediaPart | Array<string | MediaPart>, opts?: LLMEmbedOpts): LLMEmbedResult` — [MediaPart](types-reference.md#mediapart), [LLMEmbedOpts](types-reference.md#llmembedopts), [LLMEmbedResult](types-reference.md#llmembedresult)
- **Capability**: `llm.chat` · **Execution**: blocking

Generates vector embeddings for a string, a `MediaPart`, or a mixed array. Supports `task`, `dimensions` truncation, and `merged: true` for multimodal content groups.

```ts
// af-prelude-version: 2
function embedQuery(text: string): number[] {
  const res = llm.embed(text, { task: "retrieval.query", dimensions: 512 });
  return res.vectors[0];
}
```

### `llm.rerank`

- **Signature**: `llm.rerank(query: string, documents: string[], opts?: LLMRerankOpts): LLMRerankResult` — [LLMRerankOpts](types-reference.md#llmrerankopts), [LLMRerankResult](types-reference.md#llmrerankresult)
- **Capability**: `llm.chat` · **Execution**: blocking

Reranks candidate documents against `query` using a configured `provider: rerank` model and returns 0-based indices with scores.

```ts
// af-prelude-version: 2
function topCandidate(query: string, docs: string[]): string {
  const res = llm.rerank(query, docs, { model: "rerank", top_n: 1 });
  return res.results.length > 0 ? docs[res.results[0].index] : "";
}
```

### `llm.decide`

- **Signature**: `llm.decide(input: string | MediaPart | MediaPart[] | Record<string, unknown>, questions: Record<string, DecisionQuestion> | Array<DecisionQuestion & { name: string }>, opts?: LLMDecideOpts): DecisionResponse` — [MediaPart](types-reference.md#mediapart), [DecisionQuestion](types-reference.md#decisionquestion), [LLMDecideOpts](types-reference.md#llmdecideopts), [DecisionResponse](types-reference.md#decisionresponse)
- **Capability**: `llm.chat` · **Execution**: blocking

Evaluates closed-set `boolean`, `choice`, or `score` questions against `input` (`string`, `MediaPart`, `MediaPart[]`, or object) using either a keyed map or an array of `DecisionQuestion & { name: string }`, returning `DecisionResponse` (`model`, `answers`, `usage`).

```ts
// af-prelude-version: 2
function classifyTicket(body: string): string {
  const res = llm.decide(body, {
    urgent: { type: "boolean", instructions: "Is this a production outage?" },
    team: { type: "choice", instructions: "Route to team", choices: ["infra", "billing", "support"] },
  });
  return res.answers.team.choice || "support";
}
```

## `openai`

### `openai.request`

- **Signature**: `openai.request(): OpenAIRequest` — [OpenAIRequest](types-reference.md#openairequest)
- **Capability**: `llm.chat` · **Execution**: inline

Returns the current OpenAI-compatible channel request as structured JSON data. Refused if the serialized request exceeds 4 MiB (use `llm.forward()` directly instead).

```ts
// af-prelude-version: 2
function inspectModelAlias(): string {
  const req = openai.request();
  return req.model;
}
```

## `memory`

### `memory.write`

- **Signature**: `memory.write(record: MemoryRecord, opts?: TurnWriteOpts): boolean` — [MemoryRecord](types-reference.md#memoryrecord), [TurnWriteOpts](types-reference.md#turnwriteopts)
- **Capability**: `memory` (plus `llm.chat` if auto-embedding) · **Execution**: blocking (via `memory_routing_table`)

Routes and persists a memory record (`turn`, `fact`, or explicit `targets`) through the configured `memory_routing_table` support chunk into the agent's memory stores. When `record.type === "turn"`, the runtime normalizes and sanitizes `record` into a canonical `TurnRecord` using `opts` before routing.

```ts
// af-prelude-version: 2
function saveUserPreference(fact: string): boolean {
  return memory.write({
    type: "fact",
    key: "pref:timezone",
    text: fact,
  });
}
```

### `memory.recall`

- **Signature**: `memory.recall(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery), [MemoryRecallOpts](types-reference.md#memoryrecallopts), [StoreRecord](types-reference.md#storerecord)
- **Capability**: `memory` · **Execution**: blocking (via recall support chunk)

Recalls scoped memories matching `query` via `memory_semantic_recall_handler` or `memory_recall_handler`. Supports `k` (or `limit`) across `all`, `prefix`, `text`, and `time_range` queries.

```ts
// af-prelude-version: 2
function fetchContext(userText: string): StoreRecord[] {
  return memory.recall({ kind: "text", text: userText, k: 5 });
}
```

### `memory.turns.save`

- **Signature**: `memory.turns.save(turn: Omit<TurnWriteInput, "type">, opts?: TurnWriteOpts): TurnRecord` — [TurnWriteInput](types-reference.md#turnwriteinput), [TurnWriteOpts](types-reference.md#turnwriteopts), [TurnRecord](types-reference.md#turnrecord)
- **Capability**: `memory` (plus `llm.chat` if auto-embedding) · **Execution**: blocking (via `memory_routing_table`)

Normalizes, sanitizes, and stores a canonical `TurnRecord` in `dialogue` (keyed as `turn:<id>` or `turn:<encodeURIComponent(thread)>:<id>`).

```ts
// af-prelude-version: 2
function saveExchange(msg: Message, replyText: string): TurnRecord {
  return memory.turns.save({
    id: msg.id,
    messages: [
      { role: "user", content: msg.text },
      { role: "assistant", content: replyText },
    ],
  });
}
```

### `memory.turns.recent`

- **Signature**: `memory.turns.recent(opts?: TurnRecentOpts): TurnRecord[]` — [TurnRecentOpts](types-reference.md#turnrecentopts), [TurnRecord](types-reference.md#turnrecord)
- **Capability**: `memory` · **Execution**: blocking

Loads up to `opts.limit` (default `20`) recent turns from `dialogue` (or `opts.store`), optionally partitioned by `opts.thread`, sorted chronologically (`ts ASC`).

```ts
// af-prelude-version: 2
function loadThreadTurns(chatId: string): TurnRecord[] {
  return memory.turns.recent({ thread: chatId, limit: 20 });
}
```

### `memory.turns.messages`

- **Signature**: `memory.turns.messages(opts?: TurnMessagesOpts): ChatMessage[]` — [TurnMessagesOpts](types-reference.md#turnmessagesopts), [ChatMessage](types-reference.md#chatmessage)
- **Capability**: `memory` · **Execution**: blocking

Loads recent turns via `memory.turns.recent()` and flattens them into valid, tool-exchange-safe `ChatMessage[]` ready for `llm.chat()`.

```ts
// af-prelude-version: 2
function buildPrompt(systemPrompt: string, userText: string): ChatMessage[] {
  return [
    { role: "system", content: systemPrompt },
    ...memory.turns.messages({ limit: 20 }),
    { role: "user", content: userText },
  ];
}
```

### `memory.turns.search`

- **Signature**: `memory.turns.search(query: string, opts?: TurnSearchOpts): TurnHit[]` — [TurnSearchOpts](types-reference.md#turnsearchopts), [TurnHit](types-reference.md#turnhit)
- **Capability**: `memory` · **Execution**: blocking

Searches stored turns via full-text or semantic recall, optionally filtered to `opts.thread` with automatic oversampling and deduplication.

```ts
// af-prelude-version: 2
function searchChat(chatId: string, queryText: string): TurnHit[] {
  return memory.turns.search(queryText, { thread: chatId, k: 6 });
}
```

### `memory.turns.to_messages`

- **Signature**: `memory.turns.to_messages(items: Array<TurnRecord | TurnHit | StoreRecord>, opts?: TurnFlattenOpts): ChatMessage[]` — [TurnRecord](types-reference.md#turnrecord), [TurnHit](types-reference.md#turnhit), [StoreRecord](types-reference.md#storerecord), [TurnFlattenOpts](types-reference.md#turnflattenopts), [ChatMessage](types-reference.md#chatmessage)
- **Capability**: none · **Execution**: pure in-VM

Flattens `TurnRecord`, `TurnHit`, or `StoreRecord` arrays into valid `ChatMessage[]`, optionally sorting chronologically and stripping or repairing orphaned tool calls.

```ts
// af-prelude-version: 2
function hitsToMessages(hits: TurnHit[]): ChatMessage[] {
  return memory.turns.to_messages(hits, { sort: "chronological", include_tools: false });
}
```

## `store`

### `store.put`

- **Signature**: `store.put(table: string, key: string, value: unknown, opts?: StorePutOpts): boolean` — [StorePutOpts](types-reference.md#storeputopts)
- **Capability**: `memory` · **Execution**: blocking

Writes a JSON-serializable record directly to a named memory store `table` with optional `ttl` (whole seconds) and `vector` embedding.

```ts
// af-prelude-version: 2
function cacheSummary(id: string, summary: string): boolean {
  return store.put("notes", id, { summary }, { ttl: 3600 });
}
```

### `store.get`

- **Signature**: `store.get<T = unknown>(table: string, key: string): StoreGetResult<T>` — [StoreGetResult](types-reference.md#storegetresult)
- **Capability**: `memory` · **Execution**: blocking

Reads one record from `table`, returning `{ found: true, value }` or `{ found: false, value: null }`.

```ts
// af-prelude-version: 2
function readSummary(id: string): string | null {
  const res = store.get<{ summary: string }>("notes", id);
  return res.found ? res.value.summary : null;
}
```

### `store.query`

- **Signature**: `store.query(table?: string, query?: StoreQuery): StoreQueryResult` — [StoreQuery](types-reference.md#storequery), [StoreQueryResult](types-reference.md#storequeryresult)
- **Capability**: `memory` · **Execution**: blocking

Queries records by `kind` (`"all"`, `"prefix"`, `"text"`, `"vector"`, or `"time_range"`). `table` may be omitted if the agent has only one configured store.

```ts
// af-prelude-version: 2
function searchNotes(term: string): StoreRecord[] {
  const res = store.query("notes", { kind: "text", text: term, k: 10 });
  return res.records || [];
}
```

**Per-user scoping (private stores).** A channel-originated turn reads and writes only its own user scope, plus `service` rows (written by contexts with no tenant of their own: engine-fired work, unlinked handles, and agents that opted out with `inherit_user: false`) and `legacy` rows (written before this shipped — pre-upgrade history stays readable by every user of the agent and is never written again). Engine-fired contexts (`system`/`scheduler` provenance — nightly maintenance like the distiller) read every scope with scope-visible keys and write scope-explicitly; a maintenance session can enumerate a binding's user scopes via `store.scopes` (maintenance-only: channel and agent-hop sessions are denied). This is engine-enforced: no loop-code filtering. pool-bound stores (`pool: <name>`) are governed by tenancy grants instead, and a private store may opt back into one pool per agent with `scope: agent`.

### `store.delete`

- **Signature**: `store.delete(table: string, key: string): boolean`
- **Capability**: `memory` · **Execution**: blocking

Deletes a record by `key` from `table`.

```ts
// af-prelude-version: 2
function dropNote(id: string): boolean {
  return store.delete("notes", id);
}
```

### `store.scopes`

- **Signature**: `store.scopes(table?: string): string[]`
- **Capability**: `memory` (maintenance provenance only) · **Execution**: blocking

Enumerates tenant scopes in `table`. Only permitted during system or scheduler maintenance turns.

```ts
// af-prelude-version: 2
function listActiveScopes(): string[] {
  return store.scopes("notes");
}
```

## `tool` & `tools`

### `tool.def`

- **Signature**: `tool.def(spec: ToolDefSpec): void` / `tool.def(factory: ToolDefFactory): void` — [ToolDefSpec](types-reference.md#tooldefspec), [ToolDefFactory](types-reference.md#tooldeffactory)
- **Capability**: `tools` · **Execution**: pure in-VM registration

Declares a script-implemented tool at chunk top level before `loop()`. Pass either a static `ToolDefSpec` or a `ToolDefFactory` `(info: AgentInfo) => ToolDefSpec | ToolDefSpec[] | null | undefined` evaluated per turn inside `tools.list()` with a single `agent.info()` call. Note that `tool.def` uses `params` for its JSON Schema, whereas `ToolSpec` / `llm.chat(..., { tools })` use `parameters`.

```ts
// af-prelude-version: 2
tool.def({
  name: "script:add",
  description: "Add two numbers",
  params: {
    type: "object",
    properties: { a: { type: "number" }, b: { type: "number" } },
    required: ["a", "b"],
  },
  handler(args) {
    return Number(args.a) + Number(args.b);
  },
});
```

### `tool.use`

- **Signature**: `tool.use(name: StandardToolName | StandardToolGroup, options?: StandardToolOptions): void` — [StandardToolName](types-reference.md#standardtoolname), [StandardToolGroup](types-reference.md#standardtoolgroup), [StandardToolOptions](types-reference.md#standardtooloptions)
- **Capability**: `tools` (plus each tool's underlying capability) · **Execution**: pure in-VM registration

Register one [standard tool, group or preset](standard-tools.md) at the top level. Use the dotted ID here and the model name in `skills` and `tools.run`. Requires a compatible runtime, `tools` and the underlying capability.

```ts
tool.use("files", { only: ["list", "read", "grep"] });
```

### `tool.builtin`

- **Signature**: `tool.builtin(name: StandardToolName, options?: Omit<StandardToolOptions, "only" | "exclude">): StandardToolDefinition` — [StandardToolName](types-reference.md#standardtoolname), [StandardToolOptions](types-reference.md#standardtooloptions), [StandardToolDefinition](types-reference.md#standardtooldefinition)
- **Capability**: `tools` (plus the tool's underlying capability) · **Execution**: pure in-VM builder

Create a fresh definition for one tool. [Customize it](standard-tools.md#customize-a-definition), then register with `tool.def`. Fixed arguments are hidden from the model and enforced by the handler.

```ts
const read = tool.builtin("files.read", { fixed: { workspace: "app" } });
tool.def({ ...read, description: "Read an app source file." });
```

### `tool.set`

- **Signature** — `tool.set(items: readonly (StandardToolName | StandardToolGroup | ToolDefSpec)[]): readonly string[]`
- **Execution** — Registration in the VM at chunk top level.

Register tools together and reuse the returned model names in different turns. Items can be standard IDs, groups, presets or static tool definitions. Build configured definitions with `tool.builtin`. Invalid entries and duplicate static names fail before any member is registered. The host still checks tool visibility, capabilities and policy.

```ts
const readTools = tool.set([
  "files.list",
  tool.builtin("files.read", { fixed: { workspace: "docs" } }),
]);
```

### `tools.list`

- **Signature**: `tools.list(): ToolSpec[]` — [ToolSpec](types-reference.md#toolspec)
- **Capability**: `tools` · **Execution**: inline

Returns all native, MCP, and `tool.def`-declared tool specifications visible to the agent after skills and policy filtering.

```ts
// af-prelude-version: 2
function chatWithVisibleTools(userText: string): ChatResponse {
  return llm.chat([{ role: "user", content: userText }], { tools: tools.list() });
}
```

**Visibility.** Use the model-facing name in `skills`. A nonempty list selects only those names. Otherwise `tools.policy.default` applies. Check `tools.list()` before dispatch. [Standard tools](standard-tools.md) also check capabilities and forbidden names. Avoid collisions with native tools. The runtime hides a colliding standard definition.

**Policy.** A text override in `tools.policy.overrides` can replace the description or parameter descriptions at list time, including via a prompt key. The schema and required fields stay intact. Native confirmation rules do not wrap arbitrary JavaScript handlers. The standard `files_delete` handler requests approval. Setting `needs_confirm: true` for another standard tool hides it.

### `tools.run`

- **Signature**: `tools.run(name: string, args?: Record<string, unknown>, opts?: ToolRunOpts): unknown` — [ToolRunOpts](types-reference.md#toolrunopts)
- **Capability**: `tools` · **Execution**: blocking (native/MCP) / in-VM (`tool.def`)

Invokes a visible tool by name. Native/MCP tools yield to Go (suspending up to 10 minutes for approval if required; `confirmed: true` cannot be passed by scripts) and throw `Error` on failure. In-VM `tool.def` handlers return `{ ok: false, tool, error }` when throwing and `{ ok: true, tool }` when returning `null`/`undefined`. Pass `idempotency_key` for side-effecting calls.

```ts
// af-prelude-version: 2
function runCalculator(a: number, b: number): unknown {
  return tools.run("script:add", { a, b }, { idempotency_key: "calc-1" });
}
```

If a tool declares `needs_confirm: true`, the runtime mints a single-use approval record bound to the session, workspace, eligible approver, action revision, normalized arguments, and destination, pauses for verified confirmation (authorized channel reply or Studio approval card), and claims the approval atomically for one run. Script options cannot pass `confirmed: true`; `opts.idempotency_key` persists durable write intent across retries and fails closed on uncertain timeouts/cancellations. Your loop sees only the final result. (The prompt wait is bounded: ten minutes, after which the call is denied — a confirm-gated tool on a scheduler turn has no channel to answer on, and an unbounded wait parked the session for good.)

## `shell`

### `shell.run`

- **Signature**: `shell.run(command: string, opts?: ShellJobOpts): ExecResult` — [ShellJobOpts](types-reference.md#shelljobopts), [ExecResult](types-reference.md#execresult)
- **Capability**: `shell.exec` · **Execution**: blocking

Runs a one-shot Linux command inside an isolated sandbox with the project tree mounted at `/workspace`, waiting for completion and applying eligible file write-backs. Non-zero `exit_code` and `timed_out` return `ExecResult` with `ok: true` (transport success — always check `exit_code`, `timed_out`, and `conflicts`); launch, unknown environment, queue timeout, or OOM failures throw `Error`. `opts.timeout` is in seconds (default 60s, max 600s).

```ts
// af-prelude-version: 2
function runTests(): ExecResult {
  return shell.run("go test ./...", { project: "backend", packages: ["go"], timeout: 120 });
}
```

### `shell.start`

- **Signature**: `shell.start(command: string, opts?: ShellJobOpts): SandboxJob` — [ShellJobOpts](types-reference.md#shelljobopts), [SandboxJob](types-reference.md#sandboxjob)
- **Capability**: `shell.exec` · **Execution**: blocking

Enqueues a background sandbox job (2h max timeout) and returns immediately with a `SandboxJob` handle (`ok: true` indicates RPC success, not job success — check `state`, `exit_code`, `timed_out`, `error`, and `conflicts`). Completion delivers `{ type: "shell.result" }` to `session.inbox()` with `SandboxJob` in `msg.payload` (16 KiB `stdout`/`stderr` tail).

```ts
// af-prelude-version: 2
function startBuild(): string {
  const job = shell.start("npm run build", { project: "web", timeout: 300 });
  return job.id;
}
```

### `shell.status`

- **Signature**: `shell.status(job_id: string): SandboxJob` — [SandboxJob](types-reference.md#sandboxjob)
- **Capability**: `shell.exec` · **Execution**: blocking

Polls the current state and output tail of a background sandbox job started by this session.

```ts
// af-prelude-version: 2
function checkBuild(jobId: string): string {
  const job = shell.status(jobId);
  return job.state + " (exit " + job.exit_code + ")";
}
```

### `shell.cancel`

- **Signature**: `shell.cancel(job_id: string): SandboxJob` — [SandboxJob](types-reference.md#sandboxjob)
- **Capability**: `shell.exec` · **Execution**: blocking

Requests cancellation of a running background sandbox job owned by this session. In remote execution, cancellation suppresses workspace write-back.

```ts
// af-prelude-version: 2
function abortBuild(jobId: string): boolean {
  const job = shell.cancel(jobId);
  return job.ok;
}
```

### `shell.packages`

- **Signature**: `shell.packages(opts?: ShellPackagesOpts): ShellPackagesResult` — [ShellPackagesOpts](types-reference.md#shellpackagesopts), [ShellPackagesResult](types-reference.md#shellpackagesresult)
- **Capability**: `shell.exec` · **Execution**: blocking

Inspects or mutates `.sandclave/shell.yaml` package declarations for a project (`action` defaults to `"list"`; also accepts `"add"`, `"remove"`, `"set"`, `"clear"`, `"install"`, `"uninstall"`, `"replace"`), optionally verifying Nix resolution (`verify`) or translating apt names (`translate_apt`). Returns `ShellPackagesResult` (`ok`, `action`, `project`, `manifest_path`, `packages`, `profile_packages?`, `environment_packages?`, `effective_packages`, `added?`, `removed?`, `translated?`, `apt_hints?`, `verified`).

```ts
// af-prelude-version: 2
function ensureJq(project: string): string[] {
  const res = shell.packages({ action: "add", project, packages: ["jq"], verify: true });
  return res.effective_packages;
}
```

## `ssh`

### `ssh.spawn`

- **Signature**: `ssh.spawn(opts?: SSHSpawnOpts): SSHHandle` — [SSHSpawnOpts](types-reference.md#sshspawnopts), [SSHHandle](types-reference.md#sshhandle)
- **Capability**: `net.ssh` · **Execution**: blocking

Opens a persistent SSH session (inheriting `agents.<name>.ssh` defaults). Credentials stay on the Go host; `opts.key_file` is rejected from script and must be configured on the host profile.

```ts
// af-prelude-version: 2
function openRemoteHost(): SSHHandle {
  return ssh.spawn({ host: "buildbox:22", workdir: "/srv/app" });
}
```

**Remote SSH handles.** `ssh.spawn` opens a persistent connection to a real remote machine (`host`, `user`, `password` or `key_file`, `workdir`, `env`, `shell_opts`), inheriting defaults from any bound `agents.<name>.ssh` profile unless overridden in `opts` (overriding `host` requires `allow_host_override: true` on the bound SSH profile); `ssh.exec`, `ssh.read`, `ssh.write` and `ssh.close` act on it. The connection lives in the instance that dialled it and closes on `ssh.close` or when the session ends. An `ssh.spawn` call may also carry `project` + `ref` and a `volumes: ["x:/dir"]` entry to copy a files snapshot into `/dir` on the remote machine before the handle reports ready, or `scratch_mount` to copy the session's scratch files.

### `ssh.exec`

- **Signature**: `ssh.exec(handle_id: string, command: string, opts?: SSHExecOpts): SSHExecResult` — [SSHExecOpts](types-reference.md#sshexecopts), [SSHExecResult](types-reference.md#sshexecresult)
- **Capability**: `net.ssh` · **Execution**: blocking

Executes a command on an open SSH handle (`opts.timeout` in seconds). Returns `SSHExecResult` (`stdout`, `stderr`, `exit_code`, `duration_ms`; note there is no `ok` field).

```ts
// af-prelude-version: 2
function checkDisk(handleId: string): string {
  const res = ssh.exec(handleId, "df -h /srv/app", { timeout: 15 });
  return res.stdout;
}
```

### `ssh.read`

- **Signature**: `ssh.read(handle_id: string, filepath: string): SSHReadResult` — [SSHReadResult](types-reference.md#sshreadresult)
- **Capability**: `net.ssh` · **Execution**: blocking

Reads a UTF-8 text file over an open SSH handle.

```ts
// af-prelude-version: 2
function readRemoteVersion(handleId: string): string {
  const res = ssh.read(handleId, "/srv/app/VERSION");
  return res.content.trim();
}
```

### `ssh.write`

- **Signature**: `ssh.write(handle_id: string, filepath: string, content: string): boolean`
- **Capability**: `net.ssh` · **Execution**: blocking

Writes UTF-8 text content to `filepath` over an open SSH handle.

```ts
// af-prelude-version: 2
function writeRemoteMarker(handleId: string, stamp: string): boolean {
  return ssh.write(handleId, "/srv/app/.deployed", stamp);
}
```

### `ssh.close`

- **Signature**: `ssh.close(handle_id: string): boolean`
- **Capability**: `net.ssh` · **Execution**: blocking

Closes an open SSH handle and releases its remote connection.

```ts
// af-prelude-version: 2
function cleanupSSH(handleId: string): void {
  ssh.close(handleId);
}
```

## `http`

### `http.request`

- **Signature**: `http.request(req: HTTPRequest): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest), [HTTPResponse](types-reference.md#httpresponse)
- **Capability**: `net.http` · **Execution**: blocking

Executes an outbound HTTP request guarded by runtime net ACLs and private-address blocks. Supports host-injected `auth: { service }`, `json` object body, `save_to` scratch file capture, and `idempotency_key`.

```ts
// af-prelude-version: 2
function createTicket(title: string): HTTPResponse {
  return http.request({
    method: "POST",
    url: "https://api.example.com/tickets",
    auth: { service: "tracker" },
    json: { title },
    timeout: 15,
    idempotency_key: "ticket-" + os.time(),
  });
}
```

Any HTTP status is a successful request result (`ok` says the request
completed; `status` says what the server said). The body is capped at 10 MiB
(`truncated` is set when it was cut); `save_to` also writes the full response
bytes to scratch (`saved: { name, handle, size, truncated? }`) while still returning `body`
up to the 10 MiB cap. Private, loopback, link-local and reserved destinations
are refused in the dialer unless allowed by `net` ACLs. `http.*` requires `net.http`; `os.env` requires the `os.env` capability (`os.env` returns `""` when unset and errors in hosted/cell mode).

Declarative `tools.http` entries also register as model-visible tools under `http:<name>`, governed by the same `net` ACL policy. Use those when the model should call a structured HTTP tool directly; use `http.request` when the loop itself needs a request.

### `http.get`

- **Signature**: `http.get(url: string, opts?: Omit<HTTPRequest, "method" | "url">): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest), [HTTPResponse](types-reference.md#httpresponse)
- **Capability**: `net.http` · **Execution**: blocking

Convenience wrapper around `http.request` for HTTP `GET` calls.

```ts
// af-prelude-version: 2
function fetchStatus(): number {
  const res = http.get("https://api.example.com/health", { timeout: 10 });
  return res.status;
}
```

### `http.post`

- **Signature**: `http.post(url: string, body?: string, opts?: Omit<HTTPRequest, "method" | "url" | "body">): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest), [HTTPResponse](types-reference.md#httpresponse)
- **Capability**: `net.http` · **Execution**: blocking

Convenience wrapper around `http.request` for HTTP `POST` calls (`opts.json` overrides `body`).

```ts
// af-prelude-version: 2
function postWebhook(payload: string): boolean {
  const res = http.post("https://hooks.example.com/events", payload, {
    headers: { "Content-Type": "text/plain" },
  });
  return res.status >= 200 && res.status < 300;
}
```

## `os`

### `os.env`

- **Signature**: `os.env(name: string): string`
- **Capability**: `os.env` (disabled in hosted/cell mode) · **Execution**: inline

Reads an allow-listed host environment variable (returns `""` when unset; errors in hosted/virtual cell mode).

```ts
// af-prelude-version: 2
function readAllowedEnv(): string {
  return os.env("SANDCLAVE_ENV");
}
```

### `os.time`

- **Signature**: `os.time(): number`
- **Capability**: none · **Execution**: pure native

Returns the current UTC Unix timestamp in whole seconds (takes no arguments).

```ts
// af-prelude-version: 2
function isExpired(expiresAt: number): boolean {
  return os.time() >= expiresAt;
}
```

### `os.date`

- **Signature**: `os.date(format?: string | number, ts?: number): OSDateFields | string` — [OSDateFields](types-reference.md#osdatefields)
- **Capability**: none · **Execution**: pure JS helper

Formats a UTC Unix timestamp using a `strftime`-style format string (e.g. `"%Y-%m-%d"`), or returns an `OSDateFields` struct when called with no format, a number timestamp, `""`, `"*t"`, or `"!*t"`.

```ts
// af-prelude-version: 2
function todayISO(): string {
  return os.date("%Y-%m-%d", os.time());
}
```

`os.date` returns an object by default: `{ year, month, day, hour, min, sec, wday,
yday, isdst }`, `wday` 1 = Sunday, all UTC. Pass a strftime string for text:
`os.date("%Y-%m-%d %H:%M:%S", t)`. Supported directives: `%Y %y %m %d %e %H %I
%M %S %p %A %a %B %b %j %w %u %Z %%`. There is no local timezone; a leading `!`
is accepted as a no-op. Cron triggers, by contrast, match in
`runtime.timezone_offset_hours`.

## `mail`

### `mail.imap_fetch`

- **Signature**: `mail.imap_fetch(opts: MailImapFetchOpts): MailImapFetchResult` — [MailImapFetchOpts](types-reference.md#mailimapfetchopts), [MailImapFetchResult](types-reference.md#mailimapfetchresult)
- **Capability**: `net.mail` · **Execution**: blocking

Fetches messages from an IMAP mailbox using per-user stored credentials (`auth: { service }`). Message bodies are truncated at 256 KiB.

```ts
// af-prelude-version: 2
function checkInbox(): MailImapMessage[] {
  const res = mail.imap_fetch({
    host: "imap.example.com",
    port: 993,
    user: "bot@example.com",
    mailbox: "INBOX",
    unseen: true,
    limit: 10,
    auth: { service: "work_mail" },
  });
  return res.messages;
}
```

### `mail.smtp_send`

- **Signature**: `mail.smtp_send(opts: MailSmtpSendOpts): MailSmtpSendResult` — [MailSmtpSendOpts](types-reference.md#mailsmtpsendopts), [MailSmtpSendResult](types-reference.md#mailsmtpsendresult)
- **Capability**: `net.mail` · **Execution**: blocking

Sends an email via SMTP using per-user stored credentials (`auth: { service }`).

```ts
// af-prelude-version: 2
function sendNotice(to: string, body: string): number {
  const res = mail.smtp_send({
    host: "smtp.example.com",
    port: 587,
    user: "bot@example.com",
    from: "bot@example.com",
    to: [to],
    subject: "Build Notification",
    text_body: body,
    auth: { service: "work_mail" },
  });
  return res.sent;
}
```

## `search`

### `search.engines`

- **Signature**: `search.engines(): SearchEnginesResult` — [SearchEnginesResult](types-reference.md#searchenginesresult)
- **Capability**: `net.search` · **Execution**: inline

Lists the configured native web search engines and the default engine name.

```ts
// af-prelude-version: 2
function defaultSearchEngine(): string {
  return search.engines().default;
}
```

### `search.web`

- **Signature**: `search.web(query: string, opts?: SearchWebOpts): SearchWebResponse` — [SearchWebOpts](types-reference.md#searchwebopts), [SearchWebResponse](types-reference.md#searchwebresponse)
- **Capability**: `net.search` · **Execution**: blocking

Searches the web via the configured native search backend and returns structured results.

```ts
// af-prelude-version: 2
function findDocs(topic: string): SearchWebResult[] {
  const res = search.web(topic, { count: 5, time_range: "OneMonth" });
  return res.results;
}
```

## `browser`

### `browser.open`

- **Signature**: `browser.open(opts?: BrowserOpenOpts): BrowserPageInfo` — [BrowserOpenOpts](types-reference.md#browseropenopts), [BrowserPageInfo](types-reference.md#browserpageinfo)
- **Capability**: `net.browser` · **Execution**: blocking

Opens an isolated native Playwright browser page handle (distinct from Playwright inside a Linux `shell.run` job), optionally navigating to `opts.url`.

```ts
// af-prelude-version: 2
function openDashboard(): BrowserPageInfo {
  return browser.open({
    url: "https://example.com",
    wait_until: "domcontentloaded",
    viewport_width: 1280,
    viewport_height: 800,
  });
}
```

### `browser.goto`

- **Signature**: `browser.goto(handle: string, url: string, opts?: BrowserGotoOpts): BrowserGotoResult` — [BrowserGotoOpts](types-reference.md#browsergotoopts), [BrowserGotoResult](types-reference.md#browsergotoresult)
- **Capability**: `net.browser` · **Execution**: blocking

Navigates an open browser page handle to `url` and waits according to `wait_until`.

```ts
// af-prelude-version: 2
function visitDocs(handle: string): string {
  const res = browser.goto(handle, "https://example.com/docs", { wait_until: "load" });
  return res.title || res.url;
}
```

### `browser.click`

- **Signature**: `browser.click(handle: string, selector: string, opts?: BrowserClickOpts): BrowserOKResult` — [BrowserClickOpts](types-reference.md#browserclickopts), [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Clicks the element matched by `selector` on an open page handle.

```ts
// af-prelude-version: 2
function submitLogin(handle: string): boolean {
  return browser.click(handle, "button[type='submit']", { click_count: 1 }).ok;
}
```

### `browser.fill`

- **Signature**: `browser.fill(handle: string, selector: string, value: string, opts?: BrowserActionOpts): BrowserOKResult` — [BrowserActionOpts](types-reference.md#browseractionopts), [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Clears an input or textarea matched by `selector` and fills it with `value`.

```ts
// af-prelude-version: 2
function fillQuery(handle: string, q: string): boolean {
  return browser.fill(handle, "input[name='q']", q, { timeout_ms: 5000 }).ok;
}
```

### `browser.type`

- **Signature**: `browser.type(handle: string, selector: string, text: string, opts?: BrowserTypeOpts): BrowserOKResult` — [BrowserTypeOpts](types-reference.md#browsertypeopts), [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Types `text` keystroke-by-keystroke into `selector` with optional `delay_ms`.

```ts
// af-prelude-version: 2
function typeCode(handle: string, code: string): boolean {
  return browser.type(handle, "#otp", code, { delay_ms: 25 }).ok;
}
```

### `browser.press`

- **Signature**: `browser.press(handle: string, selector: string, key: string, opts?: BrowserActionOpts): BrowserOKResult` — [BrowserActionOpts](types-reference.md#browseractionopts), [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Sends a keyboard key press (such as `"Enter"` or `"Escape"`) to the element matched by `selector`.

```ts
// af-prelude-version: 2
function pressEnter(handle: string): boolean {
  return browser.press(handle, "input[name='q']", "Enter").ok;
}
```

### `browser.wait_for`

- **Signature**: `browser.wait_for(handle: string, selector: string, opts?: BrowserWaitOpts): BrowserOKResult` — [BrowserWaitOpts](types-reference.md#browserwaitopts), [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Waits until `selector` reaches `opts.state` (`"visible"`, `"hidden"`, `"attached"`, or `"detached"`).

```ts
// af-prelude-version: 2
function waitForResults(handle: string): boolean {
  return browser.wait_for(handle, ".results-list", { state: "visible", timeout_ms: 10000 }).ok;
}
```

### `browser.content`

- **Signature**: `browser.content(handle: string, opts?: BrowserContentOpts): BrowserContentResult` — [BrowserContentOpts](types-reference.md#browsercontentopts), [BrowserContentResult](types-reference.md#browsercontentresult)
- **Capability**: `net.browser` · **Execution**: blocking

Extracts page content as `"text"`, `"html"`, `"markdown"`, or `"links"` (optionally saving non-link output to session scratch via `save_to`).

```ts
// af-prelude-version: 2
function extractMarkdown(handle: string): string {
  const res = browser.content(handle, { mode: "markdown", max_chars: 16000 });
  return res.markdown || "";
}
```

### `browser.screenshot`

- **Signature**: `browser.screenshot(handle: string, opts?: BrowserScreenshotOpts): BrowserScreenshotResult` — [BrowserScreenshotOpts](types-reference.md#browserscreenshotopts), [BrowserScreenshotResult](types-reference.md#browserscreenshotresult)
- **Capability**: `net.browser` · **Execution**: blocking

Captures a PNG or JPEG screenshot (auto-saved to session scratch when `files` is enabled, or returned as `data_base64` when requested).

```ts
// af-prelude-version: 2
function capturePage(handle: string): string | undefined {
  const shot = browser.screenshot(handle, { full_page: true, format: "png", save_to: "page.png" });
  return shot.handle;
}
```

### `browser.eval`

- **Signature**: `browser.eval<TResult = unknown>(handle: string, expression: string, arg?: unknown): { ok: boolean; value: TResult }`
- **Capability**: `net.browser` · **Execution**: blocking

Evaluates a JavaScript expression in the browser page context with an optional JSON-serializable `arg`, returning `{ ok: boolean, value: TResult }`.

```ts
// af-prelude-version: 2
function readPageHeading(handle: string): string {
  const res = browser.eval<string>(handle, "document.querySelector('h1')?.textContent || ''");
  return res.value;
}
```

### `browser.close`

- **Signature**: `browser.close(handle: string): BrowserOKResult` — [BrowserOKResult](types-reference.md#browserokresult)
- **Capability**: `net.browser` · **Execution**: blocking

Closes an open browser page handle and frees its browser context resources.

```ts
// af-prelude-version: 2
function closePage(handle: string): void {
  browser.close(handle);
}
```

## `files`

### `files.put`

- **Signature**: `files.put(project: string, path: string, content: FilePutContent, opts?: FilePutOpts): FileEntryResult` — [FilePutContent](types-reference.md#fileputcontent), [FilePutOpts](types-reference.md#fileputopts), [FileEntryResult](types-reference.md#fileentryresult)
- **Capability**: `files` · **Execution**: blocking

Writes non-empty UTF-8 text (empty `""` is rejected), base64 `data`, or an existing blob `handle` to `path` in `project`'s working tree.

```ts
// af-prelude-version: 2
function saveConfig(project: string): FileEntry {
  const res = files.put(project, "config.json", json.encode({ env: "prod" }), { mime: "application/json" });
  return res.entry;
}
```

### `files.meta`

- **Signature**: `files.meta(project: string, path: string): FileEntryResult` — [FileEntryResult](types-reference.md#fileentryresult)
- **Capability**: `files` · **Execution**: blocking

Reads file metadata (`size`, `mime`, `handle`, `revision`, `ts`) without loading file contents into the VM.

```ts
// af-prelude-version: 2
function getRevision(project: string, path: string): number {
  return files.meta(project, path).entry.revision;
}
```

### `files.read`

- **Signature**: `files.read(project: string, path: string, opts?: FileReadOpts): FileReadResult` — [FileReadOpts](types-reference.md#filereadopts), [FileReadResult](types-reference.md#filereadresult)
- **Capability**: `files` · **Execution**: blocking

Reads bounded UTF-8 text and line metadata (`start_line`, `end_line`, `total_lines`, `truncated`) alongside `entry`.

```ts
// af-prelude-version: 2
function readHead(project: string, path: string): string {
  const res = files.read(project, path, { start_line: 1, limit: 50 });
  return res.content;
}
```

### `files.grep`

- **Signature**: `files.grep(project: string, pattern: string, opts?: FileGrepOpts): FileGrepResult` — [FileGrepOpts](types-reference.md#filegrepopts), [FileGrepResult](types-reference.md#filegrepresult)
- **Capability**: `files` · **Execution**: blocking

Searches text or regex patterns across project files, returning matching lines and optional context lines.

```ts
// af-prelude-version: 2
function findTodos(project: string): FileGrepMatch[] {
  const res = files.grep(project, "TODO", { prefix: "src/", max_matches: 20 });
  return res.matches;
}
```

### `files.patch`

- **Signature**: `files.patch(project: string, path: string, patch: FilePatchInput, opts?: FilePatchOpts): FilePatchResult` — [FilePatchInput](types-reference.md#filepatchinput), [FilePatchOpts](types-reference.md#filepatchopts), [FilePatchResult](types-reference.md#filepatchresult)
- **Capability**: `files` · **Execution**: blocking

Applies exact search-and-replace edits to a project file with optional CAS `expected_revision` check.

```ts
// af-prelude-version: 2
function bumpVersion(project: string, rev: number): number {
  const res = files.patch(
    project,
    "VERSION",
    { old_text: "1.0.0", new_text: "1.0.1" },
    { expected_revision: rev },
  );
  return res.entry.revision;
}
```

### `files.list`

- **Signature**: `files.list(project: string, prefix?: string): FileListResult` — [FileListResult](types-reference.md#filelistresult)
- **Capability**: `files` · **Execution**: blocking

Lists file entries in `project` matching an optional path `prefix`.

```ts
// af-prelude-version: 2
function listSources(project: string): FileEntry[] {
  return files.list(project, "src/").entries;
}
```

### `files.projects`

- **Signature**: `files.projects(): string[]`
- **Capability**: `files` · **Execution**: blocking

Returns the list of project names visible in the caller's scope.

```ts
// af-prelude-version: 2
function listMyProjects(): string[] {
  return files.projects();
}
```

### `files.delete`

- **Signature**: `files.delete(project: string, path: string): { ok: boolean }`
- **Capability**: `files` · **Execution**: blocking

Deletes `path` from `project`'s working tree and returns `{ ok: boolean }`.

```ts
// af-prelude-version: 2
function removeTempFile(project: string): boolean {
  return files.delete(project, "tmp/scratch.txt").ok;
}
```

### `files.commit`

- **Signature**: `files.commit(project: string, opts?: FileCommitOpts): FileCommitResult` — [FileCommitOpts](types-reference.md#filecommitopts), [FileCommitResult](types-reference.md#filecommitresult)
- **Capability**: `files` · **Execution**: blocking

Creates an immutable versioned snapshot commit of `project`'s current working tree (distinct from `shell.run` working-tree write-back).

```ts
// af-prelude-version: 2
function snapshotRelease(project: string): string {
  const res = files.commit(project, { ref: "main", message: "release v1.0.1" });
  return res.commit.id;
}
```

### `files.checkout`

- **Signature**: `files.checkout(project: string, ref: string): FileCheckoutResult` — [FileCheckoutResult](types-reference.md#filecheckoutresult)
- **Capability**: `files` · **Execution**: blocking

Read-only resolution of a ref or commit ID to a `FileManifest` (`{ commit, files }`), granting blob handles without modifying `project`'s working tree.

```ts
// af-prelude-version: 2
function inspectMain(project: string): FileEntry[] {
  return files.checkout(project, "main").manifest.files;
}
```

## `files.scratch`

### `files.scratch.put`

- **Signature**: `files.scratch.put(name: string, content: FilePutContent, opts?: FilePutOpts): FileEntryResult` — [FilePutContent](types-reference.md#fileputcontent), [FilePutOpts](types-reference.md#fileputopts), [FileEntryResult](types-reference.md#fileentryresult)
- **Capability**: `files` · **Execution**: blocking

Writes a session-scoped scratch file (isolated to the current session, not committed to a project; empty `""` string content is rejected).

```ts
// af-prelude-version: 2
function writeScratchNote(text: string): string {
  return files.scratch.put("notes.md", text, { mime: "text/markdown" }).entry.handle;
}
```

### `files.scratch.meta`

- **Signature**: `files.scratch.meta(name: string): FileEntryResult` — [FileEntryResult](types-reference.md#fileentryresult)
- **Capability**: `files` · **Execution**: blocking

Reads metadata and blob handle for a session scratch file without loading its content.

```ts
// af-prelude-version: 2
function scratchSize(name: string): number {
  return files.scratch.meta(name).entry.size;
}
```

### `files.scratch.read`

- **Signature**: `files.scratch.read(name: string, opts?: FileReadOpts): FileReadResult` — [FileReadOpts](types-reference.md#filereadopts), [FileReadResult](types-reference.md#filereadresult)
- **Capability**: `files` · **Execution**: blocking

Reads bounded UTF-8 text and line metadata from a session scratch file.

```ts
// af-prelude-version: 2
function readScratch(name: string): string {
  return files.scratch.read(name, { start_line: 1, limit: 100 }).content;
}
```

### `files.scratch.grep`

- **Signature**: `files.scratch.grep(pattern: string, opts?: FileGrepOpts): FileGrepResult` — [FileGrepOpts](types-reference.md#filegrepopts), [FileGrepResult](types-reference.md#filegrepresult)
- **Capability**: `files` · **Execution**: blocking

Searches text or regex patterns across the session's scratch files.

```ts
// af-prelude-version: 2
function searchScratch(pattern: string): FileGrepMatch[] {
  return files.scratch.grep(pattern, { ignore_case: true }).matches;
}
```

### `files.scratch.patch`

- **Signature**: `files.scratch.patch(name: string, patch: FilePatchInput, opts?: FilePatchOpts): FilePatchResult` — [FilePatchInput](types-reference.md#filepatchinput), [FilePatchOpts](types-reference.md#filepatchopts), [FilePatchResult](types-reference.md#filepatchresult)
- **Capability**: `files` · **Execution**: blocking

Applies exact search-and-replace edits to a session scratch file with optional `expected_revision` check.

```ts
// af-prelude-version: 2
function updateScratch(name: string): number {
  return files.scratch.patch(name, { old_text: "DRAFT", new_text: "FINAL" }).entry.revision;
}
```

### `files.scratch.list`

- **Signature**: `files.scratch.list(): FileListResult` — [FileListResult](types-reference.md#filelistresult)
- **Capability**: `files` · **Execution**: blocking

Lists all scratch files belonging to the current session.

```ts
// af-prelude-version: 2
function listScratchNames(): string[] {
  return files.scratch.list().entries.map((e) => e.path);
}
```

## `user`

### `user.current`

- **Signature**: `user.current(): UserCurrent` — [UserCurrent](types-reference.md#usercurrent)
- **Capability**: `users` · **Execution**: blocking

Returns the active turn's user profile (`{ registered: true, id, display_name, identities }`) or `{ registered: false }`.

```ts
// af-prelude-version: 2
function greetingName(): string {
  const u = user.current();
  return u.registered && u.display_name ? u.display_name : "there";
}
```

### `user.usage`

- **Signature**: `user.usage(): UserUsage` — [UserUsage](types-reference.md#userusage)
- **Capability**: `users` · **Execution**: blocking

Returns token usage, call counts, and quota standing for the current turn's user, or `{ registered: false }`.

```ts
// af-prelude-version: 2
function remainingTokens(): number | undefined {
  const u = user.usage();
  return u.registered ? u.remaining : undefined;
}
```

### `user.has_credential`

- **Signature**: `user.has_credential(service: string): UserHasCredentialResult` — [UserHasCredentialResult](types-reference.md#userhascredentialresult)
- **Capability**: `users` · **Execution**: blocking

Checks whether the current user has a stored per-user credential for `service` without exposing the secret value.

```ts
// af-prelude-version: 2
function hasGitHubToken(): boolean {
  return user.has_credential("github").present;
}
```

### `user.get`

- **Signature**: `user.get(id: string): UserProfile` — [UserProfile](types-reference.md#userprofile)
- **Capability**: `users` (maintenance provenance only) · **Execution**: blocking

Reads a user profile by UUID. Only permitted during system or scheduler maintenance turns.

```ts
// af-prelude-version: 2
function lookupUserDisplay(uuid: string): string {
  const p = user.get(uuid);
  return p.display_name || p.id;
}
```

### `user.list`

- **Signature**: `user.list(): UserProfile[] | null` — [UserProfile](types-reference.md#userprofile)
- **Capability**: `users` (maintenance provenance only) · **Execution**: blocking

Lists registered user profiles. Only permitted during system or scheduler maintenance turns.

```ts
// af-prelude-version: 2
function countRegisteredUsers(): number {
  return (user.list() || []).length;
}
```

## `runtime`

### `runtime.triggers`

- **Signature**: `runtime.triggers(): RuntimeTriggersResult` — [RuntimeTriggersResult](types-reference.md#runtimetriggersresult)
- **Capability**: none · **Execution**: inline

Returns the deployment's boot-snapshotted `triggers` declarations (available in both agent loops and `gateway.route` scripts).

```ts
// af-prelude-version: 2
function listCronTriggers(): TriggerSpec[] {
  return runtime.triggers().triggers.filter((tr) => tr.kind === "cron");
}
```

## `credential`

### `credential.get`

- **Signature**: `credential.get(name: string): CredentialResult` — [CredentialResult](types-reference.md#credentialresult)
- **Capability**: agent `credentials` allow-list · **Execution**: blocking

Reads an engine-wide credential explicitly granted in the agent's `credentials` allow-list. Prefer host-injected `auth: { service }` on `http.request` or `mail.*` whenever the script does not need the raw secret string.

```ts
// af-prelude-version: 2
function readApiKey(): string {
  return credential.get("external_api_key").value;
}
```

## `json`

### `json.encode`

- **Signature**: `json.encode(value: unknown): string`
- **Capability**: none · **Execution**: pure JS

Serializes a JS value to JSON string. Throws `TypeError` when `JSON.stringify` would return `undefined` (for example on functions or `undefined`).

```ts
// af-prelude-version: 2
function formatPayload(data: Record<string, unknown>): string {
  return json.encode(data);
}
```

### `json.decode`

- **Signature**: `json.decode<T = unknown>(text: string): T`
- **Capability**: none · **Execution**: pure JS

Parses JSON text into a JS value. Throws `TypeError` on non-string input or `SyntaxError` on malformed JSON.

```ts
// af-prelude-version: 2
function parseConfig(raw: string): { enabled: boolean } {
  return json.decode<{ enabled: boolean }>(raw);
}
```

## `af`

### `af.version`

- **Signature**: `af.version: 2`
- **Capability**: none · **Execution**: constant

Read-only prelude version number (`2`). Useful for runtime assertions in shared support chunks.

```ts
// af-prelude-version: 2
function assertPreludeV2(): void {
  if (af.version !== 2) {
    throw new Error("Expected Prelude v2");
  }
}
```

### `af.op`

- **Signature**: `af.op<T = unknown>(req: { type: string; [key: string]: unknown }): T`
- **Capability**: varies by op · **Execution**: low-level host bridge

Low-level Go host operation bridge underlying the high-level Prelude namespaces (`req` must carry `{ type: string, ... }`). Yields to Go and throws `Error` unwrapped from the host response if `ok` is false. Prefer the typed namespace helpers unless calling a custom or internal op.

```ts
// af-prelude-version: 2
function pingHostInfo(): AgentInfo {
  return af.op<AgentInfo>({ type: "agent.info" });
}
```

## Router Globals

These globals are only available in `gateway.route` routing scripts ([RouterGlobals](types-reference.md#routerglobals)), not inside agent loops.

### `router.state.get`

- **Signature**: `router.state.get<T = unknown>(key: string): T | null` — [RouterState](types-reference.md#routerstate)
- **Capability**: none · **Execution**: router-only

Reads a durable deployment-wide routing state key (returns `null` when absent).

```ts
// af-prelude-version: 2
function lastRoutedAgent(chatKey: string): string | null {
  return router.state.get<string>("route:" + chatKey);
}
```

### `router.state.set`

- **Signature**: `router.state.set(key: string, value: unknown, opts?: { ttl_seconds?: number }): boolean` — [RouterState](types-reference.md#routerstate)
- **Capability**: none · **Execution**: router-only

Stores a JSON-encodable routing value (keys up to 128 chars, values up to 64 KiB; `null` and `undefined` are rejected; `opts.ttl_seconds` defaults to 30 days, `0` = permanent, negative errors).

```ts
// af-prelude-version: 2
function rememberRoute(chatKey: string, agentName: string): boolean {
  return router.state.set("route:" + chatKey, agentName, { ttl_seconds: 86400 });
}
```

### `router.state.delete`

- **Signature**: `router.state.delete(key: string): boolean` — [RouterState](types-reference.md#routerstate)
- **Capability**: none · **Execution**: router-only

Deletes a key from the durable router state store.

```ts
// af-prelude-version: 2
function resetRoute(chatKey: string): boolean {
  return router.state.delete("route:" + chatKey);
}
```

### `router.state.list`

- **Signature**: `router.state.list(prefix?: string): Record<string, unknown>` — [RouterState](types-reference.md#routerstate)
- **Capability**: none · **Execution**: router-only

Lists stored router state keys matching an optional `prefix`.

```ts
// af-prelude-version: 2
function allChatRoutes(): Record<string, unknown> {
  return router.state.list("route:");
}
```

### `router: session.inbox & deliver`

- **Signature**: `session.inbox(): RouterInboxItem` & `af.op({ type: "deliver", ... }: RouterDeliverOp)` — [RouterInboxItem](types-reference.md#routerinboxitem), [RouterDeliverOp](types-reference.md#routerdeliverop)
- **Capability**: none · **Execution**: router-only

In a `gateway.route` handler loop, `session.inbox()` yields `{ agent, message }` and `af.op({ type: "deliver", agent, key, message, kind?, identity_group? })` routes the message to a target session key (`kind: "ephemeral"` creates a one-turn session and cannot be combined with `identity_group`).

```ts
// af-prelude-version: 2
function routeLoop(): void {
  while (true) {
    const item = session.inbox();
    const key = (item.message.channel || "cli") + ":" + item.message.from;
    af.op({ type: "deliver", agent: item.agent, key, message: item.message });
  }
}
```

## Support Chunk Hooks

Support chunks (`support:` / `plugin:`) run inside the agent VM and can define or override these global hook functions.

### `token_budget`

- **Signature**: `token_budget(messages: ChatMessage[], budget?: number): ChatMessage[]` — [ChatMessage](types-reference.md#chatmessage)
- **Capability**: none · **Execution**: support chunk helper

Builtin support chunk helper (`plugin:token_budget`) that trims conversation history to fit `budget` tokens (default `6000`).

```ts
// af-prelude-version: 2
function trimHistory(history: ChatMessage[]): ChatMessage[] {
  const budget = agent.info().history_budget;
  return token_budget(history, budget);
}
```

### `memory_routing_table`

- **Signature**: `memory_routing_table(record?: MemoryRecord | null): MemoryRouteTarget[]` — [MemoryRecord](types-reference.md#memoryrecord), [MemoryRouteTarget](types-reference.md#memoryroutetarget)
- **Capability**: none · **Execution**: support chunk hook (`plugin:routing_table`)

Maps an incoming `MemoryRecord` passed to `memory.write()` into one or more concrete `{ store, key, value, ttl? }` targets.

```ts
// af-prelude-version: 2
function memory_routing_table(record?: MemoryRecord | null): MemoryRouteTarget[] {
  if (!record) return [];
  if (record.type === "fact") {
    const key = typeof record.key === "string" && record.key ? record.key : String(os.time());
    return [{ store: "facts", key, value: { text: typeof record.text === "string" ? record.text : "" } }];
  }
  if (record.type === "turn") {
    return [{ store: "dialogue", key: "turn:" + (record.id || String(os.time())), value: record }];
  }
  return "targets" in record && Array.isArray(record.targets) ? record.targets : [];
}
```

### `memory_recall_handler`

- **Signature**: `memory_recall_handler(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery), [MemoryRecallOpts](types-reference.md#memoryrecallopts), [StoreRecord](types-reference.md#storerecord)
- **Capability**: `memory` · **Execution**: support chunk hook (`plugin:recency`)

Default recall handler invoked by `memory.recall()` when using recency/text recall profiles.

```ts
// af-prelude-version: 2
function memory_recall_handler(query?: MemoryRecallQuery | null): StoreRecord[] {
  const q = query || {};
  return store.query(q.store, { kind: q.kind || "text", text: q.text || q.q || "", k: q.k || 8 }).records || [];
}
```

### `memory_semantic_recall_handler`

- **Signature**: `memory_semantic_recall_handler(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery), [MemoryRecallOpts](types-reference.md#memoryrecallopts), [StoreRecord](types-reference.md#storerecord)
- **Capability**: `memory` + `llm.chat` · **Execution**: support chunk hook (`plugin:semantic`)

Embedding + optional rerank recall handler invoked by `memory.recall()` for semantic memory profiles.

```ts
// af-prelude-version: 2
function memory_semantic_recall_handler(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[] {
  const q = query || {};
  const text = q.text || q.q || "";
  if (!text) return [];
  const vec = llm.embed(text, { model: opts?.model, task: "retrieval.query" }).vectors[0];
  return store.query(q.store, { kind: "vector", vector: vec, k: q.k || 6 }).records || [];
}
```
