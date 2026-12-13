# Types Reference & Examples

Complete guide and TypeScript usage examples for every exported `interface` and `type` alias in [ts/af.d.ts](ts/af.d.ts). All scripts use Prelude v2 (`// af-prelude-version: 2`); TypeScript type annotations are stripped in Go before execution in QuickJS-NG.

See [Ops reference & examples](ops-reference.md) for every operation, and [Loop API reference](loops-reference.md) for architecture and runtime rules.

## Shared Primitives

### `AuthRef`

References a host-injected stored credential service name without exposing the secret value inside the JS VM. Used by [`http.request`](ops-reference.md#httprequest), [`mail.imap_fetch`](ops-reference.md#mailimap_fetch), and [`mail.smtp_send`](ops-reference.md#mailsmtp_send).

```ts
// af-prelude-version: 2
const auth: AuthRef = { service: "github" };
const res = http.get("https://api.github.com/user", { auth });
```

### `MediaPart`

Descriptor for a text or media attachment (`"text"`, `"image"`, `"audio"`, `"video"`, `"file"`). Inbound channel attachments carry blob `handle`s (`"media:<sha256>"`) so raw bytes stay outside the JS VM until resolved at provider/channel boundaries in [`session.send`](ops-reference.md#sessionsend), [`llm.chat`](ops-reference.md#llmchat), or [`llm.embed`](ops-reference.md#llmembed).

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

Response object returned by [`http.request`](ops-reference.md#httprequest), [`http.get`](ops-reference.md#httpget), and [`http.post`](ops-reference.md#httppost), including status, headers, body, truncation flag, and optional scratch `saved` metadata.

```ts
// af-prelude-version: 2
function parseJsonResponse(res: HTTPResponse): unknown {
  if (!res.ok) throw new Error("HTTP " + res.status);
  return json.decode(res.body);
}
```

## Safety Script Filters

Safety script filters (`safety.script_filters`) execute in a bare pure-ES QuickJS-NG VM **without** the Sandclave prelude (`session`, `llm`, `http`, `log`, `json` do not exist there).

### `SafetyIngressInput`

Input object passed to an ingress safety filter `ingress(input)` hook containing the inbound `message`, `source`, `session_id`, and `annotations`.

```ts
function inspectIngress(input: SafetyIngressInput): string {
  return "[" + input.source + "] " + input.message;
}
```

### `SafetyIngressResult`

Return value of an ingress safety filter hook: rewrite `text`, `drop` / `skip` the turn with a `refusal`, `redirect` / `model` override, attach `directives`, or add `annotations`.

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

```ts
function readEgressText(input: SafetyEgressInput): string {
  return input.text.trim();
}
```

### `SafetyEgressResult`

Return value of an egress safety filter hook: rewrite `text`, or `drop` the outbound reply with an optional `fallback` and `reason`.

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

```ts
const ingress: SafetyIngressHook = (input) => {
  if (!input.message) return { drop: true, reason: "empty" };
  return { text: input.message.trim() };
};
```

### `SafetyEgressHook`

Function signature for a `safety.script_filters` egress hook exported as `egress(input)`.

```ts
const egress: SafetyEgressHook = (input) => {
  return { text: input.text, annotations: { sanitized: true } };
};
```

## Session, Messages & LLM

### `Provenance`

Origin metadata on a [`Message`](types-reference.md#message), identifying `kind` (`"channel"`, `"agent"`, `"scheduler"`, `"system"`, `"timer"`, `"shell"`), `principal`, optional `user_uuid`, `membership_uuid`, and `request_id` (used by [`agent.reply`](ops-reference.md#agentreply)).

```ts
// af-prelude-version: 2
function isMaintenanceTurn(p?: Provenance): boolean {
  return p?.kind === "system" || p?.kind === "scheduler";
}
```

### `Message`

Mailbox item returned by [`session.inbox`](ops-reference.md#sessioninbox) and [`agent.request`](ops-reference.md#agentrequest), carrying `id`, `type`, `from`, optional `text`, `channel`, `reply_to`, `payload`, `attachments`, and `provenance`.

```ts
// af-prelude-version: 2
function summarizeMessage(msg: Message): string {
  return msg.type + " from " + msg.from + ": " + (msg.text || "");
}
```

### `SessionSendOpts`

Optional settings for [`session.send`](ops-reference.md#sessionsend) and [`session.push`](ops-reference.md#sessionpush), carrying `attachments` (`MediaPart[]`).

```ts
// af-prelude-version: 2
const sendOpts: SessionSendOpts = {
  attachments: [{ type: "image", mime: "image/png", handle: "media:1234", name: "plot.png" }],
};
session.send("Attached plot.", sendOpts);
```

### `ChatMessage`

One turn in a model conversation passed to [`llm.chat`](ops-reference.md#llmchat), [`llm.stream`](ops-reference.md#llmstream), [`llm.forward`](ops-reference.md#llmforward), or [`token_budget`](ops-reference.md#token_budget). Supports plain `content`, multimodal `parts`, `tool_calls`, `tool_call_id`/`tool_result`, and `thinking_blocks`.

```ts
// af-prelude-version: 2
const history: ChatMessage[] = [
  { role: "system", content: "You are concise." },
  { role: "user", parts: [{ type: "text", text: "Summarize this." }] },
];
```

### `ToolCallSpec`

Represents a model-requested tool invocation on [`ChatResponse`](types-reference.md#chatresponse) or [`ReplySpec`](types-reference.md#replyspec), carrying `id`, `name`, decoded `args`, and raw `arguments` JSON text.

```ts
// af-prelude-version: 2
function dispatchToolCall(call: ToolCallSpec): unknown {
  return tools.run(call.name, call.args || {});
}
```

### `Usage`

Token accounting object (`input`, `output`, optional `cached`, `cache_write`, `reasoning`) returned by [`llm.chat`](ops-reference.md#llmchat), [`llm.embed`](ops-reference.md#llmembed), and [`llm.decide`](ops-reference.md#llmdecide).

```ts
// af-prelude-version: 2
function totalTokens(u: Usage): number {
  return u.input + u.output + (u.reasoning || 0);
}
```

### `ChatResponse`

Response returned by [`llm.chat`](ops-reference.md#llmchat) and [`llm.forward`](ops-reference.md#llmforward), containing `text`, `thinking`, `thinking_blocks`, `tool_calls`, `finish_reason`, `usage`, and optional `media`.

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

```ts
// af-prelude-version: 2
function formatFrame(ev: StreamEvent): string {
  return ev.error ? "ERROR: " + ev.error : (ev.delta || "");
}
```

### `LLMStream`

ES6 `IterableIterator<string>` with `.close()` returned by [`llm.stream`](ops-reference.md#llmstream). Breaking out of `for...of` closes the stream automatically.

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

```ts
// af-prelude-version: 2
const defs: LLMToolSpec[] = [
  { name: "echo", description: "Echo text", parameters: { type: "object", properties: { text: { type: "string" } } } },
];
```

### `ToolDefSpec`

Argument to [`tool.def`](ops-reference.md#tooldef) for declaring a script-implemented tool. Note that `ToolDefSpec` uses `params` (unlike `ToolSpec`/`FlatToolSpec`, which use `parameters`).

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

### `ToolRunOpts`

Optional settings passed to [`tools.run`](ops-reference.md#toolsrun), carrying a durable `idempotency_key` for side-effecting tool invocations.

```ts
// af-prelude-version: 2
const runOpts: ToolRunOpts = { idempotency_key: "charge-order-42" };
tools.run("billing:charge", { order_id: 42 }, runOpts);
```

### `LLMThinkingLevel`

Reasoning effort level (`"off" | "low" | "medium" | "high" | "xhigh" | "max"`) accepted by [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams).

```ts
// af-prelude-version: 2
const level: LLMThinkingLevel = "medium";
llm.chat([{ role: "user", content: "Solve this step by step." }], { thinking: level });
```

### `LLMToolChoice`

Controls tool selection in [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams): `"auto"`, `"none"`, `"required"`, `"function:<name>"`, `{ name }`, or `{ type: "function", function: { name } }`.

```ts
// af-prelude-version: 2
const choice: LLMToolChoice = "function:get_weather";
llm.chat([{ role: "user", content: "Weather in Tokyo?" }], { tools: tools.list(), tool_choice: choice });
```

### `LLMResponseFormat`

Constrains model output structure (`"text"`, `"json_object"`, or `"json_schema"` in nested or flat form) in [`LLMChatOpts`](types-reference.md#llmchatopts) and [`LLMForwardParams`](types-reference.md#llmforwardparams).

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

```ts
// af-prelude-version: 2
function firstVector(res: LLMEmbedResult): number[] {
  return res.vectors[0] || [];
}
```

### `LLMRerankOpts`

Options for [`llm.rerank`](ops-reference.md#llmrerank), selecting the `provider: rerank` `model` alias and optional `top_n` cap.

```ts
// af-prelude-version: 2
const rerankOpts: LLMRerankOpts = { model: "rerank", top_n: 3 };
```

### `LLMRerankItem`

Single scored document entry (`index`, `score`) inside [`LLMRerankResult`](types-reference.md#llmrerankresult). `index` is 0-based into the input `documents` array.

```ts
// af-prelude-version: 2
function isStrongMatch(item: LLMRerankItem): boolean {
  return item.score >= 0.7;
}
```

### `LLMRerankResult`

Result object returned by [`llm.rerank`](ops-reference.md#llmrerank), holding ordered [`LLMRerankItem`](types-reference.md#llmrerankitem) entries in `results`.

```ts
// af-prelude-version: 2
function topIndices(res: LLMRerankResult): number[] {
  return res.results.map((r) => r.index);
}
```

### `LLMDecideOpts`

Options for [`llm.decide`](ops-reference.md#llmdecide), specifying an optional `model` alias.

```ts
// af-prelude-version: 2
const decideOpts: LLMDecideOpts = { model: "classifier" };
```

### `DecisionQuestion`

Question specification for [`llm.decide`](ops-reference.md#llmdecide), supporting `"boolean"`, `"choice"`, or `"score"` evaluations with `instructions` and criteria/choices/levels.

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

```ts
// af-prelude-version: 2
function isHighConfidenceYes(ans: DecisionAnswer): boolean {
  return ans.type === "boolean" && ans.value === true && (ans.probability || 0) >= 0.85;
}
```

### `DecisionResponse`

Response returned by [`llm.decide`](ops-reference.md#llmdecide), containing `model`, keyed `answers`, and token `usage`.

```ts
// af-prelude-version: 2
function readDecision(res: DecisionResponse, key: string): DecisionAnswer | undefined {
  return res.answers[key];
}
```

### `OpenAIRequestParams`

Normalized sampling parameters nested inside [`OpenAIRequest`](types-reference.md#openairequest).

```ts
// af-prelude-version: 2
function effectiveMaxTokens(p: OpenAIRequestParams): number {
  return p.max_tokens || 2048;
}
```

### `OpenAIRequest`

Read-only inbound OpenAI-compatible request returned by [`openai.request`](ops-reference.md#openairequest).

```ts
// af-prelude-version: 2
function requestedStreaming(): boolean {
  return openai.request().stream;
}
```

## Sandbox Shell, SSH & Files

### `WorkspaceSkip`

Entry in `skipped` on [`ExecResult`](types-reference.md#execresult) and [`SandboxJob`](types-reference.md#sandboxjob) reporting a sandbox file change that could not be written back and why.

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

```ts
// af-prelude-version: 2
function summarizePackages(res: ShellPackagesResult): string {
  return res.project + ": " + res.effective_packages.join(", ");
}
```

### `ExecResult`

Result returned by [`shell.run`](ops-reference.md#shellrun) with `stdout`, `stderr`, `exit_code`, `duration_ms`, `timed_out`, `truncated`, and workspace write-back deltas (`changed`, `deleted`, `conflicts`, `skipped`).

```ts
// af-prelude-version: 2
function assertCleanRun(res: ExecResult): string {
  if (!res.ok || res.exit_code !== 0) throw new Error(res.stderr || "command failed");
  return res.stdout;
}
```

### `SandboxJob`

Status snapshot returned by [`shell.start`](ops-reference.md#shellstart), [`shell.status`](ops-reference.md#shellstatus), and [`shell.cancel`](ops-reference.md#shellcancel).

```ts
// af-prelude-version: 2
function isTerminalJob(job: SandboxJob): boolean {
  return job.state === "finished" || job.state === "failed" || job.state === "cancelled";
}
```

### `SSHSpawnOpts`

Options for [`ssh.spawn`](ops-reference.md#sshspawn), inheriting `agents.<name>.ssh` defaults and supporting project checkout (`project`, `ref`, `volumes`, `scratch_mount`).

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

```ts
// af-prelude-version: 2
function isSSHRunning(state: SSHHandleState): boolean {
  return state === 1;
}
```

### `SSHHandle`

Open SSH session handle returned by [`ssh.spawn`](ops-reference.md#sshspawn), passed to [`ssh.exec`](ops-reference.md#sshexec), [`ssh.read`](ops-reference.md#sshread), [`ssh.write`](ops-reference.md#sshwrite), and [`ssh.close`](ops-reference.md#sshclose).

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

```ts
// af-prelude-version: 2
const execOpts: SSHExecOpts = { timeout: 30 };
```

### `SSHExecResult`

Output returned by [`ssh.exec`](ops-reference.md#sshexec) (`stdout`, `stderr`, `exit_code`, `duration_ms`).

```ts
// af-prelude-version: 2
function checkExit(res: SSHExecResult): void {
  if (res.exit_code !== 0) throw new Error(res.stderr);
}
```

### `SSHReadResult`

File read result returned by [`ssh.read`](ops-reference.md#sshread) containing `ok`, `path`, and UTF-8 `content`.

```ts
// af-prelude-version: 2
function parseRemoteJSON(res: SSHReadResult): unknown {
  return json.decode(res.content);
}
```

### `FileEntry`

Metadata descriptor for a project or scratch file (`path`, `size`, `mime`, `handle`, `ts`, `revision`, `exec`, `scope`).

```ts
// af-prelude-version: 2
function formatEntry(e: FileEntry): string {
  return e.path + " (rev " + e.revision + ", " + e.size + " bytes)";
}
```

### `FileCommit`

Immutable snapshot commit metadata returned by [`files.commit`](ops-reference.md#filescommit) and inside [`FileManifest`](types-reference.md#filemanifest).

```ts
// af-prelude-version: 2
function commitSummary(c: FileCommit): string {
  return c.id + ": " + c.message;
}
```

### `FileManifest`

Snapshot manifest returned by [`files.checkout`](ops-reference.md#filescheckout), pairing the `commit` metadata with all `files` entries.

```ts
// af-prelude-version: 2
function manifestPaths(m: FileManifest): string[] {
  return m.files.map((f) => f.path);
}
```

### `FilePutContent`

Content input accepted by [`files.put`](ops-reference.md#filesput) and [`files.scratch.put`](ops-reference.md#filesscratchput): raw UTF-8 `string`, `{ data, mime? }` base64, or `{ handle, mime? }` blob reference.

```ts
// af-prelude-version: 2
const content: FilePutContent = { data: "SGVsbG8=", mime: "text/plain" };
files.scratch.put("hello.txt", content);
```

### `FilePutOpts`

Optional settings for [`files.put`](ops-reference.md#filesput) and [`files.scratch.put`](ops-reference.md#filesscratchput), setting `mime` type when writing plain text.

```ts
// af-prelude-version: 2
const opts: FilePutOpts = { mime: "text/markdown" };
```

### `FileEntryResult`

Response returned by [`files.put`](ops-reference.md#filesput), [`files.meta`](ops-reference.md#filesmeta), [`files.scratch.put`](ops-reference.md#filesscratchput), and [`files.scratch.meta`](ops-reference.md#filesscratchmeta).

```ts
// af-prelude-version: 2
function entryHandle(res: FileEntryResult): string {
  return res.entry.handle;
}
```

### `FileListResult`

Response returned by [`files.list`](ops-reference.md#fileslist) and [`files.scratch.list`](ops-reference.md#filesscratchlist) containing `entries`.

```ts
// af-prelude-version: 2
function countFiles(res: FileListResult): number {
  return res.entries.length;
}
```

### `FileCommitOpts`

Options for [`files.commit`](ops-reference.md#filescommit) specifying branch/tag `ref` and commit `message`.

```ts
// af-prelude-version: 2
const commitOpts: FileCommitOpts = { ref: "main", message: "update docs" };
```

### `FileCommitResult`

Response returned by [`files.commit`](ops-reference.md#filescommit) carrying `ok` and `commit` ([FileCommit](types-reference.md#filecommit)).

```ts
// af-prelude-version: 2
function readCommitId(res: FileCommitResult): string {
  return res.commit.id;
}
```

### `FileCheckoutResult`

Response returned by [`files.checkout`](ops-reference.md#filescheckout) carrying `ok` and `manifest` ([FileManifest](types-reference.md#filemanifest)).

```ts
// af-prelude-version: 2
function checkedOutFiles(res: FileCheckoutResult): FileEntry[] {
  return res.manifest.files;
}
```

### `FileReadOpts`

Line/byte window options for [`files.read`](ops-reference.md#filesread) and [`files.scratch.read`](ops-reference.md#filesscratchread).

```ts
// af-prelude-version: 2
const readOpts: FileReadOpts = { start_line: 10, end_line: 60, max_bytes: 32768 };
```

### `FileReadResult`

Response returned by [`files.read`](ops-reference.md#filesread) and [`files.scratch.read`](ops-reference.md#filesscratchread) with `entry`, `content`, line bounds, and `truncated`.

```ts
// af-prelude-version: 2
function hasMoreLines(res: FileReadResult): boolean {
  return res.truncated || res.end_line < res.total_lines;
}
```

### `FileGrepOpts`

Search options for [`files.grep`](ops-reference.md#filesgrep) and [`files.scratch.grep`](ops-reference.md#filesscratchgrep) (`prefix`, `regex`, `ignore_case`, `max_matches`, `context_lines`).

```ts
// af-prelude-version: 2
const grepOpts: FileGrepOpts = { prefix: "src/", regex: true, ignore_case: true, context_lines: 2 };
```

### `FileGrepMatch`

Single match entry inside [`FileGrepResult`](types-reference.md#filegrepresult) (`path`, `line`, `column`, `text`, optional `before`/`after` lines).

```ts
// af-prelude-version: 2
function formatMatch(m: FileGrepMatch): string {
  return m.path + ":" + m.line + ":" + m.column + " " + m.text;
}
```

### `FileGrepResult`

Response returned by [`files.grep`](ops-reference.md#filesgrep) and [`files.scratch.grep`](ops-reference.md#filesscratchgrep).

```ts
// af-prelude-version: 2
function matchedPaths(res: FileGrepResult): string[] {
  return res.matches.map((m) => m.path);
}
```

### `FilePatchEdit`

Single search-and-replace edit (`old_text`, `new_text`, optional `replace_all`) used by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch).

```ts
// af-prelude-version: 2
const edit: FilePatchEdit = { old_text: "foo", new_text: "bar", replace_all: true };
```

### `FilePatchOpts`

Optional CAS guard (`expected_revision`) for [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch).

```ts
// af-prelude-version: 2
const patchOpts: FilePatchOpts = { expected_revision: 3 };
```

### `FilePatchInput`

Flexible patch argument accepted by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch): one edit, an array of edits, or `{ edits, expected_revision }`.

```ts
// af-prelude-version: 2
const patch: FilePatchInput = {
  edits: [{ old_text: "v1", new_text: "v2" }],
  expected_revision: 1,
};
```

### `FilePatchResult`

Response returned by [`files.patch`](ops-reference.md#filespatch) and [`files.scratch.patch`](ops-reference.md#filesscratchpatch), reporting `entry`, `replacements`, and `previous_revision`.

```ts
// af-prelude-version: 2
function logPatch(res: FilePatchResult): void {
  log.info("applied " + res.replacements + " edits, new rev=" + res.entry.revision);
}
```

## Memory, Store, Agent, Scheduler, User, Runtime & Mail

### `StorePutOpts`

Options for [`store.put`](ops-reference.md#storeput): `ttl` in whole seconds (`0` = no expiry) and optional `vector` embedding.

```ts
// af-prelude-version: 2
const putOpts: StorePutOpts = { ttl: 86400, vector: [0.1, 0.2, 0.3] };
```

### `StoreGetResult`

Discriminated union returned by [`store.get`](ops-reference.md#storeget): `{ found: true; value: T } | { found: false; value: null }`.

```ts
// af-prelude-version: 2
function unwrapOr<T>(res: StoreGetResult<T>, fallback: T): T {
  return res.found ? res.value : fallback;
}
```

### `StoreQuery`

Query descriptor passed to [`store.query`](ops-reference.md#storequery) (`kind`: `"all" | "prefix" | "text" | "vector" | "time_range"`, plus `prefix`, `text`, `vector`, `k`, `from`/`to`, `scopes`).

```ts
// af-prelude-version: 2
const q: StoreQuery = { kind: "prefix", prefix: "task:", k: 25 };
```

### `StoreRecord`

Key-value record returned by [`store.query`](ops-reference.md#storequery) and [`memory.recall`](ops-reference.md#memoryrecall).

```ts
// af-prelude-version: 2
function recordKeys(records: StoreRecord[]): string[] {
  return records.map((r) => r.key);
}
```

### `StoreQueryResult`

Result returned by [`store.query`](ops-reference.md#storequery), holding `records: StoreRecord[] | null`.

```ts
// af-prelude-version: 2
function firstRecord(res: StoreQueryResult): StoreRecord | null {
  return res.records && res.records.length > 0 ? res.records[0] : null;
}
```

### `MemoryRouteTarget`

Concrete store write target returned by [`memory_routing_table`](ops-reference.md#memory_routing_table) (`store`, `key`, `value`, optional `ttl`).

```ts
// af-prelude-version: 2
const target: MemoryRouteTarget = { store: "facts", key: "lang", value: { text: "en" }, ttl: 0 };
```

### `MemoryRecord`

Input record passed to [`memory.write`](ops-reference.md#memorywrite) and [`memory_routing_table`](ops-reference.md#memory_routing_table) (`type`, `id`, `key`, `text`, `ts`, `ttl`, `attachments`, `targets`).

```ts
// af-prelude-version: 2
const rec: MemoryRecord = { type: "fact", key: "role", text: "User is a Go developer." };
memory.write(rec);
```

### `MemoryRecallQuery`

Query passed to [`memory.recall`](ops-reference.md#memoryrecall), [`memory_recall_handler`](ops-reference.md#memory_recall_handler), and [`memory_semantic_recall_handler`](ops-reference.md#memory_semantic_recall_handler).

```ts
// af-prelude-version: 2
const mq: MemoryRecallQuery = { store: "facts", kind: "text", text: "developer", k: 5 };
```

### `MemoryRecallOpts`

Optional model overrides (`model`, `rerank_model`) passed as the second argument to [`memory.recall`](ops-reference.md#memoryrecall).

```ts
// af-prelude-version: 2
const recallOpts: MemoryRecallOpts = { model: "embed", rerank_model: "rerank" };
```

### `AgentMemoryStoreInfo`

Runtime metadata for one configured memory store inside [`AgentMemoryInfo`](types-reference.md#agentmemoryinfo) (`backend`, `table`, `features`, `locality`).

```ts
// af-prelude-version: 2
function isDeploymentScoped(s: AgentMemoryStoreInfo): boolean {
  return s.locality === "deployment";
}
```

### `AgentMemoryInfo`

Memory profile summary attached to [`AgentInfo`](types-reference.md#agentinfo).

```ts
// af-prelude-version: 2
function storeNames(m: AgentMemoryInfo): string[] {
  return Object.keys(m.stores || {});
}
```

### `AgentInfo`

Effective identity and runtime capabilities returned by [`agent.info`](ops-reference.md#agentinfo).

```ts
// af-prelude-version: 2
function hasCap(info: AgentInfo, cap: string): boolean {
  return (info.capabilities || []).indexOf(cap) >= 0;
}
```

### `AgentConfig`

Deployment configuration returned by [`agent.config`](ops-reference.md#agentconfig) with secrets masked as `{ env }` / `{ cred }` markers.

```ts
// af-prelude-version: 2
function getPrompt(cfg: AgentConfig, key: string): string {
  return cfg.prompts[key] || "";
}
```

### `AgentSummary`

Session summary entry returned by [`agent.list`](ops-reference.md#agentlist) (`session_id`, `agent`, optional `parent_id`).

```ts
// af-prelude-version: 2
function childSessions(list: AgentSummary[], parentId: string): AgentSummary[] {
  return list.filter((s) => s.parent_id === parentId);
}
```

### `AgentSpawnResult`

Result returned by [`agent.spawn`](ops-reference.md#agentspawn) with the spawned child session's `address`, `session_id`, and `agent` name.

```ts
// af-prelude-version: 2
function pingSpawned(res: AgentSpawnResult): void {
  agent.send(res.address, { text: "hello child" });
}
```

### `SchedulerTimerRef`

Timer handle `{ id }` returned by [`scheduler.every`](ops-reference.md#schedulerevery), [`scheduler.after`](ops-reference.md#schedulerafter), and [`scheduler.cron`](ops-reference.md#schedulercron).

```ts
// af-prelude-version: 2
function cancelLater(ref: SchedulerTimerRef): boolean {
  return scheduler.cancel(ref.id);
}
```

### `UserIdentity`

Channel identity entry (`channel`, `username?`, `name?`) inside [`UserProfile`](types-reference.md#userprofile).

```ts
// af-prelude-version: 2
function identityLabel(id: UserIdentity): string {
  return id.channel + ":" + (id.username || id.name || "unknown");
}
```

### `UserProfile`

Registered user profile returned by [`user.get`](ops-reference.md#userget), [`user.list`](ops-reference.md#userlist), and (when `registered: true`) [`user.current`](ops-reference.md#usercurrent).

```ts
// af-prelude-version: 2
function displayUser(p: UserProfile): string {
  return p.display_name || p.id;
}
```

### `UserCurrent`

Result of [`user.current`](ops-reference.md#usercurrent): `{ registered: false }` or `{ registered: true } & UserProfile`.

```ts
// af-prelude-version: 2
function currentUserId(): string | null {
  const u: UserCurrent = user.current();
  return u.registered ? u.id : null;
}
```

### `UserInfo`

Deprecated alias for [`UserCurrent`](types-reference.md#usercurrent) (identical type). Prefer `UserCurrent`.

```ts
// af-prelude-version: 2
function isRegistered(u: UserInfo): boolean {
  return u.registered;
}
```

### `UserUsageDetails`

Token and quota breakdown when `registered: true` on [`UserUsage`](types-reference.md#userusage), returned by [`user.usage`](ops-reference.md#userusage).

```ts
// af-prelude-version: 2
function hasQuotaRemaining(d: UserUsageDetails): boolean {
  return Boolean(d.unlimited) || (d.remaining || 0) > 0;
}
```

### `UserUsage`

Result returned by [`user.usage`](ops-reference.md#userusage): `{ registered: false }` or [`UserUsageDetails`](types-reference.md#userusagedetails).

```ts
// af-prelude-version: 2
function usageSummary(u: UserUsage): string {
  return u.registered ? "calls=" + u.calls + ", billable=" + u.billable : "unregistered";
}
```

### `UserHasCredentialResult`

Result returned by [`user.has_credential`](ops-reference.md#userhas_credential) indicating whether `service` is stored for the user (`present`).

```ts
// af-prelude-version: 2
function ensureUserCred(res: UserHasCredentialResult): void {
  if (!res.present) throw new Error("Missing user credential for " + res.service);
}
```

### `TriggerSpec`

Single trigger definition (`event`, `cron`, `every`) inside [`RuntimeTriggersResult`](types-reference.md#runtimetriggersresult).

```ts
// af-prelude-version: 2
function isBootTrigger(tSpec: TriggerSpec): boolean {
  return tSpec.run_on_boot;
}
```

### `RuntimeTriggersResult`

Result returned by [`runtime.triggers`](ops-reference.md#runtimetriggers) containing `ok` and `triggers`.

```ts
// af-prelude-version: 2
function triggerNames(res: RuntimeTriggersResult): string[] {
  return res.triggers.map((tr) => tr.name);
}
```

### `CredentialResult`

Result returned by [`credential.get`](ops-reference.md#credentialget) carrying `ok`, `name`, and raw `value`.

```ts
// af-prelude-version: 2
function bearerHeader(c: CredentialResult): string {
  return "Bearer " + c.value;
}
```

### `MailImapFetchOpts`

Options for [`mail.imap_fetch`](ops-reference.md#mailimap_fetch), including server connection, `mailbox`, `unseen`, `limit`, and per-user `auth: { service }`.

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

```ts
// af-prelude-version: 2
function subjectLine(m: MailImapMessage): string {
  return (m.subject || "(no subject)") + " <" + (m.from || "unknown") + ">";
}
```

### `MailImapFetchResult`

Result returned by [`mail.imap_fetch`](ops-reference.md#mailimap_fetch) carrying `ok`, `mailbox`, `count`, and `messages`.

```ts
// af-prelude-version: 2
function latestSubject(res: MailImapFetchResult): string {
  return res.messages.length > 0 ? (res.messages[0].subject || "") : "";
}
```

### `MailSmtpSendOpts`

Options for [`mail.smtp_send`](ops-reference.md#mailsmtp_send), specifying SMTP server, `from`, `to`, `subject`, `text_body` / `body`, and per-user `auth: { service }`.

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

Result returned by [`mail.smtp_send`](ops-reference.md#mailsmtp_send), reporting `ok` and `sent` recipient count.

```ts
// af-prelude-version: 2
function didSendAll(res: MailSmtpSendResult, expected: number): boolean {
  return res.ok && res.sent === expected;
}
```

## Search, Browser & OS

### `SearchWebOpts`

Options for [`search.web`](ops-reference.md#searchweb): `engine`, `count`, and `time_range` (`"OneDay"`, `"OneWeek"`, `"OneMonth"`, `"OneYear"`, or `"YYYY-MM-DD..YYYY-MM-DD"`).

```ts
// af-prelude-version: 2
const searchOpts: SearchWebOpts = { engine: "google", count: 5, time_range: "OneWeek" };
```

### `SearchWebResult`

Single search hit inside [`SearchWebResponse`](types-reference.md#searchwebresponse) (`title`, `url`, `site`, `summary`, `snippet`, `content`, `published`, `score`, `engine`).

```ts
// af-prelude-version: 2
function formatSearchHit(hit: SearchWebResult): string {
  return hit.title + " - " + (hit.url || "");
}
```

### `SearchWebResponse`

Response returned by [`search.web`](ops-reference.md#searchweb) containing `ok`, `query`, `engine`, `count`, `results`, and `time_cost_ms`.

```ts
// af-prelude-version: 2
function hitTitles(res: SearchWebResponse): string[] {
  return res.results.map((r) => r.title);
}
```

### `SearchEnginesResult`

Result returned by [`search.engines`](ops-reference.md#searchengines) listing configured `engines` and the `default` engine name.

```ts
// af-prelude-version: 2
function pickEngine(info: SearchEnginesResult): string {
  return info.default || info.engines[0] || "";
}
```

### `BrowserOpenOpts`

Options for [`browser.open`](ops-reference.md#browseropen): initial `url`, `wait_until`, `timeout_ms`, `user_agent`, `viewport_width`, and `viewport_height`.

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

```ts
// af-prelude-version: 2
const gotoOpts: BrowserGotoOpts = { wait_until: "domcontentloaded", timeout_ms: 10000 };
```

### `BrowserGotoResult`

Result returned by [`browser.goto`](ops-reference.md#browsergoto) (`ok`, `url`, `title`, `status`).

```ts
// af-prelude-version: 2
function isHttpOk(res: BrowserGotoResult): boolean {
  return res.ok && (res.status || 200) < 400;
}
```

### `BrowserClickOpts`

Click options for [`browser.click`](ops-reference.md#browserclick) (`button`, `click_count`, `timeout_ms`).

```ts
// af-prelude-version: 2
const clickOpts: BrowserClickOpts = { button: "left", click_count: 2, timeout_ms: 3000 };
```

### `BrowserTypeOpts`

Typing options for [`browser.type`](ops-reference.md#browsertype) (`delay_ms`, `timeout_ms`).

```ts
// af-prelude-version: 2
const typeOpts: BrowserTypeOpts = { delay_ms: 20, timeout_ms: 5000 };
```

### `BrowserActionOpts`

Timeout options (`timeout_ms`) for [`browser.fill`](ops-reference.md#browserfill) and [`browser.press`](ops-reference.md#browserpress).

```ts
// af-prelude-version: 2
const actionOpts: BrowserActionOpts = { timeout_ms: 4000 };
```

### `BrowserWaitOpts`

Wait options for [`browser.wait_for`](ops-reference.md#browserwait_for) (`state`: `"visible" | "hidden" | "attached" | "detached"`, `timeout_ms`).

```ts
// af-prelude-version: 2
const waitOpts: BrowserWaitOpts = { state: "visible", timeout_ms: 8000 };
```

### `BrowserContentOpts`

Extraction options for [`browser.content`](ops-reference.md#browsercontent) (`mode`: `"text" | "html" | "markdown" | "links"`, `max_chars`, `save_to`).

```ts
// af-prelude-version: 2
const contentOpts: BrowserContentOpts = { mode: "markdown", max_chars: 12000, save_to: "article.md" };
```

### `BrowserLink`

Single `{ text, href }` item returned in `links` when calling [`browser.content`](ops-reference.md#browsercontent) with `mode: "links"`.

```ts
// af-prelude-version: 2
function externalLinks(links: BrowserLink[]): string[] {
  return links.map((l) => l.href).filter((h) => h.indexOf("https://") === 0);
}
```

### `BrowserContentResult`

Result returned by [`browser.content`](ops-reference.md#browsercontent), carrying extracted `text`/`html`/`markdown`/`links` and optional scratch `saved` metadata.

```ts
// af-prelude-version: 2
function pickText(res: BrowserContentResult): string {
  return res.markdown || res.text || "";
}
```

### `BrowserScreenshotOpts`

Screenshot options for [`browser.screenshot`](ops-reference.md#browserscreenshot) (`full_page`, `format`, `save_to`, `base64`, `timeout_ms`).

```ts
// af-prelude-version: 2
const shotOpts: BrowserScreenshotOpts = { full_page: false, format: "png", save_to: "view.png" };
```

### `BrowserScreenshotResult`

Result returned by [`browser.screenshot`](ops-reference.md#browserscreenshot) (`ok`, `url`, `format`, `mime`, `size`, optional `handle`/`path`/`data_base64`/`saved`).

```ts
// af-prelude-version: 2
function shotHandle(res: BrowserScreenshotResult): string | undefined {
  return res.handle || res.saved?.handle;
}
```

### `BrowserOKResult`

Standard `{ ok: boolean }` acknowledgement returned by [`browser.click`](ops-reference.md#browserclick), [`browser.fill`](ops-reference.md#browserfill), [`browser.type`](ops-reference.md#browsertype), [`browser.press`](ops-reference.md#browserpress), [`browser.wait_for`](ops-reference.md#browserwait_for), and [`browser.close`](ops-reference.md#browserclose).

```ts
// af-prelude-version: 2
function ensureBrowserOK(res: BrowserOKResult): void {
  if (!res.ok) throw new Error("browser action failed");
}
```

### `OSDateFields`

Calendar breakdown returned by [`os.date`](ops-reference.md#osdate) when called without a format string or with `""` / `"*t"` / `"!*t"`.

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

```ts
// af-prelude-version: 2
function readRouteCount(state: RouterState, key: string): number {
  return state.get<number>(key) ?? 0;
}
```

### `RouterInboxItem`

Inbound item returned by `session.inbox()` inside a `gateway.route` script ([`router: session.inbox & deliver`](ops-reference.md#router-sessioninbox--deliver)).

```ts
// af-prelude-version: 2
function describeRouteItem(item: RouterInboxItem): string {
  return item.agent + " <- " + item.message.from;
}
```

### `RouterDeliverOp`

Op payload passed to `af.op(...)` inside a `gateway.route` script to deliver a message to a target session key (`type: "deliver"`).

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

```ts
// af-prelude-version: 2
function useRouterGlobals(g: RouterGlobals): void {
  const item = g.session.inbox();
  g.log.info("routing message for " + item.agent);
}
```

### `SandclaveGlobals`

Complete Prelude v2 global namespace surface injected into agent loop VMs.

```ts
// af-prelude-version: 2
function runtimeVersion(g: SandclaveGlobals): number {
  return g.af.version;
}
```
