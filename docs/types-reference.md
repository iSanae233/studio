# Types

Start with the value you have. Each entry lists its fields, an example and the operations that use it. Search for a type by name, including in the Chinese edition.

| When you’re working with… | Look up |
| --- | --- |
| Incoming text or a model prompt | [`Message`](#message) · [`ChatMessage`](#chatmessage) |
| Tools and turn results | [`ToolSpec`](#toolspec) · [`LoopOptions`](loops-reference.md#chat-and-turn-options) · [`TurnResult`](loops-reference.md#turn-failures) |
| Saved dialogue or files | [`TurnRecord`](#turnrecord) · [`FileEntry`](#fileentry) |
| Running a command | [`ShellJobOpts`](#shelljobopts) · [`ExecResult`](#execresult) · [`SandboxJob`](#sandboxjob) |

Open the declarations for [Prelude](ts/af.d.ts), [tools](ts/standard_tools.d.ts) or [loops](ts/standard_loops.d.ts). For call signatures and required capabilities, use [Operations](ops-reference.md).

## Shared Primitives

### `AuthRef`

References a host-injected stored credential service name without exposing the secret value inside the JS VM. Used by [`http.request`](ops-reference.md#httprequest), [`mail.imap_fetch`](ops-reference.md#mailimapfetch), and [`mail.smtp_send`](ops-reference.md#mailsmtpsend).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `service` | `string` | Yes | Credential service name stored on the host (resolved by Go; never exposed to JS). |

```ts
// af-prelude-version: 2
const auth: AuthRef = { service: "github" };
const res = http.get("https://api.github.com/user", { auth });
```

### `MediaPart`

Descriptor for a text or media attachment (`"text"`, `"image"`, `"audio"`, `"video"`, `"file"`). Inbound channel attachments carry blob `handle`s (`"media:<sha256>"`) so raw bytes stay outside the JS VM until resolved at provider/channel boundaries in [`session.send`](ops-reference.md#sessionsend), [`llm.chat`](ops-reference.md#llmchat), or [`llm.embed`](ops-reference.md#llmembed).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"text" \| "image" \| "audio" \| "video" \| "file" \| string` | Yes | Part kind: `"text"`, `"image"`, `"audio"`, `"video"`, `"file"`, or provider-specific string. |
| `text` | `string` | No | Text content when `type` is `"text"`. |
| `mime` | `string` | No | MIME type (e.g. `"image/png"`, `"audio/wav"`, `"application/pdf"`). |
| `handle` | `string` | No | Content-addressed blob handle (`"media:<sha256>"`); resolved to bytes at provider/channel boundaries. |
| `url` | `string` | No | Remote URL or provider file URI (e.g. `mm_file://...`, `ms://...`). |
| `data` | `string` | No | Base64-encoded inline payload. |
| `name` | `string` | No | Optional filename shown to models or channels. |
| `size` | `number` | No | Byte length of the media payload when known. |

```ts
// af-prelude-version: 2
const imgPart: MediaPart = {
  type: "image",
  mime: "image/png",
  handle: "media:abc123",
  name: "chart.png",
};
```

### `ScratchSaveInfo`

Metadata returned when [`http.request`](ops-reference.md#httprequest), [`browser.content`](ops-reference.md#browsercontent), or [`browser.screenshot`](ops-reference.md#browserscreenshot) saves output to a session scratch file via `save_to`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Scratch file name in the current session. |
| `handle` | `string` | Yes | Content-addressed blob handle (`"media:<sha256>"`). |
| `size` | `number` | Yes | Saved byte count. |
| `truncated` | `boolean` | No | `true` if the saved output hit a size cap and was truncated. |

```ts
// af-prelude-version: 2
function logSaved(info?: ScratchSaveInfo): void {
  if (info) {
    log.info("saved " + info.name + " (" + info.size + " bytes) at " + info.handle);
  }
}
```

### `HTTPRequest`

Request descriptor passed to [`http.request`](ops-reference.md#httprequest) (and via `Omit` to [`http.get`](ops-reference.md#httpget) / [`http.post`](ops-reference.md#httppost)). `json` takes precedence over `body` and sets `Content-Type: application/json`; `timeout` is in seconds (default 30, max 120).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `method` | `string` | No | HTTP method (defaults to `"GET"`). |
| `url` | `string` | Yes | Target URL (must satisfy unified `net` ACL policy). |
| `headers` | `Record<string, string>` | No | Extra request headers (`Record<string, string>`). |
| `query` | `Record<string, string>` | No | Query-string parameters (`Record<string, string>`). |
| `body` | `string` | No | Raw request body string. |
| `json` | `Record<string, unknown>` | No | JSON object body (`Record<string, unknown>`); takes precedence over `body` and sets `Content-Type: application/json`. |
| `auth` | `AuthRef` | No | Stored host credential reference (`AuthRef`) injected at request time. |
| `timeout` | `number` | No | Request timeout in **seconds** (default `30`, clamped max `120`). |
| `save_to` | `string` | No | Save response body to a session scratch file of this name. |
| `idempotency_key` | `string` | No | Durable idempotency key for side-effecting HTTP calls. |

```ts
// af-prelude-version: 2
const req: HTTPRequest = {
  method: "POST",
  url: "https://api.example.com/v1/items",
  headers: { Accept: "application/json" },
  query: { dry_run: "false" },
  json: { name: "widget" },
  auth: { service: "example_api" },
  timeout: 20,
  idempotency_key: "create-widget-1",
};
```

### `HTTPResponse`

Response object returned by [`http.request`](ops-reference.md#httprequest), [`http.get`](ops-reference.md#httpget), and [`http.post`](ops-reference.md#httppost), including status, headers, body, truncation flag, and optional scratch `saved` metadata (`ok` is `true` for any HTTP status including 4xx/5xx; transport or ACL errors throw).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` whenever an HTTP response was received (including 4xx/5xx); transport, ACL, or timeout errors throw. |
| `status` | `number` | Yes | HTTP status code (e.g. `200`, `404`, `500`). |
| `headers` | `Record<string, string>` | Yes | Response headers (`Record<string, string>`). |
| `body` | `string` | Yes | Response body text (capped at 10 MiB). |
| `truncated` | `boolean` | No | `true` if `body` exceeded the 10 MiB cap and was truncated. |
| `saved` | `ScratchSaveInfo` | No | Metadata when `save_to` wrote the body to session scratch (`ScratchSaveInfo`). |
| `save_error` | `string` | No | Error message if `save_to` failed (request itself still returns). |

```ts
// af-prelude-version: 2
function parseJsonResponse(res: HTTPResponse): unknown {
  if (res.status < 200 || res.status >= 300) throw new Error("HTTP " + res.status);
  return json.decode(res.body);
}
```

## Safety Script Filters

Safety script filters (`safety.script_filters`) execute in a bare pure-ES QuickJS-NG VM **without** the Sandclave prelude (`session`, `llm`, `http`, `log`, `json` do not exist there).

### `SafetyIngressInput`

Input object passed to an ingress safety filter `ingress(input)` hook containing the inbound `message`, `source`, `session_id`, and `annotations`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `string` | Yes | Inbound message text to inspect. |
| `source` | `"channel" \| "agent" \| "scheduler" \| "system" \| string` | Yes | Turn origin (`"channel"`, `"agent"`, `"scheduler"`, `"system"`). |
| `session_id` | `string` | Yes | Target session ID. |
| `annotations` | `Record<string, string>` | Yes | String annotations from prior filters (e.g. `source-attribution`, `signal-gate`, `steady-directive`, `support-offer`, `affect-guard`). |

```ts
function inspectIngress(input: SafetyIngressInput): string {
  return "[" + input.source + "] " + input.message;
}
```

### `SafetyIngressResult`

Return value of an ingress safety filter hook: rewrite `text`, `drop` / `skip` the turn with a `refusal`, `redirect` / `model` override, attach `directives`, or add `annotations`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | No | Rewritten inbound message text. |
| `drop` | `boolean` | No | If `true`, block the turn (coerces non-bool truthy values). |
| `skip` | `boolean` | No | Defaults to `drop` when omitted (`{ drop: true }` implies `skip: true`). |
| `refusal` | `string` | No | Refusal message returned when dropped. |
| `reason` | `string` | No | Audit reason recorded in logs/traces. |
| `redirect` | `string` | No | Override model alias for this turn (takes precedence over `model`; ignored when dropped). |
| `model` | `string` | No | Fallback model override when `redirect` is unset. |
| `directive` | `string` | No | Single system directive appended to the turn (prepended before `directives`). |
| `directives` | `string[]` | No | Additional system directives appended in order (whitespace-only entries skipped). |
| `annotations` | `Record<string, string \| number \| boolean>` | No | Annotations merged onto the turn (primitive values converted to strings; objects/nulls ignored). |

```ts
function blockBannedWord(input: SafetyIngressInput): SafetyIngressResult {
  if (input.message.indexOf("FORBIDDEN") >= 0) {
    return { drop: true, skip: true, refusal: "Blocked by policy.", reason: "forbidden_term" };
  }
  return { text: input.message, annotations: { checked: true } };
}
```

### `SafetyEgressInput`

Input object passed to an egress safety filter `egress(input)` hook containing outbound `text`, `source`, `session_id`, and `annotations`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | Yes | Outbound reply text to inspect. |
| `source` | `string` | Yes | Origin source identifier. |
| `session_id` | `string` | Yes | Session ID emitting the reply. |
| `annotations` | `Record<string, string>` | Yes | String annotations from ingress and prior egress filters. |

```ts
function readEgressText(input: SafetyEgressInput): string {
  return input.text.trim();
}
```

### `SafetyEgressResult`

Return value of an egress safety filter hook: rewrite `text`, or `drop` the outbound reply with an optional `fallback` and `reason`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | No | Rewritten outbound reply text. |
| `drop` | `boolean` | No | If `true`, suppress the outbound reply. |
| `fallback` | `string` | No | Replacement text sent when `drop` is `true`. |
| `reason` | `string` | No | Audit reason recorded for egress suppression or rewrite. |
| `annotations` | `Record<string, string \| number \| boolean>` | No | Annotations merged onto the egress record (primitives converted to strings). |

```ts
function redactToken(input: SafetyEgressInput): SafetyEgressResult {
  if (input.text.indexOf("sk-") >= 0) {
    return { drop: true, fallback: "Response redacted.", reason: "secret_leak" };
  }
  return { text: input.text };
}
```

### `SafetyIngressHook`

Function signature for a `safety.script_filters` ingress hook exported as `ingress(input)`.

| Member | Signature | Description |
| --- | --- | --- |
| `ingress` | `(input: SafetyIngressInput) => SafetyIngressResult \| null \| undefined \| void` | Inspects inbound turn and optionally rewrites, drops, redirects, or annotates it. |

```ts
const ingress: SafetyIngressHook = (input) => {
  if (!input.message) return { drop: true, reason: "empty" };
  return { text: input.message.trim() };
};
```

### `SafetyEgressHook`

Function signature for a `safety.script_filters` egress hook exported as `egress(input)`.

| Member | Signature | Description |
| --- | --- | --- |
| `egress` | `(input: SafetyEgressInput) => SafetyEgressResult \| null \| undefined \| void` | Inspects outbound reply and optionally rewrites, drops with fallback, or annotates it. |

```ts
const egress: SafetyEgressHook = (input) => {
  return { text: input.text, annotations: { sanitized: true } };
};
```

## Session, Messages & LLM

### `Provenance`

Origin metadata on a [`Message`](types-reference.md#message), identifying `kind` (`"channel"`, `"agent"`, `"scheduler"`, `"system"`, `"timer"`, `"shell"`), `principal`, optional `user_uuid`, `membership_uuid`, and `request_id` (used by [`agent.reply`](ops-reference.md#agentreply)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `"channel" \| "agent" \| "scheduler" \| "system" \| "timer" \| "shell" \| "studio" \| string` | Yes | Core-assigned origin: `"channel"`, `"agent"`, `"scheduler"`, `"timer"`, `"shell"`, `"system"`, or `"studio"`. |
| `principal` | `string` | Yes | Authenticated principal string (e.g. `"agent:planner"`, `"trigger:<name>"`, `"session:<id>"`). |
| `parent` | `string` | No | Parent session ID when spawned or lifecycle-notified. |
| `user_uuid` | `string` | No | Resolved tenant user UUID (`""` when unlinked; absent when unstamped). |
| `membership_uuid` | `string` | No | Validated group-membership UUID isolating files/memory per `(user, group)`. |
| `request_id` | `string` | No | Correlation ID for `agent.request` / `agent.reply`. |

```ts
// af-prelude-version: 2
function isMaintenanceTurn(p?: Provenance): boolean {
  return p?.kind === "system" || p?.kind === "scheduler";
}
```

### `Message`

Mailbox item returned by [`session.inbox`](ops-reference.md#sessioninbox) and [`agent.request`](ops-reference.md#agentrequest), carrying `id`, `type`, `from`, optional `text`, `channel`, `reply_to`, `payload`, `attachments`, and `provenance`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Unique message identifier. |
| `type` | `"user" \| "timer" \| "agent" \| "shell.result" \| "cron" \| "confirm.decision" \| "boot" \| "system" \| string` | Yes | Envelope kind: `"user"`, `"timer"`, `"agent"`, `"shell.result"`, `"cron"`, `"confirm.decision"`, `"system"`, or `"boot"`. |
| `from` | `string` | Yes | Core-stamped sender (e.g. `"telegram:123"`, `"agent:lead"`, `"system:shell"`). |
| `to` | `string` | No | Optional target address. |
| `text` | `string` | No | Primary text body when present. |
| `channel` | `string` | No | Channel name for channel-originated turns. |
| `reply_to` | `string` | No | Channel reply target used by `session.send()`. |
| `origin_owner` | `string` | No | Owning session key for relayed/originating turns. |
| `payload` | `Record<string, unknown>` | No | Type/channel metadata: `{ timer_id }` (`timer`), `SandboxJob` (`shell.result`), `{ event: "agent.died", session_id, agent, reason }` (`system`), OpenAI `chatapi` metadata, or channel fields (`chat_id`, `scene`, `mentioned`, `identity_id`, `registered`, `trust`, `native_from`, etc.). |
| `attachments` | `MediaPart[]` | No | Inbound `MediaPart[]` carrying blob handles (raw bytes stay outside JS). |
| `provenance` | `Provenance` | No | Core-assigned `Provenance` (never loop-controlled). |
| `ts` | `number` | No | Unix timestamp in seconds. |

```ts
// af-prelude-version: 2
function summarizeMessage(msg: Message): string {
  return msg.type + " from " + msg.from + ": " + (msg.text || "");
}
```

### `UserTextMessage`

Narrowed inbound user-text message (`Message & { type: "user"; text: string }`) for opt-in type guards.

```ts
// af-prelude-version: 2
function isUserText(msg: Message): msg is UserTextMessage {
  return msg.type === "user" && typeof msg.text === "string" && msg.text.length > 0;
}
```

### `AgentRequestMessage`

Narrowed inbound agent-request message (`Message & { type: "agent"; provenance: Provenance & { kind: "agent"; request_id: string }; payload: Record<string, unknown> }`).

```ts
// af-prelude-version: 2
function isAgentReq(msg: Message): msg is AgentRequestMessage {
  return msg.type === "agent" && typeof msg.provenance?.request_id === "string" && !!msg.payload;
}
```

### `ShellResultMessage`

Narrowed inbound background-shell completion event (`Message & { type: "shell.result"; payload: SandboxJob }`).

```ts
// af-prelude-version: 2
function isShellResult(msg: Message): msg is ShellResultMessage {
  return msg.type === "shell.result" && typeof msg.payload?.id === "string";
}
```

### `SessionSendOpts`

Optional settings for [`session.send`](ops-reference.md#sessionsend) and [`session.push`](ops-reference.md#sessionpush), carrying `attachments` (`MediaPart[]`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `attachments` | `MediaPart[]` | No | `MediaPart[]` attachments (handles, URLs, or base64) resolved at channel egress. |

```ts
// af-prelude-version: 2
const sendOpts: SessionSendOpts = {
  attachments: [{ type: "image", mime: "image/png", handle: "media:1234", name: "plot.png" }],
};
session.send("Attached plot.", sendOpts);
```

### `ChatMessage`

One turn in a model conversation passed to [`llm.chat`](ops-reference.md#llmchat), [`llm.stream`](ops-reference.md#llmstream), [`llm.forward`](ops-reference.md#llmforward), or [`token_budget`](ops-reference.md#tokenbudget). Supports plain `content`, multimodal `parts`, `tool_calls`, `tool_call_id`/`tool_result`, and `thinking_blocks`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `role` | `"system" \| "developer" \| "user" \| "assistant" \| "tool"` | Yes | Message role: `"system"`, `"developer"`, `"user"`, `"assistant"`, or `"tool"`. |
| `content` | `string` | No | Plain-text message content. |
| `parts` | `MediaPart[]` | No | Multimodal `MediaPart[]` array (alternative to `content`). |
| `tool_calls` | `ToolCallSpec[]` | No | Assistant tool-call requests (`ToolCallSpec[]`). |
| `tool_call_id` | `string` | No | Matching tool-call ID on `"tool"` role turns. |
| `tool_result` | `unknown` | No | Structured tool result value on `"tool"` turns. |
| `thinking_blocks` | `Array<Record<string, unknown>>` | No | Raw provider thinking/reasoning blocks replayed verbatim on Anthropic/Responses/Gemini continuations. |

```ts
// af-prelude-version: 2
const history: ChatMessage[] = [
  { role: "system", content: "You are concise." },
  { role: "user", parts: [{ type: "text", text: "Summarize this." }] },
];
```

### `ToolCallSpec`

Represents a model-requested tool invocation on [`ChatResponse`](types-reference.md#chatresponse) or [`ReplySpec`](types-reference.md#replyspec), carrying `id`, `name`, decoded `args`, and raw `arguments` JSON text.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | No | Provider-assigned tool-call identifier. |
| `name` | `string` | Yes | Tool name to execute. |
| `args` | `Record<string, unknown>` | No | Decoded argument object (may be `null` on `llm.chat` / `llm.stream` if empty). |
| `arguments` | `string` | No | Raw JSON argument string from the model; preferred by `session.reply` over `args` unless cleared. |

```ts
// af-prelude-version: 2
function dispatchToolCall(call: ToolCallSpec): unknown {
  return tools.run(call.name, call.args || {});
}
```

### `Usage`

Token accounting object (`input`, `output`, optional `cached`, `cache_write`, `reasoning`) returned by [`llm.chat`](ops-reference.md#llmchat), [`llm.embed`](ops-reference.md#llmembed), and [`llm.decide`](ops-reference.md#llmdecide).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `input` | `number` | Yes | Prompt/input token count. |
| `output` | `number` | Yes | Completion/output token count. |
| `cached` | `number` | No | Cached prompt tokens read (when reported). |
| `cache_write` | `number` | No | Prompt cache creation tokens (when reported). |
| `reasoning` | `number` | No | Reasoning/thinking token count (when reported). |

```ts
// af-prelude-version: 2
function totalTokens(u: Usage): number {
  return u.input + u.output + (u.reasoning || 0);
}
```

### `ChatResponse`

Response returned by [`llm.chat`](ops-reference.md#llmchat) and [`llm.forward`](ops-reference.md#llmforward), containing `text`, `thinking`, `thinking_blocks`, `tool_calls`, `finish_reason`, `usage`, and optional `media`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | Yes | Assistant response text. |
| `thinking` | `string` | Yes | Human-readable reasoning text (`""` when absent). |
| `thinking_blocks` | `Array<Record<string, unknown>> \| null` | No | Raw provider reasoning blocks (`thinking`/`redacted_thinking`, `reasoning`, or `thought`), or `null`. |
| `tool_calls` | `ToolCallSpec[] \| null` | No | Requested tool calls (`ToolCallSpec[]`), or `null`. |
| `finish_reason` | `"stop" \| "length" \| "tool_calls" \| "content_filter" \| string` | Yes | Stop reason: `"stop"`, `"length"`, `"tool_calls"`, `"content_filter"`, etc. |
| `usage` | `Usage` | Yes | Token accounting (`Usage`). |
| `media` | `MediaPart[]` | No | Generated output media parts when returned by the provider. |

```ts
// af-prelude-version: 2
function handleChatResponse(res: ChatResponse): void {
  if (res.tool_calls && res.tool_calls.length > 0) {
    log.info("model requested " + res.tool_calls.length + " tool calls");
  }
  session.reply({ ...res, tool_calls: res.tool_calls ?? undefined });
}
```

### `ReplySpec`

Structured reply payload accepted by [`session.reply`](ops-reference.md#sessionreply). Both `reasoning` and its alias `thinking` are supported. When forwarding a [`ChatResponse`](types-reference.md#chatresponse), convert null `tool_calls` to undefined.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | No | Final assistant reply text. |
| `tool_calls` | `ToolCallSpec[]` | No | Tool calls forwarded to OpenAI-compatible clients. |
| `finish_reason` | `"stop" \| "length" \| "tool_calls" \| "content_filter" \| string` | No | Completion finish reason (`"stop"`, `"tool_calls"`, `"length"`, `"content_filter"`). |
| `usage` | `Usage` | No | Token usage metadata (`Usage`). |
| `reasoning` | `string` | No | Reasoning text exposed to clients when configured. |
| `thinking` | `string` | No | Alias for `reasoning` (lets `llm.chat` / `llm.forward` results pass directly). |

```ts
// af-prelude-version: 2
const reply: ReplySpec = {
  text: "Done.",
  finish_reason: "stop",
  usage: { input: 10, output: 5 },
};
session.reply(reply);
```

### `StreamEvent`

Raw frame emitted by the internal `llm.stream.next` op. Prefer [`llm.stream`](ops-reference.md#llmstream), which yields `string` text deltas directly.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `delta` | `string` | No | Text chunk emitted during streaming. |
| `done` | `boolean` | No | `true` on the final frame. |
| `usage` | `Usage` | No | Final `Usage` summary on completion. |
| `tool_calls` | `ToolCallSpec[]` | No | Accumulated `ToolCallSpec[]` or `null` when absent. |
| `thinking` | `string` | No | Reasoning text when emitted. |
| `thinking_blocks` | `Array<Record<string, unknown>>` | No | Raw provider reasoning blocks or `null` when absent. |
| `finish_reason` | `string` | No | Final stop reason. |
| `error` | `string` | No | Error string if stream failed, or `null`. |
| `media` | `MediaPart[]` | No | Generated output `MediaPart[]` when present. |

```ts
// af-prelude-version: 2
function formatFrame(ev: StreamEvent): string {
  return ev.error ? "ERROR: " + ev.error : (ev.delta || "");
}
```

### `LLMStream`

ES6 `IterableIterator<string>` with `.close()` returned by [`llm.stream`](ops-reference.md#llmstream). Breaking out of `for...of` closes the stream automatically.

| Member | Signature | Description |
| --- | --- | --- |
| `[Symbol.iterator]` | `() => IterableIterator<string>` | Allows `for (const delta of llm.stream(...))` iteration over text deltas. |
| `next` | `() => IteratorResult<string>` | Pulls the next streamed text delta string. |
| `close` | `() => void` | Closes the underlying Go stream early (also triggered by `break` via `return()`). |

```ts
// af-prelude-version: 2
function firstChunk(messages: ChatMessage[]): string {
  const stream: LLMStream = llm.stream(messages);
  for (const delta of stream) {
    stream.close();
    return delta;
  }
  return "";
}
```

### `ToolSpec`

OpenAI-style function tool schema (`{ type: "function", function: { name, description, parameters } }`) returned by [`tools.list`](ops-reference.md#toolslist) and accepted by [`llm.chat`](ops-reference.md#llmchat).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"function"` | Yes | Always `"function"`. |
| `function` | `{ name: string; description: string; parameters: Record<string, unknown>; }` | Yes | Nested tool descriptor `{ name, description, parameters }` (where `parameters` is a JSON Schema object). |

```ts
// af-prelude-version: 2
const weatherTool: ToolSpec = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get current weather for a city",
    parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  },
};
```

### `FlatToolSpec`

Shorthand flat tool schema (`{ name, description?, parameters? }`) accepted by [`llm.chat`](ops-reference.md#llmchat), [`llm.forward`](ops-reference.md#llmforward), and present on [`OpenAIRequest`](types-reference.md#openairequest).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Tool name. |
| `description` | `string` | No | Tool description shown to the model. |
| `parameters` | `Record<string, unknown>` | No | JSON Schema object describing arguments. |

```ts
// af-prelude-version: 2
const pingTool: FlatToolSpec = {
  name: "ping",
  description: "Health check",
  parameters: { type: "object", properties: {} },
};
```

### `LLMToolSpec`

Union of [`ToolSpec`](types-reference.md#toolspec) and [`FlatToolSpec`](types-reference.md#flattoolspec) accepted in `opts.tools` of [`llm.chat`](ops-reference.md#llmchat) and [`llm.forward`](ops-reference.md#llmforward).

| Variant | Shape | Description |
| --- | --- | --- |
| `ToolSpec` | `{ type: "function", function: { name, description, parameters } }` | OpenAI-wrapped shape returned by `tools.list()`. |
| `FlatToolSpec` | `{ name, description?, parameters? }` | Flat tool definition accepted directly by `llm.chat` / `llm.forward`. |

```ts
// af-prelude-version: 2
const defs: LLMToolSpec[] = [
  { name: "echo", description: "Echo text", parameters: { type: "object", properties: { text: { type: "string" } } } },
];
```

### `ToolDefSpec`

Argument to [`tool.def`](ops-reference.md#tooldef) for declaring a script-implemented tool. Note that `ToolDefSpec` uses `params` (unlike `ToolSpec`/`FlatToolSpec`, which use `parameters`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Tool name registered into `tools.list()` / `tools.run()`. |
| `description` | `string` | No | Tool description (overridable via `tools.policy.overrides`). |
| `params` | `Record<string, unknown>` | No | JSON Schema for parameters (note: `tool.def` uses `params`, whereas `ToolSpec` uses `parameters`). |
| `handler` | `handler(args: Record<string, unknown>): unknown` | Yes | Synchronous JS function `(args: Record<string, unknown>) => unknown` invoked by `tools.run()`. |

```ts
// af-prelude-version: 2
const spec: ToolDefSpec = {
  name: "script:upper",
  description: "Uppercase a string",
  params: { type: "object", properties: { s: { type: "string" } }, required: ["s"] },
  handler(args) {
    return String(args.s || "").toUpperCase();
  },
};
tool.def(spec);
```

### `ToolDefFactory`

Dynamic tool factory `(info: AgentInfo) => ToolDefSpec | ToolDefSpec[] | null | undefined` evaluated per turn inside `tools.list()` (or lazily on `tools.run()`). Return `null` or `undefined` to omit the tool for the current turn/tenant.

```ts
// af-prelude-version: 2
const shellFactory: ToolDefFactory = (info) => {
  if (!info.shell) return null;
  return {
    name: "shell_exec",
    description: `Run command (max ${info.shell.max_timeout ?? 600}s)`,
    handler(args) {
      return shell.run(String(args.command || ""));
    },
  };
};
tool.def(shellFactory);
```

### `StandardToolName`

A standard library identifier. The model sees underscores instead of dots.

```ts
const id: StandardToolName = "files.read";
```

### `StandardToolGroup`

A group or a curated preset.

```ts
const group: StandardToolGroup = "preset.coding";
```

### `StandardToolOptions`

Use JSON values. See [selection rules and examples](standard-tools.md#options).

| Field | Meaning |
|---|---|
| `only` | Select members |
| `exclude` | Omit members |
| `description` | Replace model-facing text |
| `defaults` | Supply omitted arguments |
| `fixed` | Bind arguments and hide their schema |
| `requireRevision` | Require a revision when patching |
| `timeout` | Default shell timeout in seconds |

```ts
const settings: StandardToolOptions = { defaults: { limit: 20 }, fixed: { workspace: "app" } };
```

### `StandardToolDefinition`

An editable script tool with origin and effect metadata.

| Field | Meaning |
|---|---|
| `capability` | Primary operation capability |
| `group` | Catalog group |
| `effect` | Operation effect |
| `params` | Model-facing JSON Schema |

```ts
const definition: StandardToolDefinition = tool.builtin("files.read");
```

### `ToolRunOpts`

Optional settings passed to [`tools.run`](ops-reference.md#toolsrun), carrying a durable `idempotency_key` for side-effecting tool invocations.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `idempotency_key` | `string` | No | Durable idempotency key for side-effecting tool calls. |

```ts
// af-prelude-version: 2
const runOpts: ToolRunOpts = { idempotency_key: "charge-order-42" };
tools.run("billing:charge", { order_id: 42 }, runOpts);
```

### `LLMThinkingLevel`

Reasoning effort level (`"off" | "low" | "medium" | "high" | "xhigh" | "max"`) accepted by [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams).

| Variant | Shape | Description |
| --- | --- | --- |
| `"off"` | literal | Disable extended reasoning. |
| `"low"` | literal | Light reasoning budget. |
| `"medium"` | literal | Balanced reasoning budget. |
| `"high"` | literal | Deep reasoning budget. |
| `"xhigh"` | literal | Extra-high reasoning budget (provider-dependent). |
| `"max"` | literal | Maximum reasoning budget. |

```ts
// af-prelude-version: 2
const level: LLMThinkingLevel = "medium";
llm.chat([{ role: "user", content: "Solve this step by step." }], { thinking: level });
```

### `LLMToolChoice`

Controls tool selection in [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams): `"auto"`, `"none"`, `"required"`, `"function:<name>"`, `{ name }`, or `{ type: "function", function: { name } }`.

| Variant | Shape | Description |
| --- | --- | --- |
| `"auto"` | literal | Model decides whether to call tools. |
| `"none"` | literal | Disable tool calling for this call. |
| `"required"` | literal | Force the model to call at least one tool. |
| `function:<name>` | template literal | Force a specific tool by name. |
| Named object | `{ name: string }` | Flat object naming the required tool. |
| OpenAI object | `{ type?: "function", function: { name: string } }` | Nested OpenAI-style tool choice object. |

```ts
// af-prelude-version: 2
const choice: LLMToolChoice = "function:get_weather";
llm.chat([{ role: "user", content: "Weather in Tokyo?" }], { tools: tools.list(), tool_choice: choice });
```

### `LLMResponseFormat`

Constrains model output structure (`"text"`, `"json_object"`, or `"json_schema"` in nested or flat form) in [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams).

| Variant | Shape | Description |
| --- | --- | --- |
| Text | `{ type: "text" }` | Standard unconstrained text output. |
| JSON object | `{ type: "json_object" }` | Require valid JSON object output. |
| Nested schema | `{ type: "json_schema", json_schema: { name, description?, schema?, strict? } }` | JSON Schema format accepted by OpenAI Chat Completions. |
| Flat schema | `{ type: "json_schema", name, description?, schema?, strict? }` | Flat JSON Schema format accepted by `openai-responses`. |

```ts
// af-prelude-version: 2
const fmt: LLMResponseFormat = {
  type: "json_schema",
  json_schema: {
    name: "triage",
    schema: { type: "object", properties: { priority: { type: "string" } }, required: ["priority"] },
    strict: true,
  },
};
```

### `LLMChatOpts`

Options object for [`llm.chat`](ops-reference.md#llmchat) and [`llm.stream`](ops-reference.md#llmstream), covering `model`, sampling parameters, `tools`, `tool_choice`, `response_format`, and `thinking`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Model alias from `models:` config (empty uses agent/user default). |
| `temperature` | `number` | No | Sampling temperature. |
| `max_tokens` | `number` | No | Maximum output tokens. |
| `top_p` | `number` | No | Nucleus sampling probability mass. |
| `stop` | `string \| string[]` | No | Stop sequence string or array of strings. |
| `seed` | `number` | No | Deterministic sampling seed (provider-dependent). |
| `tools` | `LLMToolSpec[]` | No | Array of `ToolSpec` or `FlatToolSpec` definitions. |
| `tool_choice` | `LLMToolChoice` | No | Tool selection policy (`LLMToolChoice`). |
| `parallel_tool_calls` | `boolean` | No | Whether the model may emit multiple tool calls in one turn. |
| `response_format` | `LLMResponseFormat` | No | Structured output constraint (`LLMResponseFormat`). |
| `thinking` | `LLMThinkingLevel` | No | Reasoning effort level (`LLMThinkingLevel`). |

```ts
// af-prelude-version: 2
const chatOpts: LLMChatOpts = {
  model: "default",
  temperature: 0.2,
  max_tokens: 2048,
  parallel_tool_calls: true,
  thinking: "low",
};
```

### `LLMForwardParams`

Sampling and tool-choice overrides nested under `opts.params` in [`LLMForwardOpts`](types-reference.md#llmforwardopts) for [`llm.forward`](ops-reference.md#llmforward).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `temperature` | `number` | No | Override sampling temperature. |
| `max_tokens` | `number` | No | Override max output tokens. |
| `top_p` | `number` | No | Override `top_p`. |
| `stop` | `string \| string[]` | No | Override stop sequences. |
| `seed` | `number` | No | Override sampling seed. |
| `response_format` | `LLMResponseFormat` | No | Override `response_format` (`LLMResponseFormat`). |
| `parallel_tool_calls` | `boolean` | No | Override `parallel_tool_calls`. |
| `tool_choice` | `LLMToolChoice` | No | Override `tool_choice` (`LLMToolChoice`). |
| `thinking` | `LLMThinkingLevel` | No | Override `thinking` (`LLMThinkingLevel`). |

```ts
// af-prelude-version: 2
const forwardParams: LLMForwardParams = {
  temperature: 0.1,
  max_tokens: 1024,
  tool_choice: "auto",
};
```

### `LLMForwardOpts`

Options object for [`llm.forward`](ops-reference.md#llmforward). Allows overriding `model`, replacing `messages`, adding `prepend`/`append` turns, adding `tools`, clamping `max_tokens_cap`, and passing [`LLMForwardParams`](types-reference.md#llmforwardparams) under `params`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Override model alias. |
| `messages` | `ChatMessage[]` | No | Replace the client message list completely. |
| `prepend` | `ChatMessage[]` | No | Messages inserted before the client list. |
| `append` | `ChatMessage[]` | No | Messages appended after the client list. |
| `tools` | `LLMToolSpec[]` | No | Additional `LLMToolSpec[]` appended to the client tools. |
| `max_tokens_cap` | `number` | No | Upper clamp applied to the client `max_tokens`. |
| `params` | `LLMForwardParams` | No | Sampling overrides (`LLMForwardParams`; must be nested under `params`). |

```ts
// af-prelude-version: 2
const opts: LLMForwardOpts = {
  prepend: [{ role: "system", content: "Answer in JSON." }],
  max_tokens_cap: 4096,
  params: { response_format: { type: "json_object" } },
};
```

### `LLMEmbedOpts`

Options for [`llm.embed`](ops-reference.md#llmembed): `model`, `task` (`"retrieval.query"`, `"retrieval.passage"`, etc.), Matryoshka `dimensions`, and `merged` for multimodal groups.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Embedding model alias (Anthropic/Gemini error explicitly). |
| `task` | `"retrieval.query" \| "retrieval.passage" \| "text-matching" \| "clustering" \| "classification" \| string` | No | Embedding task hint (e.g. `"retrieval.query"`, `"retrieval.passage"`, `"text-matching"`, `"clustering"`, `"classification"`). |
| `dimensions` | `number` | No | Matryoshka output vector dimension truncation. |
| `merged` | `boolean` | No | Fold all inputs into a single Jina content-group embedding (PDFs are single-input only). |

```ts
// af-prelude-version: 2
const embedOpts: LLMEmbedOpts = {
  model: "omni",
  task: "retrieval.passage",
  dimensions: 512,
  merged: true,
};
```

### `LLMEmbedResult`

Result returned by [`llm.embed`](ops-reference.md#llmembed), containing the `vectors` array and token `usage`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `vectors` | `number[][]` | Yes | Generated embedding vectors (`number[][]`). |
| `usage` | `Usage` | Yes | Token accounting (`Usage`). |

```ts
// af-prelude-version: 2
function firstVector(res: LLMEmbedResult): number[] {
  return res.vectors[0] || [];
}
```

### `LLMRerankOpts`

Options for [`llm.rerank`](ops-reference.md#llmrerank), selecting the `provider: rerank` `model` alias and optional `top_n` cap.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Model alias configured with `provider: rerank`. |
| `top_n` | `number` | No | Maximum number of ranked items to return. |

```ts
// af-prelude-version: 2
const rerankOpts: LLMRerankOpts = { model: "rerank", top_n: 3 };
```

### `LLMRerankItem`

Single scored document entry (`index`, `score`) inside [`LLMRerankResult`](types-reference.md#llmrerankresult). `index` is 0-based into the input `documents` array.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `index` | `number` | Yes | 0-based index into the input `documents` array. |
| `score` | `number` | Yes | Relevance score assigned by the reranker. |

```ts
// af-prelude-version: 2
function isStrongMatch(item: LLMRerankItem): boolean {
  return item.score >= 0.7;
}
```

### `LLMRerankResult`

Result object returned by [`llm.rerank`](ops-reference.md#llmrerank), holding ordered [`LLMRerankItem`](types-reference.md#llmrerankitem) entries in `results`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `results` | `LLMRerankItem[]` | Yes | Ordered array of `LLMRerankItem` entries. |

```ts
// af-prelude-version: 2
function topIndices(res: LLMRerankResult): number[] {
  return res.results.map((r) => r.index);
}
```

### `LLMDecideOpts`

Options for [`llm.decide`](ops-reference.md#llmdecide), specifying an optional `model` alias.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Decision model alias (`openai-decisions`, `gemini-decisions`, `systemone`, or standard chat model). |

```ts
// af-prelude-version: 2
const decideOpts: LLMDecideOpts = { model: "classifier" };
```

### `DecisionQuestion`

Question specification for [`llm.decide`](ops-reference.md#llmdecide), supporting `"boolean"`, `"choice"`, or `"score"` evaluations with `instructions` and criteria/choices/levels.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"boolean" \| "bool" \| "noul" \| "predicate" \| "choice" \| "score"` | No | Question kind: `"boolean"` (aliases `"bool"`, `"noul"`, `"predicate"`, default), `"choice"`, or `"score"`. |
| `instructions` | `string` | Yes | Evaluation prompt/rubric for this question. |
| `criteria` | `Record<string, string> \| Array<string \| { label?: string; description?: string }>` | No | Optional rubric map or array (`Record<string, string>` or `Array<string | { label?, description? }>`). |
| `choices` | `Array<string \| { value: string; description?: string }>` | No | Required (`>= 2`) for `"choice"` unless inferred from `criteria` (`string` or `{ value, description? }`). |
| `levels` | `Array<string \| { label?: string; description?: string }>` | No | Required (`>= 2`) for `"score"` unless inferred from `criteria` (`string` or `{ label?, description? }`). |

```ts
// af-prelude-version: 2
const q: DecisionQuestion = {
  type: "choice",
  instructions: "Pick the severity",
  choices: [{ value: "sev1", description: "Outage" }, { value: "sev2", description: "Degraded" }],
};
```

### `DecisionAnswer`

Per-question output in [`DecisionResponse`](types-reference.md#decisionresponse), carrying calibrated `probability` / `probabilities`, `confidence`, and `value` / `choice` / `score`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Question key/name. |
| `type` | `"boolean" \| "choice" \| "score"` | Yes | Normalized kind: `"boolean"`, `"choice"`, or `"score"`. |
| `value` | `boolean` | No | Boolean verdict for `"boolean"` questions. |
| `probability` | `number` | No | Calibrated probability for the selected answer. |
| `choice` | `string` | No | Selected value for `"choice"` questions. |
| `score` | `number` | No | Numeric index/score for `"score"` questions. |
| `legend` | `string[]` | No | Ordered level labels for `"score"` questions. |
| `probabilities` | `Record<string, number>` | No | Per-option calibrated probability map. |
| `confidence` | `number` | No | Confidence score when provided. |

```ts
// af-prelude-version: 2
function isHighConfidenceYes(ans: DecisionAnswer): boolean {
  return ans.type === "boolean" && ans.value === true && (ans.probability || 0) >= 0.85;
}
```

### `DecisionResponse`

Response returned by [`llm.decide`](ops-reference.md#llmdecide), containing `model`, keyed `answers`, and token `usage`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | Yes | Model alias/name used for evaluation. |
| `answers` | `Record<string, DecisionAnswer>` | Yes | Map of question name to `DecisionAnswer`. |
| `usage` | `Usage` | Yes | Token accounting (`Usage`). |

```ts
// af-prelude-version: 2
function readDecision(res: DecisionResponse, key: string): DecisionAnswer | undefined {
  return res.answers[key];
}
```

### `OpenAIRequestParams`

Normalized sampling parameters nested inside [`OpenAIRequest`](types-reference.md#openairequest).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `temperature` | `number` | No | Requested sampling temperature. |
| `top_p` | `number` | No | Requested `top_p`. |
| `max_tokens` | `number` | No | Requested `max_tokens`. |
| `stop` | `string[]` | No | Normalized stop sequences (`string[]`). |
| `seed` | `number` | No | Requested deterministic seed. |
| `response_format` | `Record<string, unknown>` | No | Raw `response_format` JSON object from wire. |
| `parallel_tool_calls` | `boolean` | No | Requested `parallel_tool_calls` flag. |

```ts
// af-prelude-version: 2
function effectiveMaxTokens(p: OpenAIRequestParams): number {
  return p.max_tokens || 2048;
}
```

### `OpenAIRequest`

Read-only inbound OpenAI-compatible request returned by [`openai.request`](ops-reference.md#openairequest).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | Yes | Requested model string. |
| `stream` | `boolean` | Yes | Whether client requested SSE streaming. |
| `messages` | `ChatMessage[]` | Yes | Inbound `ChatMessage[]` (may include `"developer"` role). |
| `params` | `OpenAIRequestParams` | Yes | Normalized sampling options (`OpenAIRequestParams`). |
| `tools` | `FlatToolSpec[]` | No | Inbound tool definitions (`FlatToolSpec[]`). |
| `tool_choice` | `string` | No | Normalized choice string (`"auto"`, `"none"`, `"required"`, `"function:<name>"`). |
| `user` | `string` | No | Untrusted client `user` string. |
| `metadata` | `Record<string, unknown>` | No | Raw client `metadata` JSON object (may contain `conversation_id`). |

```ts
// af-prelude-version: 2
function requestedStreaming(): boolean {
  return openai.request().stream;
}
```

## Sandbox Shell, SSH & Files

### `WorkspaceSkip`

Entry in `skipped` on [`ExecResult`](types-reference.md#execresult) and [`SandboxJob`](types-reference.md#sandboxjob) reporting a sandbox file change that could not be written back and why.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string` | Yes | Workspace-relative path skipped during write-back. |
| `reason` | `string` | Yes | Why the path was skipped (e.g. size cap, symlink, quota). |

```ts
// af-prelude-version: 2
function logSkips(skips?: WorkspaceSkip[]): void {
  for (const s of skips || []) {
    log.warn("skipped write-back " + s.path + ": " + s.reason);
  }
}
```

### `ShellJobOpts`

Options for [`shell.run`](ops-reference.md#shellrun) and [`shell.start`](ops-reference.md#shellstart): `project`, `environment`, `workdir`, `env`, `packages`, and `timeout` (in seconds).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `string` | No | Project name in the caller scope (defaults to profile `project`, else `"workspace"`). |
| `environment` | `string` | No | Declared sandbox environment name. |
| `workdir` | `string` | No | Working directory relative to `/workspace`. |
| `env` | `Record<string, string>` | No | Extra environment variables (`Record<string, string>`). |
| `packages` | `string[]` | No | Ephemeral Nixpkgs packages for this job only. |
| `timeout` | `number` | No | Timeout in **seconds** (`shell.run` default 60s, max 600s; `shell.start` default/cap 7200s). |

```ts
// af-prelude-version: 2
const shellOpts: ShellJobOpts = {
  project: "api",
  workdir: "cmd/server",
  packages: ["go", "jq"],
  env: { CGO_ENABLED: "0" },
  timeout: 90,
};
```

### `ShellPackagesOpts`

Options for [`shell.packages`](ops-reference.md#shellpackages) to inspect or modify `.sandclave/shell.yaml` package declarations (`action`, `packages`, `project`, `verify`, `translate_apt`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `"list" \| "add" \| "remove" \| "set" \| "clear" \| "install" \| "uninstall" \| "replace"` | No | Operation: `"list"` (default), `"add"` (`"install"`), `"remove"` (`"uninstall"`), `"set"` (`"replace"`), or `"clear"`. |
| `packages` | `string[]` | No | Nixpkgs attribute names (required for `add`/`install`/`remove`/`uninstall`). |
| `project` | `string` | No | Target project (defaults to profile `project`, else `"workspace"`). |
| `verify` | `boolean` | No | If `true`, run a no-op `":"` sandbox job before writing `.sandclave/shell.yaml`. |
| `translate_apt` | `boolean` | No | If `true`, auto-translate common `apt` package names to Nixpkgs equivalents. |

```ts
// af-prelude-version: 2
const pkgOpts: ShellPackagesOpts = {
  action: "add",
  project: "api",
  packages: ["ripgrep", "jq"],
  verify: true,
  translate_apt: true,
};
```

### `ShellPackagesResult`

Result returned by [`shell.packages`](ops-reference.md#shellpackages), reporting `manifest_path`, `packages`, `effective_packages`, `added`/`removed`, and `verified`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `action` | `string` | Yes | Executed action name. |
| `project` | `string` | Yes | Target project name. |
| `manifest_path` | `string` | Yes | Manifest path inside the project (`".sandclave/shell.yaml"`). |
| `packages` | `string[]` | Yes | Updated manifest `packages` list. |
| `profile_packages` | `string[]` | No | Packages inherited from the agent shell profile. |
| `environment_packages` | `string[]` | No | Packages built into the sandbox environment. |
| `effective_packages` | `string[]` | Yes | Merged, policy-checked package list. |
| `added` | `string[]` | No | Packages newly added by this call. |
| `removed` | `string[]` | No | Packages removed by this call. |
| `translated` | `Record<string, string[]>` | No | Map of `apt` name to translated Nixpkgs names (when `translate_apt: true`). |
| `apt_hints` | `Record<string, string[]>` | No | Suggested Nixpkgs equivalents when `translate_apt: false`. |
| `verified` | `boolean` | Yes | `true` if `verify: true` succeeded. |

```ts
// af-prelude-version: 2
function summarizePackages(res: ShellPackagesResult): string {
  return res.project + ": " + res.effective_packages.join(", ");
}
```

### `ExecResult`

Result returned by [`shell.run`](ops-reference.md#shellrun) with `stdout`, `stderr`, `exit_code`, `duration_ms`, `timed_out`, `truncated`, and workspace write-back deltas (`changed`, `deleted`, `conflicts`, `skipped`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` when sandbox executed (even if `exit_code !== 0`). |
| `stdout` | `string` | Yes | Captured standard output (capped at 256 KiB). |
| `stderr` | `string` | Yes | Captured standard error (capped at 256 KiB). |
| `exit_code` | `number` | Yes | Process exit code (`0` on success). |
| `duration_ms` | `number` | Yes | Elapsed execution time in milliseconds. |
| `timed_out` | `boolean` | Yes | `true` if killed by timeout. |
| `truncated` | `boolean` | Yes | `true` if output exceeded stream limits. |
| `project` | `string` | Yes | Project name mounted at `/workspace`. |
| `environment` | `string` | Yes | Sandbox environment used. |
| `changed` | `string[]` | No | Paths written back to the project working tree. |
| `deleted` | `string[]` | No | Paths deleted from the project working tree. |
| `conflicts` | `string[]` | No | Paths skipped because the store had a newer revision. |
| `skipped` | `WorkspaceSkip[]` | No | Paths rejected from write-back (`WorkspaceSkip[]`). |

```ts
// af-prelude-version: 2
function assertCleanRun(res: ExecResult): string {
  if (!res.ok || res.exit_code !== 0) throw new Error(res.stderr || "command failed");
  return res.stdout;
}
```

### `SandboxJob`

Status snapshot returned by [`shell.start`](ops-reference.md#shellstart), [`shell.status`](ops-reference.md#shellstatus), and [`shell.cancel`](ops-reference.md#shellcancel).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` when job record was read/started. |
| `id` | `string` | Yes | Background job ID. |
| `state` | `"running" \| "finished" \| "failed" \| "cancelled" \| string` | Yes | Job state: `"running"`, `"finished"`, `"failed"`, or `"cancelled"`. |
| `project` | `string` | Yes | Project mounted at `/workspace`. |
| `command` | `string` | Yes | Command string (clipped at 512 chars in background summaries). |
| `started_at` | `number` | Yes | Start timestamp (Unix ms). |
| `ended_at` | `number` | No | Completion timestamp (Unix ms) once terminal. |
| `stdout` | `string` | Yes | Standard output tail (16 KiB tail in `shell.result` / status). |
| `stderr` | `string` | Yes | Standard error tail (16 KiB tail in `shell.result` / status). |
| `exit_code` | `number` | Yes | Process exit code. |
| `timed_out` | `boolean` | Yes | `true` if killed by timeout. |
| `truncated` | `boolean` | Yes | `true` if output was truncated. |
| `duration_ms` | `number` | Yes | Elapsed duration in milliseconds. |
| `error` | `string` | No | Failure reason if job could not run or crashed. |
| `changed` | `string[]` | No | Paths written back (suppressed on remote cancellation). |
| `deleted` | `string[]` | No | Paths deleted from the project tree. |
| `conflicts` | `string[]` | No | CAS revision conflicts. |
| `skipped` | `WorkspaceSkip[]` | No | Skipped write-back paths (`WorkspaceSkip[]`). |

```ts
// af-prelude-version: 2
function isTerminalJob(job: SandboxJob): boolean {
  return job.state === "finished" || job.state === "failed" || job.state === "cancelled";
}
```

### `SSHSpawnOpts`

Options for [`ssh.spawn`](ops-reference.md#sshspawn), inheriting `agents.<name>.ssh` defaults and supporting project checkout (`project`, `ref`, `volumes`, `scratch_mount`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `host` | `string` | No | Target `host:port` (overriding bound profile requires `allow_host_override: true`). |
| `user` | `string` | No | SSH login username. |
| `password` | `string` | No | SSH password (host credential preferred). |
| `key_file` | `string` | No | Host-only field: Go unconditionally rejects non-empty `key_file` passed from script. |
| `workdir` | `string` | No | Initial remote working directory. |
| `env` | `Record<string, string>` | No | Environment variables applied to `ssh.exec`. |
| `project` | `string` | No | Optional files project to materialize into remote `volumes`. |
| `ref` | `string` | No | Commit ID or ref to checkout for `volumes` (defaults to working tree). |
| `volumes` | `string[]` | No | Copy specs like `["src:/remote/dir"]`. |
| `scratch_mount` | `string` | No | Remote directory where session scratch files are copied. |
| `shell_opts` | `Record<string, unknown>` | No | Reserved option bag (currently ignored by built-in SSH provider). |

```ts
// af-prelude-version: 2
const sshOpts: SSHSpawnOpts = {
  host: "10.0.1.12:22",
  user: "deploy",
  workdir: "/srv/service",
  project: "service",
};
```

### `SSHHandleState`

Numeric state of an [`SSHHandle`](types-reference.md#sshhandle): `1` = running, `3` = destroyed (`0` and `2` reserved).

| Variant | Shape | Description |
| --- | --- | --- |
| `1` | literal | Handle is open and running. |
| `3` | literal | Handle is closed/destroyed. |
| `0`, `2` | reserved | Reserved internal states. |

```ts
// af-prelude-version: 2
function isSSHRunning(state: SSHHandleState): boolean {
  return state === 1;
}
```

### `SSHHandle`

Open SSH session handle returned by [`ssh.spawn`](ops-reference.md#sshspawn), passed to [`ssh.exec`](ops-reference.md#sshexec), [`ssh.read`](ops-reference.md#sshread), [`ssh.write`](ops-reference.md#sshwrite), and [`ssh.close`](ops-reference.md#sshclose).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Open SSH handle ID. |
| `provider` | `string` | Yes | SSH provider name. |
| `state` | `SSHHandleState` | Yes | Lifecycle state (`SSHHandleState`: `1` = running, `3` = destroyed). |

```ts
// af-prelude-version: 2
function openAndRun(cmd: string): string {
  const h: SSHHandle = ssh.spawn({ host: "box:22" });
  try {
    return ssh.exec(h.id, cmd).stdout;
  } finally {
    ssh.close(h.id);
  }
}
```

### `SSHExecOpts`

Options for [`ssh.exec`](ops-reference.md#sshexec), specifying `timeout` in seconds.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `timeout` | `number` | No | Command timeout in **seconds**. |

```ts
// af-prelude-version: 2
const execOpts: SSHExecOpts = { timeout: 30 };
```

### `SSHExecResult`

Output returned by [`ssh.exec`](ops-reference.md#sshexec) (`stdout`, `stderr`, `exit_code`, `duration_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stdout` | `string` | Yes | Command stdout (hard-capped at 4 MiB). |
| `stderr` | `string` | Yes | Command stderr (hard-capped at 4 MiB). |
| `exit_code` | `number` | Yes | Remote exit code (note: `SSHExecResult` has no `ok` field). |
| `duration_ms` | `number` | Yes | Elapsed duration in milliseconds. |

```ts
// af-prelude-version: 2
function checkExit(res: SSHExecResult): void {
  if (res.exit_code !== 0) throw new Error(res.stderr);
}
```

### `SSHReadResult`

File read result returned by [`ssh.read`](ops-reference.md#sshread) containing `ok`, `path`, and UTF-8 `content`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on successful read. |
| `path` | `string` | Yes | Remote file path read. |
| `content` | `string` | Yes | UTF-8 file content. |

```ts
// af-prelude-version: 2
function parseRemoteJSON(res: SSHReadResult): unknown {
  return json.decode(res.content);
}
```

### `FileEntry`

Metadata descriptor for a project or scratch file (`path`, `size`, `mime`, `handle`, `ts`, `revision`, `exec`, `scope`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string` | Yes | Normalized project-relative path (max 512 bytes). |
| `size` | `number` | Yes | Blob size in bytes (may be `0` when written via `handle`). |
| `mime` | `string` | No | MIME type if recorded. |
| `handle` | `string` | Yes | Content-addressed blob handle (`"media:<sha256>"`). |
| `ts` | `number` | Yes | Unix timestamp in seconds. |
| `revision` | `number` | Yes | Monotonic per-path revision counter (starts at `1`). |
| `exec` | `boolean` | No | Executable permission bit (preserved across sandbox round-trips). |
| `scope` | `string` | No | Owning scope on scratch entries when attributed. |

```ts
// af-prelude-version: 2
function formatEntry(e: FileEntry): string {
  return e.path + " (rev " + e.revision + ", " + e.size + " bytes)";
}
```

### `FileCommit`

Immutable snapshot commit metadata returned by [`files.commit`](ops-reference.md#filescommit) and inside [`FileManifest`](types-reference.md#filemanifest).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Commit snapshot ID. |
| `parent` | `string` | No | Parent commit ID when present. |
| `ts` | `number` | Yes | Unix timestamp in seconds. |
| `message` | `string` | Yes | Commit message. |
| `tree` | `Record<string, string>` | Yes | Full snapshot map of `path -> blob handle`. |
| `sizes` | `Record<string, number>` | No | Optional map of `handle -> byte size`. |
| `exec` | `Record<string, boolean>` | No | Optional map of executable paths (`path -> true`). |

```ts
// af-prelude-version: 2
function commitSummary(c: FileCommit): string {
  return c.id + ": " + c.message;
}
```

### `FileManifest`

Snapshot manifest returned by [`files.checkout`](ops-reference.md#filescheckout), pairing the `commit` metadata with all `files` entries.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `commit` | `FileCommit` | Yes | Resolved `FileCommit` snapshot. |
| `files` | `FileEntry[]` | Yes | Materializable `FileEntry[]` entries with sizes. |

```ts
// af-prelude-version: 2
function manifestPaths(m: FileManifest): string[] {
  return m.files.map((f) => f.path);
}
```

### `FilePutContent`

Content input accepted by [`files.put`](ops-reference.md#filesput) and [`files.scratch.put`](ops-reference.md#filesscratchput): raw UTF-8 `string`, `{ data, mime? }` base64, or `{ handle, mime? }` blob reference.

| Variant | Shape | Description |
| --- | --- | --- |
| UTF-8 text | `string` | Plain UTF-8 string (non-empty; empty `""` is rejected). |
| Base64 payload | `{ data: string, mime?: string }` | Base64-encoded bytes (MIME defaults to `"application/octet-stream"`). |
| Existing handle | `{ handle: string, mime?: string }` | Records a tree entry pointing to an authorized blob handle without moving bytes. |

```ts
// af-prelude-version: 2
const content: FilePutContent = { data: "SGVsbG8=", mime: "text/plain" };
files.scratch.put("hello.txt", content);
```

### `FilePutOpts`

Optional settings for [`files.put`](ops-reference.md#filesput) and [`files.scratch.put`](ops-reference.md#filesscratchput), setting `mime` type when writing plain text.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `mime` | `string` | No | MIME type override (base64 defaults to `"application/octet-stream"`). |

```ts
// af-prelude-version: 2
const opts: FilePutOpts = { mime: "text/markdown" };
```

### `FileEntryResult`

Response returned by [`files.put`](ops-reference.md#filesput), [`files.meta`](ops-reference.md#filesmeta), [`files.scratch.put`](ops-reference.md#filesscratchput), and [`files.scratch.meta`](ops-reference.md#filesscratchmeta).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `entry` | `FileEntry` | Yes | Updated or inspected `FileEntry`. |

```ts
// af-prelude-version: 2
function entryHandle(res: FileEntryResult): string {
  return res.entry.handle;
}
```

### `FileListResult`

Response returned by [`files.list`](ops-reference.md#fileslist) and [`files.scratch.list`](ops-reference.md#filesscratchlist) containing `entries`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `entries` | `FileEntry[]` | Yes | Matching `FileEntry[]` list. |

```ts
// af-prelude-version: 2
function countFiles(res: FileListResult): number {
  return res.entries.length;
}
```

### `FileCommitOpts`

Options for [`files.commit`](ops-reference.md#filescommit) specifying branch/tag `ref` and commit `message`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ref` | `string` | No | Ref name to advance (defaults to `"main"`). |
| `message` | `string` | No | Commit message. |

```ts
// af-prelude-version: 2
const commitOpts: FileCommitOpts = { ref: "main", message: "update docs" };
```

### `FileCommitResult`

Response returned by [`files.commit`](ops-reference.md#filescommit) carrying `ok` and `commit` ([FileCommit](types-reference.md#filecommit)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `commit` | `FileCommit` | Yes | Created `FileCommit` snapshot. |

```ts
// af-prelude-version: 2
function readCommitId(res: FileCommitResult): string {
  return res.commit.id;
}
```

### `FileCheckoutResult`

Response returned by [`files.checkout`](ops-reference.md#filescheckout) carrying `ok` and `manifest` ([FileManifest](types-reference.md#filemanifest)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `manifest` | `FileManifest` | Yes | Read-only resolved `FileManifest` (grants blob handles; does not alter working tree). |

```ts
// af-prelude-version: 2
function checkedOutFiles(res: FileCheckoutResult): FileEntry[] {
  return res.manifest.files;
}
```

### `FileReadOpts`

Line/byte window options for [`files.read`](ops-reference.md#filesread) and [`files.scratch.read`](ops-reference.md#filesscratchread).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `start_line` | `number` | No | 1-based start line (default `1`). |
| `end_line` | `number` | No | 1-based inclusive end line. |
| `limit` | `number` | No | Max lines to return when `end_line` is omitted. |
| `max_bytes` | `number` | No | Max returned UTF-8 bytes (default 256 KiB, max 1 MiB; underlying file load cap 4 MiB). |

```ts
// af-prelude-version: 2
const readOpts: FileReadOpts = { start_line: 10, end_line: 60, max_bytes: 32768 };
```

### `FileReadResult`

Response returned by [`files.read`](ops-reference.md#filesread) and [`files.scratch.read`](ops-reference.md#filesscratchread) with `entry`, `content`, line bounds, and `truncated`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `entry` | `FileEntry` | Yes | `FileEntry` metadata. |
| `content` | `string` | Yes | Decoded UTF-8 text slice. |
| `total_lines` | `number` | Yes | Total line count of the file. |
| `start_line` | `number` | Yes | First returned line (1-based). |
| `end_line` | `number` | Yes | Last returned line (1-based). |
| `truncated` | `boolean` | Yes | `true` if truncated by `max_bytes` or line bounds. |

```ts
// af-prelude-version: 2
function hasMoreLines(res: FileReadResult): boolean {
  return res.truncated || res.end_line < res.total_lines;
}
```

### `FileGrepOpts`

Search options for [`files.grep`](ops-reference.md#filesgrep) and [`files.scratch.grep`](ops-reference.md#filesscratchgrep) (`prefix`, `regex`, `ignore_case`, `max_matches`, `context_lines`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `prefix` | `string` | No | Path prefix filter. |
| `regex` | `boolean` | No | Interpret `pattern` as RE2 regex when `true`. |
| `ignore_case` | `boolean` | No | Case-insensitive matching. |
| `max_matches` | `number` | No | Match cap (default `100`, clamped max `500`). |
| `context_lines` | `number` | No | Context lines before/after each match (`0` to `5`). |

```ts
// af-prelude-version: 2
const grepOpts: FileGrepOpts = { prefix: "src/", regex: true, ignore_case: true, context_lines: 2 };
```

### `FileGrepMatch`

Single match entry inside [`FileGrepResult`](types-reference.md#filegrepresult) (`path`, `line`, `column`, `text`, optional `before`/`after` lines).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string` | Yes | Matched file path. |
| `line` | `number` | Yes | 1-based line number. |
| `column` | `number` | Yes | 1-based UTF-8 rune column. |
| `text` | `string` | Yes | Matched line text (truncated at 2,048 bytes). |
| `before` | `string[]` | No | Preceding context lines. |
| `after` | `string[]` | No | Following context lines. |

```ts
// af-prelude-version: 2
function formatMatch(m: FileGrepMatch): string {
  return m.path + ":" + m.line + ":" + m.column + " " + m.text;
}
```

### `FileGrepResult`

Response returned by [`files.grep`](ops-reference.md#filesgrep) and [`files.scratch.grep`](ops-reference.md#filesscratchgrep).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `matches` | `FileGrepMatch[]` | Yes | Array of `FileGrepMatch` hits. |
| `files_scanned` | `number` | Yes | Number of files scanned. |
| `files_matched` | `number` | Yes | Number of files with matches. |
| `truncated` | `boolean` | Yes | `true` if `max_matches`, 16 MiB total, or 1,000-file cap was reached. |
| `skipped_binary` | `number` | Yes | Count of binary files skipped. |
| `skipped_large` | `number` | Yes | Count of files > 1 MiB skipped. |

```ts
// af-prelude-version: 2
function matchedPaths(res: FileGrepResult): string[] {
  return res.matches.map((m) => m.path);
}
```

### `FilePatchEdit`

Single search-and-replace edit (`old_text`, `new_text`, optional `replace_all`) used by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `old_text` | `string` | Yes | Exact text to locate. |
| `new_text` | `string` | Yes | Replacement text. |
| `replace_all` | `boolean` | No | Replace every occurrence when `true` (default requires unique match). |

```ts
// af-prelude-version: 2
const edit: FilePatchEdit = { old_text: "foo", new_text: "bar", replace_all: true };
```

### `FilePatchOpts`

Optional CAS guard (`expected_revision`) for [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `expected_revision` | `number` | No | CAS guard: fail if current `entry.revision` differs. |

```ts
// af-prelude-version: 2
const patchOpts: FilePatchOpts = { expected_revision: 3 };
```

### `FilePatchInput`

Flexible patch argument accepted by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch): one edit, an array of edits, or `{ edits, expected_revision }`.

| Variant | Shape | Description |
| --- | --- | --- |
| Single edit | `FilePatchEdit & FilePatchOpts` | Inline `{ old_text, new_text, replace_all?, expected_revision? }`. |
| Edit list | `FilePatchEdit[]` | Ordered array of `FilePatchEdit` operations. |
| Batched w/ CAS | `{ edits: FilePatchEdit[], expected_revision?: number }` | Multiple edits paired with an `expected_revision` CAS check. |

```ts
// af-prelude-version: 2
const patch: FilePatchInput = {
  edits: [{ old_text: "v1", new_text: "v2" }],
  expected_revision: 1,
};
```

### `FilePatchResult`

Response returned by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch), reporting `entry`, `replacements`, and `previous_revision`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `entry` | `FileEntry` | Yes | Updated `FileEntry` with incremented `revision`. |
| `replacements` | `number` | Yes | Total replacements applied. |
| `previous_revision` | `number` | Yes | Revision prior to this patch. |

```ts
// af-prelude-version: 2
function logPatch(res: FilePatchResult): void {
  log.info("applied " + res.replacements + " edits, new rev=" + res.entry.revision);
}
```

## Memory, Store, Agent, Scheduler, User, Runtime & Mail

### `StorePutOpts`

Options for [`store.put`](ops-reference.md#storeput): `ttl` in whole seconds (`0` = no expiry) and optional `vector` embedding.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ttl` | `number` | No | Time-to-live in whole **seconds** (`0` = store default / no expiry). |
| `vector` | `number[]` | No | Optional embedding vector (errors on backends without `vector` feature). |

```ts
// af-prelude-version: 2
const putOpts: StorePutOpts = { ttl: 86400, vector: [0.1, 0.2, 0.3] };
```

### `StoreGetResult`

Discriminated union returned by [`store.get`](ops-reference.md#storeget): `{ found: true; value: T } | { found: false; value: null }`.

| Variant | Shape | Description |
| --- | --- | --- |
| Hit | `{ found: true, value: T }` | Key exists; `value` holds the decoded record. |
| Miss | `{ found: false, value: null }` | Key missing or expired. |

```ts
// af-prelude-version: 2
function unwrapOr<T>(res: StoreGetResult<T>, fallback: T): T {
  return res.found ? res.value : fallback;
}
```

### `StoreQuery`

Query descriptor passed to [`store.query`](ops-reference.md#storequery) (`kind`: `"all" | "prefix" | "text" | "vector" | "time_range"`, plus `prefix`, `text`, `vector`, `k`, `from`/`to`, `scopes`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `"all" \| "prefix" \| "text" \| "vector" \| "time_range" \| string` | No | Query mode: `"all"`, `"prefix"`, `"text"`, `"vector"`, or `"time_range"`. |
| `prefix` | `string` | No | Key prefix for `"prefix"` queries. |
| `text` | `string` | No | Search text for `"text"` queries. |
| `vector` | `number[]` | No | Query vector for `"vector"` queries. |
| `k` | `number` | No | Max results when `> 0` across `all`, `prefix`, `time_range`, `text`, and `vector` queries. |
| `from` | `string` | No | RFC 3339 lower bound for `"time_range"`. |
| `to` | `string` | No | RFC 3339 upper bound for `"time_range"`. |
| `scopes` | `string[]` | No | Scope filter for maintenance-provenance queries. |

```ts
// af-prelude-version: 2
const q: StoreQuery = { kind: "prefix", prefix: "task:", k: 25 };
```

### `StoreRecord`

Key-value record returned by [`store.query`](ops-reference.md#storequery) and [`memory.recall`](ops-reference.md#memoryrecall).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string` | Yes | Stored record key. |
| `value` | `unknown` | Yes | Stored JSON value. |
| `meta` | `Record<string, unknown>` | No | Optional metadata (Go backends omit it; `plugin:semantic` attaches `{ rerank_score?: number }`). |

```ts
// af-prelude-version: 2
function recordKeys(records: StoreRecord[]): string[] {
  return records.map((r) => r.key);
}
```

### `StoreQueryResult`

Result returned by [`store.query`](ops-reference.md#storequery), holding `records: StoreRecord[] | null`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `records` | `StoreRecord[] \| null` | Yes | Matching `StoreRecord[]` array, or `null` when empty. |

```ts
// af-prelude-version: 2
function firstRecord(res: StoreQueryResult): StoreRecord | null {
  return res.records && res.records.length > 0 ? res.records[0] : null;
}
```

### `MemoryRouteTarget`

Concrete store write target returned by [`memory_routing_table`](ops-reference.md#memoryroutingtable) (`store`, `key`, `value`, optional `ttl`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `string` | Yes | Target configured store name. |
| `key` | `string` | Yes | Target record key. |
| `value` | `unknown` | Yes | Value written to the target store. |
| `ttl` | `number` | No | Optional TTL in seconds. |

```ts
// af-prelude-version: 2
const target: MemoryRouteTarget = { store: "facts", key: "lang", value: { text: "en" }, ttl: 0 };
```

### `TurnRecord`

Canonical turn record stored in `dialogue` by [`memory.turns.save`](ops-reference.md#memoryturnssave) and [`memory.write`](ops-reference.md#memorywrite).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"turn"` | Yes | Always `"turn"`. |
| `id` | `string` | Yes | Unique turn ID (auto-generated when omitted on write). |
| `ts` | `number` | Yes | Unix epoch milliseconds. |
| `messages` | `ChatMessage[]` | Yes | Canonical LLM-ready messages for this turn (user, tool exchanges, and assistant reply). |
| `text` | `string` | Yes | Clean plain-text summary used for full-text search, embeddings, and reranking. |
| `thread` | `string` | No | Optional partition key (e.g. group chat ID or topic) for shared-scope stores. |
| `channel` | `string` | No | Optional inbound channel identifier. |
| `from` | `string` | No | Optional sender identifier. |
| `meta` | `Record<string, unknown>` | No | Optional caller metadata. |

```ts
// af-prelude-version: 2
function turnSummary(t: TurnRecord): string {
  return t.id + ": " + t.text;
}
```

### `TurnWriteInput`

Turn input passed to [`memory.write`](ops-reference.md#memorywrite) or (without `type`) to [`memory.turns.save`](ops-reference.md#memoryturnssave).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"turn"` | Yes | Discriminator `"turn"`. |
| `id` | `string` | No | Optional turn ID (auto-generated if omitted). |
| `ts` | `number` | No | Optional Unix epoch milliseconds (defaults to `Date.now()`). |
| `messages` | `ChatMessage[]` | Yes | Required canonical chat messages for this turn. |
| `text` | `string` | No | Optional search/embedding summary; auto-derived from `messages` when omitted. |
| `thread` | `string` | No | Optional partition key (e.g. group chat ID or topic). |
| `channel` | `string` | No | Optional inbound channel identifier. |
| `from` | `string` | No | Optional sender identifier. |
| `meta` | `Record<string, unknown>` | No | Optional caller metadata. |
| `ttl` | `number` | No | Transient per-write TTL override in seconds (not stored inside `TurnRecord`). |
| `attachments` | `MediaPart[]` | No | Transient multimodal parts embedded alongside `text` when auto-embedding is enabled. |

```ts
// af-prelude-version: 2
const turnIn: TurnWriteInput = {
  type: "turn",
  id: "m1",
  messages: [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hi there!" },
  ],
};
```

### `FactWriteInput`

Fact input passed to [`memory.write`](ops-reference.md#memorywrite) (`type: "fact"`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"fact"` | Yes | Discriminator `"fact"`. |
| `key` | `string` | No | Explicit key in `facts` store. |
| `id` | `string` | No | Fallback key if `key` is omitted. |
| `text` | `string` | No | Text payload (also used for auto-embedding). |
| `ts` | `string \| number` | No | Timestamp string or Unix number. |
| `ttl` | `number` | No | Optional TTL in seconds. |
| `attachments` | `MediaPart[]` | No | `MediaPart[]` included in multimodal auto-embedding. |

```ts
// af-prelude-version: 2
const factIn: FactWriteInput = { type: "fact", key: "pref:lang", text: "Prefers TypeScript." };
```

### `TargetWriteInput`

Explicit multi-target record passed to [`memory.write`](ops-reference.md#memorywrite) (`targets: MemoryRouteTarget[]`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `string` | No | Optional custom record type. |
| `targets` | `MemoryRouteTarget[]` | Yes | Explicit `MemoryRouteTarget[]` destinations. |
| `attachments` | `MediaPart[]` | No | `MediaPart[]` included in multimodal auto-embedding. |

```ts
// af-prelude-version: 2
const customIn: TargetWriteInput = {
  targets: [{ store: "notes", key: "k1", value: { text: "note" }, ttl: 3600 }],
};
```

### `MemoryRecord`

Discriminated union passed to [`memory.write`](ops-reference.md#memorywrite) and [`memory_routing_table`](ops-reference.md#memoryroutingtable): `TurnWriteInput | FactWriteInput | TargetWriteInput`.

| Variant | Shape | Description |
| --- | --- | --- |
| Turn | `TurnWriteInput` | Canonical turn (`type: "turn"`, `messages: ChatMessage[]`) routed to `dialogue`. |
| Fact | `FactWriteInput` | Fact (`type: "fact"`) routed to `facts`. |
| Targets | `TargetWriteInput` | Explicit `targets: MemoryRouteTarget[]` entries. |

```ts
// af-prelude-version: 2
const rec: MemoryRecord = { type: "fact", key: "role", text: "User is a Go developer." };
memory.write(rec);
```

### `TurnWriteOpts`

Sanitization options passed to [`memory.turns.save`](ops-reference.md#memoryturnssave) or [`memory.write`](ops-reference.md#memorywrite) for `"turn"` records.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `keep_thinking` | `boolean` | No | Keep `thinking_blocks` in stored messages (default `false`). |
| `tools` | `"truncate" \| "full" \| "omit"` | No | Tool exchange handling on write: `"truncate"` (default), `"full"`, or `"omit"`. |
| `max_tool_chars` | `number` | No | Maximum characters per tool result/content when `tools === "truncate"` (default `4000`). |
| `strip_inline_media` | `boolean` | No | Strip inline base64 `parts[].data` before storing (default `true`). |

```ts
// af-prelude-version: 2
const writeOpts: TurnWriteOpts = { tools: "truncate", max_tool_chars: 2000 };
```

### `TurnRecentOpts`

Options passed to [`memory.turns.recent`](ops-reference.md#memoryturnsrecent).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `string` | No | Logical store name (default `"dialogue"`). |
| `thread` | `string` | No | Optional thread partition key matching `TurnRecord.thread`. |
| `limit` | `number` | No | Maximum recent turns to load (default `20`). |

```ts
// af-prelude-version: 2
const recentOpts: TurnRecentOpts = { thread: "tg:123", limit: 20 };
```

### `TurnMessagesOpts`

Options passed to [`memory.turns.messages`](ops-reference.md#memoryturnsmessages) (extends [`TurnRecentOpts`](types-reference.md#turnrecentopts)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `string` | No | Logical store name (default `"dialogue"`). |
| `thread` | `string` | No | Optional thread partition key matching `TurnRecord.thread`. |
| `limit` | `number` | No | Maximum recent turns to load (default `20`). |
| `include_tools` | `boolean` | No | Include `assistant.tool_calls` and `role: "tool"` messages (default `true`). |
| `include_media` | `boolean` | No | Keep non-text `parts` descriptors on recalled turns (default `false`). |

```ts
// af-prelude-version: 2
const msgOpts: TurnMessagesOpts = { limit: 15, include_tools: true, include_media: false };
```

### `TurnSearchOpts`

Options passed to [`memory.turns.search`](ops-reference.md#memoryturnssearch).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `string` | No | Logical store name (default `"dialogue"`). |
| `thread` | `string` | No | Optional thread partition key matching `TurnRecord.thread`. |
| `k` | `number` | No | Maximum hits to return (default `6`). |
| `model` | `string` | No | Optional embedding model override for `plugin:semantic`. |
| `rerank_model` | `string` | No | Optional rerank model override for `plugin:semantic`. |

```ts
// af-prelude-version: 2
const searchOpts: TurnSearchOpts = { thread: "tg:123", k: 6 };
```

### `TurnFlattenOpts`

Options passed to [`memory.turns.to_messages`](ops-reference.md#memoryturnstomessages).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `include_tools` | `boolean` | No | Include `assistant.tool_calls` and `role: "tool"` messages (default `true`). |
| `include_media` | `boolean` | No | Keep non-text `parts` descriptors on recalled turns (default `false`). |
| `sort` | `"preserve" \| "chronological"` | No | Ordering of input turns before flattening: `"preserve"` (default) or `"chronological"`. |

```ts
// af-prelude-version: 2
const flatOpts: TurnFlattenOpts = { include_tools: false, sort: "chronological" };
```

### `TurnHit`

Search hit returned by [`memory.turns.search`](ops-reference.md#memoryturnssearch).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string` | Yes | Stored record key. |
| `turn` | `TurnRecord` | Yes | Matched canonical `TurnRecord`. |
| `score` | `number` | No | Optional relevance/rerank score when available. |
| `meta` | `Record<string, unknown>` | No | Optional underlying store metadata. |

```ts
// af-prelude-version: 2
function hitTexts(hits: TurnHit[]): string[] {
  return hits.map((h) => h.turn.text);
}
```

### `MemoryRecallQuery`

Query passed to [`memory.recall`](ops-reference.md#memoryrecall), [`memory_recall_handler`](ops-reference.md#memoryrecallhandler), and [`memory_semantic_recall_handler`](ops-reference.md#memorysemanticrecallhandler).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `string` | No | Target store name override. |
| `kind` | `"all" \| "prefix" \| "text" \| "time_range" \| "time" \| string` | No | Recall kind (`"all"`, `"prefix"`, `"text"`, `"time_range"`, `"time"`). |
| `prefix` | `string` | No | Key prefix filter. |
| `text` | `string` | No | Query text. |
| `q` | `string` | No | Alias for `text` in semantic recall. |
| `k` | `number` | No | Max results (default `10` for `text`/`vector`). |
| `limit` | `number` | No | Alias for `k`. |
| `from` | `string` | No | RFC 3339 lower time bound. |
| `to` | `string` | No | RFC 3339 upper time bound. |

```ts
// af-prelude-version: 2
const mq: MemoryRecallQuery = { store: "facts", kind: "text", text: "developer", k: 5 };
```

### `MemoryRecallOpts`

Optional model overrides (`model`, `rerank_model`) passed as the second argument to [`memory.recall`](ops-reference.md#memoryrecall).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` | No | Override embedding model alias. |
| `rerank_model` | `string` | No | Override rerank model alias. |

```ts
// af-prelude-version: 2
const recallOpts: MemoryRecallOpts = { model: "embed", rerank_model: "rerank" };
```

### `AgentMemoryStoreInfo`

Runtime metadata for one configured memory store inside [`AgentMemoryInfo`](types-reference.md#agentmemoryinfo) (`backend`, `table`, `features`, `locality`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `backend` | `string` | Yes | Configured store driver (e.g. `"sqlite"`, `"pgvector"`, `"qdrant"`). |
| `table` | `string` | Yes | Backing table or collection name. |
| `features` | `string[] \| null` | Yes | Supported features (e.g. `["text", "vector"]`) or `null`. |
| `locality` | `"deployment" \| "region" \| "instance" \| string` | Yes | Data reach: `"deployment"`, `"region"`, or `"instance"`. |

```ts
// af-prelude-version: 2
function isDeploymentScoped(s: AgentMemoryStoreInfo): boolean {
  return s.locality === "deployment";
}
```

### `AgentMemoryInfo`

Memory profile summary attached to [`AgentInfo`](types-reference.md#agentinfo).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stores` | `Record<string, AgentMemoryStoreInfo>` | No | Map of configured store name to `AgentMemoryStoreInfo`. |
| `write` | `string[] \| null` | No | Configured memory write plugin chunks (or `null`). |
| `recall` | `string` | No | Configured recall plugin chunk name. |
| `embed_model` | `string` | No | Default embedding model alias. |
| `rerank_model` | `string` | No | Default rerank model alias. |
| `oversample` | `number` | No | Rerank oversample multiplier (default `4`). |

```ts
// af-prelude-version: 2
function storeNames(m: AgentMemoryInfo): string[] {
  return Object.keys(m.stores || {});
}
```

### `AgentShellInfo`

Resolved shell profile and runtime timeout bounds exposed as `agent.info().shell`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `provider` | `string` | No | Shell profile provider (`"sandbox"`). |
| `environment` | `string` | No | Declared sandbox environment name. |
| `project` | `string` | No | Default workspace project name (`"workspace"` when unset). |
| `workdir` | `string` | No | Default working directory inside the workspace. |
| `network` | `string` | No | Network mode (`"none"` or `"public"`). |
| `timeout` | `number` | No | Effective default command timeout in seconds (profile timeout or deployment default, capped by `max_timeout`). |
| `max_timeout` | `number` | No | Effective maximum synchronous command timeout in seconds (deployment + active tenant guardrail). |
| `background_max_timeout` | `number` | No | Effective maximum background job timeout in seconds (deployment + active tenant guardrail). |
| `ignore` | `string[]` | No | Paths ignored during workspace write-back. |
| `memory_bytes` | `number` | No | Effective job memory cap in bytes. |
| `cpu_limit` | `number` | No | Effective job CPU core cap. |
| `pids` | `number` | No | Effective job process count limit. |
| `tmp_bytes` | `number` | No | Effective `/tmp` and home directory size cap in bytes. |
| `output_bytes` | `number` | No | Effective stdout/stderr stream cap in bytes. |
| `allowed_environments` | `string[]` | No | Tenant-restricted list of allowed sandbox environments when set. |
| `labels` | `string[]` | No | Required remote worker labels. |
| `packages` | `string[]` | No | Profile-level nixpkgs attributes. |
| `env` | `Record<string, string>` | No | Profile environment variables. |

```ts
// af-prelude-version: 2
function shellMaxTimeout(info: AgentInfo): number {
  return info.shell?.max_timeout ?? 600;
}
```

### `AgentInfo`

Effective identity and runtime capabilities returned by [`agent.info`](ops-reference.md#agentinfo).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Configured agent name. |
| `session_id` | `string` | Yes | Session actor ID (`<agent>|<sessionKey>`). |
| `address` | `string` | Yes | Routable address (`"session:" + session_id`). |
| `model` | `string` | Yes | Effective default LLM model for this turn (reflects per-user/turn overrides). |
| `agent_model` | `string` | No | Present when `model` is overridden; holds the agent base model. |
| `instructions` | `string` | Yes | Effective system instructions (hot-reloadable, with per-user paragraph appended if set). |
| `instructions_append` | `string` | No | Present when a per-user profile appends extra instructions. |
| `history_budget` | `number` | Yes | Configured history token budget (defaults to `6000`). |
| `memory` | `AgentMemoryInfo` | Yes | `AgentMemoryInfo` summary (`{}` when unconfigured). |
| `shell` | `AgentShellInfo \| null` | Yes | Resolved [`AgentShellInfo`](types-reference.md#agentshellinfo) (`timeout`, `max_timeout`, `background_max_timeout`, etc.) or `null`. |
| `ssh` | `Record<string, unknown> \| null` | Yes | Resolved SSH profile map (`host`, `user`, `password`, `key_file`, `workdir`, `env`, `allow_host_override`) or `null`. |
| `skills` | `string[] \| null` | Yes | Configured skill allow-list (`string[]`) or `null`. |
| `capabilities` | `string[] \| null` | Yes | Granted capability names (`string[]`) or `null`. |

```ts
// af-prelude-version: 2
function hasCap(info: AgentInfo, cap: string): boolean {
  return (info.capabilities || []).indexOf(cap) >= 0;
}
```

### `AgentConfig`

Deployment configuration returned by [`agent.config`](ops-reference.md#agentconfig) with secrets masked as `{ env }` / `{ cred }` markers.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Configured agent name. |
| `model` | `string` | Yes | Agent base model alias. |
| `instructions_path` | `string` | Yes | Rebased instructions file path (empty when `instructions_prompt` is used). |
| `instructions_prompt` | `string` | No | Shared `prompts` registry key when instructions come from a prompt key. |
| `prompts` | `Record<string, string>` | Yes | Deployment-wide resolved `prompts` registry map (`Record<string, string>`). |
| `extras` | `Record<string, unknown>` | Yes | Deployment `extras` block with secrets masked as `{ env: "VAR" }` / `{ cred: "svc" }`. |
| `goal` | `unknown` | No | Free-form `extras.goal` hoisted to top level (omitted when absent; secrets masked). |

```ts
// af-prelude-version: 2
function getPrompt(cfg: AgentConfig, key: string): string {
  return cfg.prompts[key] || "";
}
```

### `AgentSummary`

Session summary entry returned by [`agent.list`](ops-reference.md#agentlist) (`session_id`, `agent`, optional `parent_id`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `session_id` | `string` | Yes | Visible session ID. |
| `agent` | `string` | Yes | Agent name owning the session. |
| `parent_id` | `string` | No | Parent session ID if spawned. |

```ts
// af-prelude-version: 2
function childSessions(list: AgentSummary[], parentId: string): AgentSummary[] {
  return list.filter((s) => s.parent_id === parentId);
}
```

### `AgentSpawnResult`

Result returned by [`agent.spawn`](ops-reference.md#agentspawn) with the spawned child session's `address`, `session_id`, and `agent` name.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `address` | `string` | Yes | Routable `"session:" + session_id` address. |
| `session_id` | `string` | Yes | Spawned child session ID. |
| `agent` | `string` | Yes | Spawned agent name. |

```ts
// af-prelude-version: 2
function pingSpawned(res: AgentSpawnResult): void {
  agent.send(res.address, { text: "hello child" });
}
```

### `SchedulerTimerRef`

Timer handle `{ id }` returned by [`scheduler.every`](ops-reference.md#schedulerevery), [`scheduler.after`](ops-reference.md#schedulerafter), and [`scheduler.cron`](ops-reference.md#schedulercron).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Timer ID used for matching `msg.payload.timer_id` and `scheduler.cancel(id)`. |

```ts
// af-prelude-version: 2
function cancelLater(ref: SchedulerTimerRef): boolean {
  return scheduler.cancel(ref.id);
}
```

### `UserIdentity`

Channel identity entry (`channel`, `username?`, `name?`) inside [`UserProfile`](types-reference.md#userprofile).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `channel` | `string` | Yes | Linked channel name (e.g. `"telegram"`, `"discord"`). |
| `username` | `string` | No | Channel handle/username when known. |
| `name` | `string` | No | Channel display name when known. |

```ts
// af-prelude-version: 2
function identityLabel(id: UserIdentity): string {
  return id.channel + ":" + (id.username || id.name || "unknown");
}
```

### `UserProfile`

Registered user profile returned by [`user.get`](ops-reference.md#userget), [`user.list`](ops-reference.md#userlist), and (when `registered: true`) [`user.current`](ops-reference.md#usercurrent).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Canonical user UUID. |
| `display_name` | `string` | No | User display name. |
| `identities` | `UserIdentity[]` | Yes | Linked `UserIdentity[]` list. |

```ts
// af-prelude-version: 2
function displayUser(p: UserProfile): string {
  return p.display_name || p.id;
}
```

### `UserCurrent`

Result of [`user.current`](ops-reference.md#usercurrent): `{ registered: false }` or `{ registered: true } & UserProfile`.

| Variant | Shape | Description |
| --- | --- | --- |
| Unregistered | `{ registered: false }` | No linked user identity for this turn. |
| Registered | `{ registered: true } & UserProfile` | Linked user profile (`id`, `display_name?`, `identities`). |

```ts
// af-prelude-version: 2
function currentUserId(): string | null {
  const u: UserCurrent = user.current();
  return u.registered ? u.id : null;
}
```

### `UserInfo`

Deprecated alias for [`UserCurrent`](types-reference.md#usercurrent) (identical type). Prefer `UserCurrent`.

| Alias | Target | Description |
| --- | --- | --- |
| `UserInfo` | `UserCurrent` | Deprecated alias identical to `UserCurrent`. |

```ts
// af-prelude-version: 2
function isRegistered(u: UserInfo): boolean {
  return u.registered;
}
```

### `UserUsageDetails`

Token and quota breakdown when `registered: true` on [`UserUsage`](types-reference.md#userusage), returned by [`user.usage`](ops-reference.md#userusage).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `registered` | `true` | Yes | Always `true` on `UserUsageDetails` (unregistered callers get `{ registered: false }`). |
| `input` | `number` | Yes | Total input tokens consumed. |
| `output` | `number` | Yes | Total output tokens consumed. |
| `cached` | `number` | Yes | Cached tokens read. |
| `reasoning` | `number` | Yes | Reasoning tokens consumed. |
| `calls` | `number` | Yes | Total LLM calls. |
| `failed` | `number` | Yes | Failed LLM calls. |
| `billable` | `number` | Yes | Billable token total. |
| `used` | `number` | No | Tokens used in the active quota window. |
| `in_flight` | `number` | No | Currently reserved in-flight tokens. |
| `limit` | `number` | No | Configured quota ceiling. |
| `unlimited` | `boolean` | No | `true` when no quota cap applies. |
| `remaining` | `number` | No | Remaining tokens in the current window. |

```ts
// af-prelude-version: 2
function hasQuotaRemaining(d: UserUsageDetails): boolean {
  return Boolean(d.unlimited) || (d.remaining || 0) > 0;
}
```

### `UserUsage`

Result returned by [`user.usage`](ops-reference.md#userusage): `{ registered: false }` or [`UserUsageDetails`](types-reference.md#userusagedetails).

| Variant | Shape | Description |
| --- | --- | --- |
| Unregistered | `{ registered: false }` | No linked user identity for this turn. |
| Registered | `UserUsageDetails` | Full token usage and quota standing. |

```ts
// af-prelude-version: 2
function usageSummary(u: UserUsage): string {
  return u.registered ? "calls=" + u.calls + ", billable=" + u.billable : "unregistered";
}
```

### `UserHasCredentialResult`

Result returned by [`user.has_credential`](ops-reference.md#userhascredential) indicating whether `service` is stored for the user (`present`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `service` | `string` | Yes | Queried credential service name. |
| `present` | `boolean` | Yes | `true` if the user has a stored credential for `service`. |

```ts
// af-prelude-version: 2
function ensureUserCred(res: UserHasCredentialResult): void {
  if (!res.present) throw new Error("Missing user credential for " + res.service);
}
```

### `TriggerSpec`

Single trigger definition (`event`, `cron`, `every`) inside [`RuntimeTriggersResult`](types-reference.md#runtimetriggersresult).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Trigger name. |
| `kind` | `"event" \| "cron" \| "every" \| "unknown"` | Yes | Trigger kind: `"event"`, `"cron"`, `"every"`, or `"unknown"`. |
| `run_on_boot` | `boolean` | Yes | Whether the trigger also fires once at startup. |
| `target` | `{ profile: string }` | Yes | Target object `{ profile: string }` naming the target agent. |
| `payload` | `Record<string, unknown> \| null` | Yes | Configured trigger payload map, or `null`. |
| `event` | `{ channel: string; match: string }` | No | Event matcher `{ channel: string, match: string }` when `kind === "event"`. |
| `cron` | `string` | No | Cron expression when `kind === "cron"`. |
| `every` | `string` | No | Interval duration string when `kind === "every"`. |

```ts
// af-prelude-version: 2
function isBootTrigger(tSpec: TriggerSpec): boolean {
  return tSpec.run_on_boot;
}
```

### `RuntimeTriggersResult`

Result returned by [`runtime.triggers`](ops-reference.md#runtimetriggers) containing `ok` and `triggers`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `triggers` | `TriggerSpec[]` | Yes | Boot-snapshotted `TriggerSpec[]` list. |

```ts
// af-prelude-version: 2
function triggerNames(res: RuntimeTriggersResult): string[] {
  return res.triggers.map((tr) => tr.name);
}
```

### `CredentialResult`

Result returned by [`credential.get`](ops-reference.md#credentialget) carrying `ok`, `name`, and raw `value`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `name` | `string` | Yes | Allow-listed credential name. |
| `value` | `string` | Yes | Resolved secret string (never log or echo to users). |

```ts
// af-prelude-version: 2
function bearerHeader(c: CredentialResult): string {
  return "Bearer " + c.value;
}
```

### `MailImapFetchOpts`

Options for [`mail.imap_fetch`](ops-reference.md#mailimapfetch), including server connection, `mailbox`, `unseen`, `limit`, and per-user `auth: { service }`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `host` | `string` | Yes | IMAP server hostname (subject to `net` ACL and credential `allowed_hosts`). |
| `port` | `number` | No | IMAP port (defaults to `993`, implicit TLS). |
| `user` | `string` | Yes | IMAP login username. |
| `mailbox` | `string` | No | Mailbox folder (defaults to `"INBOX"`). |
| `unseen` | `boolean` | No | Only fetch unseen messages when `true` (default `false`). |
| `limit` | `number` | No | Max most-recent messages to fetch (default `10`). |
| `auth` | `AuthRef` | Yes | Stored credential reference (`AuthRef`) for the IMAP password. |

```ts
// af-prelude-version: 2
const imapOpts: MailImapFetchOpts = {
  host: "imap.example.com",
  port: 993,
  user: "bot@example.com",
  mailbox: "INBOX",
  unseen: true,
  limit: 20,
  auth: { service: "mail" },
};
```

### `MailImapMessage`

Single email message returned inside [`MailImapFetchResult`](types-reference.md#mailimapfetchresult) (`seq`, `uid`, `flags`, `subject`, `from`, `to`, RFC 3339 `date`, and `body` truncated at 256 KiB).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seq` | `number` | Yes | IMAP sequence number. |
| `uid` | `number` | Yes | IMAP UID (`0` if not requested/sent by server). |
| `flags` | `string[] \| null` | Yes | Message flags or `null` (not requested by default). |
| `subject` | `string` | No | Decoded Subject header. |
| `from` | `string` | No | Sender address string. |
| `to` | `string[]` | No | Recipient address list. |
| `date` | `string` | No | RFC 3339 timestamp string. |
| `body` | `string` | No | Raw RFC 822 message body (truncated at 256 KiB). |

```ts
// af-prelude-version: 2
function subjectLine(m: MailImapMessage): string {
  return (m.subject || "(no subject)") + " <" + (m.from || "unknown") + ">";
}
```

### `MailImapFetchResult`

Result returned by [`mail.imap_fetch`](ops-reference.md#mailimapfetch) carrying `ok`, `mailbox`, `count`, and `messages`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `mailbox` | `string` | Yes | Mailbox name queried. |
| `count` | `number` | Yes | Number of messages returned. |
| `messages` | `MailImapMessage[]` | Yes | Fetched `MailImapMessage[]`. |

```ts
// af-prelude-version: 2
function latestSubject(res: MailImapFetchResult): string {
  return res.messages.length > 0 ? (res.messages[0].subject || "") : "";
}
```

### `MailSmtpSendOpts`

Options for [`mail.smtp_send`](ops-reference.md#mailsmtpsend), specifying SMTP server, `from`, `to`, `subject`, `text_body` / `body`, and per-user `auth: { service }`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `host` | `string` | Yes | SMTP server hostname. |
| `port` | `number` | No | SMTP port (defaults to `465` implicit TLS; other ports use STARTTLS). |
| `user` | `string` | Yes | SMTP login username. |
| `from` | `string` | Yes | Envelope/header From address. |
| `to` | `string[]` | Yes | Recipient email addresses. |
| `subject` | `string` | No | Email subject line. |
| `text_body` | `string` | No | Plain-text email body (takes precedence over `body`). |
| `body` | `string` | No | Fallback alias for `text_body`. |
| `auth` | `AuthRef` | Yes | Stored credential reference (`AuthRef`) for the SMTP password. |

```ts
// af-prelude-version: 2
const smtpOpts: MailSmtpSendOpts = {
  host: "smtp.example.com",
  port: 587,
  user: "bot@example.com",
  from: "bot@example.com",
  to: ["alice@example.com"],
  subject: "Status",
  text_body: "All checks passed.",
  auth: { service: "mail" },
};
```

### `MailSmtpSendResult`

Result returned by [`mail.smtp_send`](ops-reference.md#mailsmtpsend), reporting `ok` and `sent` recipient count.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `sent` | `number` | Yes | Number of recipients accepted. |

```ts
// af-prelude-version: 2
function didSendAll(res: MailSmtpSendResult, expected: number): boolean {
  return res.ok && res.sent === expected;
}
```

## Search, Browser & OS

### `SearchWebOpts`

Options for [`search.web`](ops-reference.md#searchweb): `engine`, `count`, and `time_range` (`"OneDay"`, `"OneWeek"`, `"OneMonth"`, `"OneYear"`, or `"YYYY-MM-DD..YYYY-MM-DD"`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `engine` | `string` | No | Engine driver name (defaults to configured `search.default`). |
| `count` | `number` | No | Requested result count (default `5`-`10`, capped per driver). |
| `time_range` | `"OneDay" \| "OneWeek" \| "OneMonth" \| "OneYear" \| `${string}..${string}` \| string` | No | Recency filter (`"OneDay"`, `"OneWeek"`, `"OneMonth"`, `"OneYear"`, or `"YYYY-MM-DD..YYYY-MM-DD"`, honored by `doubao`/`stackoverflow`/`github`/`youtube`). |

```ts
// af-prelude-version: 2
const searchOpts: SearchWebOpts = { engine: "google", count: 5, time_range: "OneWeek" };
```

### `SearchWebResult`

Single search hit inside [`SearchWebResponse`](types-reference.md#searchwebresponse) (`title`, `url`, `site`, `summary`, `snippet`, `content`, `published`, `score`, `engine`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | `string` | Yes | Result title. |
| `url` | `string` | No | Result URL. |
| `site` | `string` | No | Source site/domain name. |
| `summary` | `string` | No | Engine summary text. |
| `snippet` | `string` | No | Short excerpt snippet. |
| `content` | `string` | No | Extended content excerpt when provided. |
| `published` | `string` | No | Publication date string. |
| `score` | `number` | No | Relevance score. |
| `engine` | `string` | No | Engine that produced this hit. |

```ts
// af-prelude-version: 2
function formatSearchHit(hit: SearchWebResult): string {
  return hit.title + " - " + (hit.url || "");
}
```

### `SearchWebResponse`

Response returned by [`search.web`](ops-reference.md#searchweb) containing `ok`, `query`, `engine`, `count`, `results`, and `time_cost_ms`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `query` | `string` | Yes | Executed query string. |
| `engine` | `string` | Yes | Engine used. |
| `count` | `number` | Yes | Number of returned results. |
| `results` | `SearchWebResult[]` | Yes | Array of `SearchWebResult`. |
| `time_cost_ms` | `number` | Yes | Search latency in milliseconds. |

```ts
// af-prelude-version: 2
function hitTitles(res: SearchWebResponse): string[] {
  return res.results.map((r) => r.title);
}
```

### `SearchEnginesResult`

Result returned by [`search.engines`](ops-reference.md#searchengines) listing configured `engines` and the `default` engine name.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `engines` | `string[]` | Yes | Configured search engine names. |
| `default` | `string` | Yes | Default search engine name. |

```ts
// af-prelude-version: 2
function pickEngine(info: SearchEnginesResult): string {
  return info.default || info.engines[0] || "";
}
```

### `BrowserOpenOpts`

Options for [`browser.open`](ops-reference.md#browseropen): initial `url`, `wait_until`, `timeout_ms`, `user_agent`, `viewport_width`, and `viewport_height`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string` | No | Optional initial URL to navigate to. |
| `wait_until` | `"load" \| "domcontentloaded" \| "networkidle" \| "commit" \| string` | No | Navigation event (`"load"` default, `"domcontentloaded"`, `"networkidle"`, `"commit"`, `"networkidle0"`, `"networkidle2"`). |
| `timeout_ms` | `number` | No | Operation timeout in **milliseconds** (default `30000`). |
| `user_agent` | `string` | No | Custom User-Agent string. |
| `viewport_width` | `number` | No | Viewport width in pixels. |
| `viewport_height` | `number` | No | Viewport height in pixels. |

```ts
// af-prelude-version: 2
const openOpts: BrowserOpenOpts = {
  url: "https://example.com",
  wait_until: "networkidle",
  timeout_ms: 15000,
  viewport_width: 1440,
  viewport_height: 900,
};
```

### `BrowserPageInfo`

Page handle info returned by [`browser.open`](ops-reference.md#browseropen) (`ok`, `handle`, `id`, `url`, `title`, `status`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `handle` | `string` | Yes | Page handle passed to subsequent `browser.*` calls. |
| `id` | `string` | Yes | Internal page identifier. |
| `url` | `string` | No | Current page URL (`""` when blank). |
| `title` | `string` | No | Current page title (`""` when empty). |
| `status` | `number` | No | HTTP status of initial navigation (`0` if none). |

```ts
// af-prelude-version: 2
function openAndReadTitle(url: string): string {
  const page: BrowserPageInfo = browser.open({ url });
  try {
    return page.title || "";
  } finally {
    browser.close(page.handle);
  }
}
```

### `BrowserGotoOpts`

Navigation options for [`browser.goto`](ops-reference.md#browsergoto) (`wait_until`, `timeout_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `wait_until` | `"load" \| "domcontentloaded" \| "networkidle" \| "commit" \| string` | No | Navigation readiness event (default `"load"`). |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const gotoOpts: BrowserGotoOpts = { wait_until: "domcontentloaded", timeout_ms: 10000 };
```

### `BrowserGotoResult`

Result returned by [`browser.goto`](ops-reference.md#browsergoto) (`ok`, `url`, `title`, `status`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `url` | `string` | Yes | Final URL after redirects. |
| `title` | `string` | No | Document title. |
| `status` | `number` | No | HTTP status code. |

```ts
// af-prelude-version: 2
function isHttpOk(res: BrowserGotoResult): boolean {
  return res.ok && (res.status || 200) < 400;
}
```

### `BrowserClickOpts`

Click options for [`browser.click`](ops-reference.md#browserclick) (`button`, `click_count`, `timeout_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `button` | `"left" \| "right" \| "middle" \| string` | No | Mouse button (`"left"` default, `"right"`, `"middle"`). |
| `click_count` | `number` | No | Click count (default `1`). |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const clickOpts: BrowserClickOpts = { button: "left", click_count: 2, timeout_ms: 3000 };
```

### `BrowserTypeOpts`

Typing options for [`browser.type`](ops-reference.md#browsertype) (`delay_ms`, `timeout_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `delay_ms` | `number` | No | Per-keystroke delay in **milliseconds** (default `0`). |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const typeOpts: BrowserTypeOpts = { delay_ms: 20, timeout_ms: 5000 };
```

### `BrowserActionOpts`

Timeout options (`timeout_ms`) for [`browser.fill`](ops-reference.md#browserfill) and [`browser.press`](ops-reference.md#browserpress).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const actionOpts: BrowserActionOpts = { timeout_ms: 4000 };
```

### `BrowserWaitOpts`

Wait options for [`browser.wait_for`](ops-reference.md#browserwaitfor) (`state`: `"visible" | "hidden" | "attached" | "detached"`, `timeout_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `"visible" \| "hidden" \| "attached" \| "detached" \| string` | No | Target element state (`"visible"` default, `"hidden"`, `"attached"`, `"detached"`). |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const waitOpts: BrowserWaitOpts = { state: "visible", timeout_ms: 8000 };
```

### `BrowserContentOpts`

Extraction options for [`browser.content`](ops-reference.md#browsercontent) (`mode`: `"text" | "html" | "markdown" | "links"`, `max_chars`, `save_to`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `mode` | `"text" \| "html" \| "markdown" \| "links"` | No | Extraction mode (`"text"` default, `"html"`, `"markdown"`, `"links"`). |
| `max_chars` | `number` | No | Max bytes/chars (default `20000`; `<= 0` or `> 2 MiB` caps at 2 MiB). |
| `save_to` | `string` | No | Save extracted content to session scratch (ignored when `mode === "links"` or content is empty). |

```ts
// af-prelude-version: 2
const contentOpts: BrowserContentOpts = { mode: "markdown", max_chars: 12000, save_to: "article.md" };
```

### `BrowserLink`

Single `{ text, href }` item returned in `links` when calling [`browser.content`](ops-reference.md#browsercontent) with `mode: "links"`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string` | Yes | Anchor text (truncated at 200 chars). |
| `href` | `string` | Yes | Resolved link URL. |

```ts
// af-prelude-version: 2
function externalLinks(links: BrowserLink[]): string[] {
  return links.map((l) => l.href).filter((h) => h.indexOf("https://") === 0);
}
```

### `BrowserContentResult`

Result returned by [`browser.content`](ops-reference.md#browsercontent), carrying extracted `text`/`html`/`markdown`/`links` and optional scratch `saved` metadata.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `url` | `string` | Yes | Current page URL. |
| `title` | `string` | No | Current page title. |
| `mode` | `string` | Yes | Extraction mode used. |
| `text` | `string` | No | Plain text when `mode === "text"`. |
| `html` | `string` | No | HTML markup when `mode === "html"`. |
| `markdown` | `string` | No | Markdown conversion when `mode === "markdown"`. |
| `links` | `BrowserLink[] \| null` | No | Extracted `BrowserLink[]` (max 500) when `mode === "links"`. |
| `count` | `number` | No | Number of links returned. |
| `chars` | `number` | No | Length of extracted output. |
| `truncated` | `boolean` | No | `true` if truncated by `max_chars` or link limit. |
| `saved` | `ScratchSaveInfo` | No | Scratch metadata when `save_to` succeeded (`ScratchSaveInfo`). |
| `save_error` | `string` | No | Scratch save error message if `save_to` failed. |

```ts
// af-prelude-version: 2
function pickText(res: BrowserContentResult): string {
  return res.markdown || res.text || "";
}
```

### `BrowserScreenshotOpts`

Screenshot options for [`browser.screenshot`](ops-reference.md#browserscreenshot) (`full_page`, `format`, `save_to`, `base64`, `timeout_ms`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `full_page` | `boolean` | No | Capture full scrollable page when `true` (default `false`). |
| `format` | `"png" \| "jpeg"` | No | Image format (`"png"` default, `"jpeg"`, or `"jpg"`). |
| `save_to` | `string` | No | Overrides default `screenshot-<id>.<ext>` scratch name when `files` is enabled. |
| `base64` | `boolean` | No | Include `data_base64` inline when `true` (capped at 2 MiB raw image). |
| `timeout_ms` | `number` | No | Timeout in **milliseconds** (default `30000`). |

```ts
// af-prelude-version: 2
const shotOpts: BrowserScreenshotOpts = { full_page: false, format: "png", save_to: "view.png" };
```

### `BrowserScreenshotResult`

Result returned by [`browser.screenshot`](ops-reference.md#browserscreenshot) (`ok`, `url`, `format`, `mime`, `size`, optional `handle`/`path`/`data_base64`/`saved`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |
| `url` | `string` | Yes | Page URL at capture time. |
| `format` | `string` | Yes | Image format (`"png"` or `"jpeg"`). |
| `mime` | `string` | Yes | Image MIME type. |
| `size` | `number` | Yes | Image byte size. |
| `handle` | `string` | No | Blob handle when auto-saved to scratch. |
| `path` | `string` | No | Scratch path when saved. |
| `data_base64` | `string` | No | Inline base64 image when `base64: true` and `size <= 2 MiB`. |
| `base64_truncated` | `boolean` | No | `true` if image exceeded 2 MiB so `data_base64` was omitted. |
| `saved` | `ScratchSaveInfo` | No | Scratch save metadata (`ScratchSaveInfo`). |
| `save_error` | `string` | No | Scratch save error if saving failed. |

```ts
// af-prelude-version: 2
function shotHandle(res: BrowserScreenshotResult): string | undefined {
  return res.handle || res.saved?.handle;
}
```

### `BrowserOKResult`

Standard `{ ok: boolean }` acknowledgement returned by [`browser.click`](ops-reference.md#browserclick), [`browser.fill`](ops-reference.md#browserfill), [`browser.type`](ops-reference.md#browsertype), [`browser.press`](ops-reference.md#browserpress), [`browser.wait_for`](ops-reference.md#browserwaitfor), and [`browser.close`](ops-reference.md#browserclose).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | `true` on success. |

```ts
// af-prelude-version: 2
function ensureBrowserOK(res: BrowserOKResult): void {
  if (!res.ok) throw new Error("browser action failed");
}
```

### `OSDateFields`

Calendar breakdown returned by [`os.date`](ops-reference.md#osdate) when called without a format string or with `""` / `"*t"` / `"!*t"`.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `year` | `number` | Yes | 4-digit UTC year. |
| `month` | `number` | Yes | UTC month (`1` to `12`). |
| `day` | `number` | Yes | UTC day of month (`1` to `31`). |
| `hour` | `number` | Yes | UTC hour (`0` to `23`). |
| `min` | `number` | Yes | UTC minute (`0` to `59`). |
| `sec` | `number` | Yes | UTC second (`0` to `59`). |
| `wday` | `number` | Yes | Day of week (`1` = Sunday .. `7` = Saturday, Lua convention). |
| `yday` | `number` | Yes | Day of year (`1` to `366`). |
| `isdst` | `boolean` | Yes | Always `false` (UTC has no DST). |

```ts
// af-prelude-version: 2
function currentYearUTC(): number {
  const d: OSDateFields = os.date();
  return d.year;
}
```

## Router & Global Surface

### `RouterState`

Durable key-value store interface exposed at `router.state` inside `gateway.route` scripts ([`router.state.get`](ops-reference.md#routerstateget), [`router.state.set`](ops-reference.md#routerstateset), [`router.state.delete`](ops-reference.md#routerstatedelete), [`router.state.list`](ops-reference.md#routerstatelist)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `get` | `get<T = unknown>(key: string): T \| null` | Yes | Reads a stored JSON value (`T | null`). |
| `set` | `set(key: string, value: unknown, opts?: { ttl_seconds?: number }): boolean` | Yes | Writes a JSON value (max 64 KiB; `null`/`undefined` rejected; key max 128 chars; `opts.ttl_seconds` default 30d, `0` = permanent). |
| `delete` | `delete(key: string): boolean` | Yes | Removes a key and returns `true` if deleted. |
| `list` | `list(prefix?: string): Record<string, unknown>` | Yes | Lists up to 1,000 matching key-value pairs under `prefix`. |

```ts
// af-prelude-version: 2
function readRouteCount(state: RouterState, key: string): number {
  return state.get<number>(key) ?? 0;
}
```

### `RouterInboxItem`

Inbound item returned by `session.inbox()` inside a `gateway.route` script ([`router: session.inbox & deliver`](ops-reference.md#router-sessioninbox--deliver)).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `agent` | `string` | Yes | Configured target agent name. |
| `message` | `Message` | Yes | Inbound `Message` envelope to route. |

```ts
// af-prelude-version: 2
function describeRouteItem(item: RouterInboxItem): string {
  return item.agent + " <- " + item.message.from;
}
```

### `RouterDeliverOp`

Op payload passed to `af.op(...)` inside a `gateway.route` script to deliver a message to a target session key (`type: "deliver"`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `"deliver"` | Yes | Always `"deliver"`. |
| `agent` | `string` | Yes | Target agent name. |
| `key` | `string` | Yes | Session routing key. |
| `message` | `Message` | Yes | `Message` envelope to deliver. |
| `kind` | `"ephemeral" \| string` | No | Optional `"ephemeral"` for single-turn sessions. |
| `identity_group` | `string` | No | Optional group ID for group-scoped membership isolation (cannot combine with `kind: "ephemeral"`). |

```ts
// af-prelude-version: 2
function deliverToChat(item: RouterInboxItem, key: string): void {
  const op: RouterDeliverOp = {
    type: "deliver",
    agent: item.agent,
    key,
    message: item.message,
  };
  af.op({ ...op });
}
```

### `RouterGlobals`

Complete global surface available inside `gateway.route` routing scripts (`router.state`, `session.inbox`, `af`, `log`, `runtime`, `json`).

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `router` | `{ readonly state: RouterState; }` | Yes | Exposes `router.state` (`RouterState`). |
| `session` | `{ inbox(): RouterInboxItem; }` | Yes | Exposes only `session.inbox(): RouterInboxItem` in router scripts. |
| `af` | `SandclaveGlobals["af"]` | Yes | Prelude version (`af.version`) and `af.op()` bridge. |
| `log` | `SandclaveGlobals["log"]` | Yes | Structured logging (`debug`, `info`, `warn`, `error`). |
| `runtime` | `SandclaveGlobals["runtime"]` | Yes | Exposes `runtime.triggers()`. |
| `json` | `SandclaveGlobals["json"]` | Yes | `json.encode` / `json.decode`. |

```ts
// af-prelude-version: 2
function useRouterGlobals(g: RouterGlobals): void {
  const item = g.session.inbox();
  g.log.info("routing message for " + item.agent);
}
```

### `SandclaveGlobals`

Complete Prelude v2 global namespace surface injected into agent loop VMs.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `json` | `{ encode, decode }` | Yes | `json.encode` / `json.decode` (see [json](ops-reference.md#json)). |
| `af` | `{ version: 2, op }` | Yes | `af.version` (`2`) and `af.op()` (see [af](ops-reference.md#af)). |
| `session` | `{ inbox, send, reply, send_delta, push, push_user, skip, exit, state }` | Yes | Mailbox, replies, push, control flow, and `session.state` (see [session](ops-reference.md#session)). |
| `log` | `{ debug, info, warn, error }` | Yes | Structured logging (see [log](ops-reference.md#log)). |
| `time` | `{ sleep }` | Yes | `time.sleep` (see [time](ops-reference.md#time)). |
| `agent` | `{ info, config, send, request, reply, list, spawn }` | Yes | Identity, config, peer messaging, and spawning (see [agent](ops-reference.md#agent)). |
| `scheduler` | `{ every, after, cron, cancel }` | Yes | Session timers and cron (see [scheduler](ops-reference.md#scheduler)). |
| `store` | `{ put, get, query, delete, scopes }` | Yes | Raw key-value/vector store ops (see [store](ops-reference.md#store)). |
| `user` | `{ current, usage, has_credential, get, list }` | Yes | User profile, usage, and credential checks (see [user](ops-reference.md#user)). |
| `memory` | `{ write, recall, turns }` | Yes | Routed `memory.write`, `memory.recall`, and `memory.turns` (see [memory](ops-reference.md#memory)). |
| `tool` | `{ use, builtin, def }` | Yes | Register [standard tools](standard-tools.md) or declare [custom handlers](ops-reference.md#tooldef). |
| `tools` | `{ list, run }` | Yes | `tools.list` / `tools.run` (see [tools](ops-reference.md#toolslist)). |
| `shell` | `{ run, start, status, cancel, packages }` | Yes | One-shot & background sandbox jobs and Nix packages (see [shell](ops-reference.md#shell)). |
| `ssh` | `{ spawn, exec, read, write, close }` | Yes | Persistent remote SSH handles (see [ssh](ops-reference.md#ssh)). |
| `http` | `{ request, get, post }` | Yes | ACL-guarded outbound HTTP (see [http](ops-reference.md#http)). |
| `os` | `{ env, time, date }` | Yes | `os.env`, `os.time`, `os.date` (see [os](ops-reference.md#os)). |
| `search` | `{ engines, web }` | Yes | Native web search engines (see [search](ops-reference.md#search)). |
| `browser` | `{ open, goto, click, fill, type, press, wait_for, content, screenshot, eval, close }` | Yes | Isolated Playwright browser automation (see [browser](ops-reference.md#browser)). |
| `runtime` | `{ triggers }` | Yes | `runtime.triggers` (see [runtime](ops-reference.md#runtime)). |
| `credential` | `{ get }` | Yes | Allow-listed engine credentials (see [credential](ops-reference.md#credential)). |
| `mail` | `{ imap_fetch, smtp_send }` | Yes | IMAP fetch & SMTP send (see [mail](ops-reference.md#mail)). |
| `llm` | `{ chat, forward, embed, rerank, decide, stream }` | Yes | Chat, stream, forward, embed, rerank, decide (see [llm](ops-reference.md#llm)). |
| `openai` | `{ request }` | Yes | `openai.request` (see [openai](ops-reference.md#openai)). |
| `files` | `{ put, meta, read, grep, patch, list, projects, delete, commit, checkout, scratch }` | Yes | Project trees, commits, and `files.scratch` (see [files](ops-reference.md#files)). |

```ts
// af-prelude-version: 2
function runtimeVersion(g: SandclaveGlobals): number {
  return g.af.version;
}
```
