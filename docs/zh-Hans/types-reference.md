# 类型定义与示例

本页列出 [ts/af.d.ts](../ts/af.d.ts) 中导出的每一个 `interface` 与 `type` 别名的说明及 TypeScript 使用示例。所有脚本均使用 Prelude v2（`// af-prelude-version: 2`）；TypeScript 类型注解会在 Go 侧剥离后交由 QuickJS-NG 执行。

每个全局操作的使用方法见[操作 API 与示例](ops-reference.md)，架构与运行时规则见[循环 API 参考](loops-reference.md)。

## 共享基础类型

### `AuthRef`

引用宿主侧保存的凭据服务名称，而不把密钥明文暴露进 JS VM。由 [`http.request`](ops-reference.md#httprequest)、[`mail.imap_fetch`](ops-reference.md#mailimap_fetch) 与 [`mail.smtp_send`](ops-reference.md#mailsmtp_send) 使用。

```ts
// af-prelude-version: 2
const auth: AuthRef = { service: "github" };
const res = http.get("https://api.github.com/user", { auth });
```

### `MediaPart`

文本或媒体附件描述符（`"text"`、`"image"`、`"audio"`、`"video"`、`"file"`）。入站渠道附件会携带 blob 句柄（`"media:<sha256>"`），使原始字节始终留在 JS VM 之外，直到在 [`session.send`](ops-reference.md#sessionsend)、[`llm.chat`](ops-reference.md#llmchat) 或 [`llm.embed`](ops-reference.md#llmembed) 的边界处解析。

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

当 [`http.request`](ops-reference.md#httprequest)、[`browser.content`](ops-reference.md#browsercontent) 或 [`browser.screenshot`](ops-reference.md#browserscreenshot) 通过 `save_to` 将输出保存到会话暂存文件时返回的元数据。

```ts
// af-prelude-version: 2
function logSaved(info?: ScratchSaveInfo): void {
  if (info) {
    log.info("saved " + info.name + " (" + info.size + " bytes) at " + info.handle);
  }
}
```

### `HTTPRequest`

传给 [`http.request`](ops-reference.md#httprequest)（以及经 `Omit` 传给 [`http.get`](ops-reference.md#httpget) / [`http.post`](ops-reference.md#httppost)）的请求描述符。`json` 优先于 `body` 并自动设置 `Content-Type: application/json`；`timeout` 单位为秒（默认 30，最大 120）。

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

由 [`http.request`](ops-reference.md#httprequest)、[`http.get`](ops-reference.md#httpget) 和 [`http.post`](ops-reference.md#httppost) 返回的响应对象，包含状态码、响应头、响应体、截断标志以及可选的暂存区 `saved` 元数据。

```ts
// af-prelude-version: 2
function parseJsonResponse(res: HTTPResponse): unknown {
  if (!res.ok) throw new Error("HTTP " + res.status);
  return json.decode(res.body);
}
```

## 安全脚本过滤器

安全脚本过滤器（`safety.script_filters`）运行在**没有** Sandclave prelude 的纯 ES QuickJS-NG 裸 VM 中（其中不存在 `session`、`llm`、`http`、`log`、`json` 等全局对象）。

### `SafetyIngressInput`

传入入站安全过滤器 `ingress(input)` 钩子的输入对象，包含入站 `message`、`source`、`session_id` 与 `annotations`。

```ts
function inspectIngress(input: SafetyIngressInput): string {
  return "[" + input.source + "] " + input.message;
}
```

### `SafetyIngressResult`

入站安全过滤器钩子的返回值：可改写 `text`、使用 `drop` / `skip` 拦截或跳过轮次并给出 `refusal`、通过 `redirect` / `model` 覆盖模型、附加 `directives` 或补充 `annotations`。

```ts
function blockBannedWord(input: SafetyIngressInput): SafetyIngressResult {
  if (input.message.indexOf("FORBIDDEN") >= 0) {
    return { drop: true, skip: true, refusal: "Blocked by policy.", reason: "forbidden_term" };
  }
  return { text: input.message, annotations: { checked: true } };
}
```

### `SafetyEgressInput`

传入出站安全过滤器 `egress(input)` 钩子的输入对象，包含出站 `text`、`source`、`session_id` 与 `annotations`。

```ts
function readEgressText(input: SafetyEgressInput): string {
  return input.text.trim();
}
```

### `SafetyEgressResult`

出站安全过滤器钩子的返回值：可改写 `text`，或用 `drop` 拦截出站回复并提供可选的 `fallback` 与 `reason`。

```ts
function redactToken(input: SafetyEgressInput): SafetyEgressResult {
  if (input.text.indexOf("sk-") >= 0) {
    return { drop: true, fallback: "Response redacted.", reason: "secret_leak" };
  }
  return { text: input.text };
}
```

### `SafetyIngressHook`

`safety.script_filters` 导出为 `ingress(input)` 的入站钩子函数签名。

```ts
const ingress: SafetyIngressHook = (input) => {
  if (!input.message) return { drop: true, reason: "empty" };
  return { text: input.message.trim() };
};
```

### `SafetyEgressHook`

`safety.script_filters` 导出为 `egress(input)` 的出站钩子函数签名。

```ts
const egress: SafetyEgressHook = (input) => {
  return { text: input.text, annotations: { sanitized: true } };
};
```

## 会话、消息与 LLM

### `Provenance`

[`Message`](types-reference.md#message) 上的来源元数据，标识 `kind`（`"channel"`、`"agent"`、`"scheduler"`、`"system"`、`"timer"`、`"shell"`）、`principal`、可选 `user_uuid`、`membership_uuid` 以及 `request_id`（供 [`agent.reply`](ops-reference.md#agentreply) 使用）。

```ts
// af-prelude-version: 2
function isMaintenanceTurn(p?: Provenance): boolean {
  return p?.kind === "system" || p?.kind === "scheduler";
}
```

### `Message`

由 [`session.inbox`](ops-reference.md#sessioninbox) 与 [`agent.request`](ops-reference.md#agentrequest) 返回的邮箱消息项，携带 `id`、`type`、`from`，以及可选的 `text`、`channel`、`reply_to`、`payload`、`attachments` 与 `provenance`。

```ts
// af-prelude-version: 2
function summarizeMessage(msg: Message): string {
  return msg.type + " from " + msg.from + ": " + (msg.text || "");
}
```

### `SessionSendOpts`

[`session.send`](ops-reference.md#sessionsend) 与 [`session.push`](ops-reference.md#sessionpush) 的可选参数对象，用于携带 `attachments`（`MediaPart[]`）。

```ts
// af-prelude-version: 2
const sendOpts: SessionSendOpts = {
  attachments: [{ type: "image", mime: "image/png", handle: "media:1234", name: "plot.png" }],
};
session.send("Attached plot.", sendOpts);
```

### `ChatMessage`

传给 [`llm.chat`](ops-reference.md#llmchat)、[`llm.stream`](ops-reference.md#llmstream)、[`llm.forward`](ops-reference.md#llmforward) 或 [`token_budget`](ops-reference.md#token_budget) 的单条对话消息。支持纯文本 `content`、多模态 `parts`、`tool_calls`、`tool_call_id`/`tool_result` 与 `thinking_blocks`。

```ts
// af-prelude-version: 2
const history: ChatMessage[] = [
  { role: "system", content: "You are concise." },
  { role: "user", parts: [{ type: "text", text: "Summarize this." }] },
];
```

### `ToolCallSpec`

表示 [`ChatResponse`](types-reference.md#chatresponse) 或 [`ReplySpec`](types-reference.md#replyspec) 中模型请求的工具调用，包含 `id`、`name`、解析后的 `args` 以及原始 `arguments` JSON 文本。

```ts
// af-prelude-version: 2
function dispatchToolCall(call: ToolCallSpec): unknown {
  return tools.run(call.name, call.args || {});
}
```

### `Usage`

由 [`llm.chat`](ops-reference.md#llmchat)、[`llm.embed`](ops-reference.md#llmembed) 与 [`llm.decide`](ops-reference.md#llmdecide) 返回的 token 计量对象（`input`、`output`，以及可选的 `cached`、`cache_write`、`reasoning`）。

```ts
// af-prelude-version: 2
function totalTokens(u: Usage): number {
  return u.input + u.output + (u.reasoning || 0);
}
```

### `ChatResponse`

由 [`llm.chat`](ops-reference.md#llmchat) 与 [`llm.forward`](ops-reference.md#llmforward) 返回的响应，包含 `text`、`thinking`、`thinking_blocks`、`tool_calls`、`finish_reason`、`usage` 以及可选 `media`。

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

[`session.reply`](ops-reference.md#sessionreply) 接受的结构化回复载荷。同时支持 `reasoning` 与其别名 `thinking`。传入前请将空的 `tool_calls` 从 `null` 转为 `undefined`，参见 [`ChatResponse`](types-reference.md#chatresponse)。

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

内部 `llm.stream.next` 操作产出的原始帧结构。日常请优先使用直接产出 `string` 增量的 [`llm.stream`](ops-reference.md#llmstream)。

```ts
// af-prelude-version: 2
function formatFrame(ev: StreamEvent): string {
  return ev.error ? "ERROR: " + ev.error : (ev.delta || "");
}
```

### `LLMStream`

由 [`llm.stream`](ops-reference.md#llmstream) 返回的带 `.close()` 方法的 ES6 `IterableIterator<string>`。在 `for...of` 中提前 `break` 会自动关闭底层流。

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

由 [`tools.list`](ops-reference.md#toolslist) 返回并可传给 [`llm.chat`](ops-reference.md#llmchat) 的 OpenAI 风格函数工具模式（`{ type: "function", function: { name, description, parameters } }`）。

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

扁平简写工具模式（`{ name, description?, parameters? }`），可用于 [`llm.chat`](ops-reference.md#llmchat)、[`llm.forward`](ops-reference.md#llmforward) 并出现在 [`OpenAIRequest`](types-reference.md#openairequest) 中。

```ts
// af-prelude-version: 2
const pingTool: FlatToolSpec = {
  name: "ping",
  description: "Health check",
  parameters: { type: "object", properties: {} },
};
```

### `LLMToolSpec`

[`ToolSpec`](types-reference.md#toolspec) 与 [`FlatToolSpec`](types-reference.md#flattoolspec) 的联合类型，用于 [`llm.chat`](ops-reference.md#llmchat) 和 [`llm.forward`](ops-reference.md#llmforward) 的 `opts.tools`。

```ts
// af-prelude-version: 2
const defs: LLMToolSpec[] = [
  { name: "echo", description: "Echo text", parameters: { type: "object", properties: { text: { type: "string" } } } },
];
```

### `ToolDefSpec`

传给 [`tool.def`](ops-reference.md#tooldef) 以声明脚本工具的参数对象。注意 `ToolDefSpec` 使用 `params`（不同于 `ToolSpec`/`FlatToolSpec` 使用的 `parameters`）。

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

传给 [`tools.run`](ops-reference.md#toolsrun) 的可选设置，为有副作用的工具调用提供持久幂等键 `idempotency_key`。

```ts
// af-prelude-version: 2
const runOpts: ToolRunOpts = { idempotency_key: "charge-order-42" };
tools.run("billing:charge", { order_id: 42 }, runOpts);
```

### `LLMThinkingLevel`

推理强度级别（`"off" | "low" | "medium" | "high" | "xhigh" | "max"`），可用于 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams)。

```ts
// af-prelude-version: 2
const level: LLMThinkingLevel = "medium";
llm.chat([{ role: "user", content: "Solve this step by step." }], { thinking: level });
```

### `LLMToolChoice`

在 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams) 中控制工具选择策略：`"auto"`、`"none"`、`"required"`、`"function:<name>"`、`{ name }` 或 `{ type: "function", function: { name } }`。

```ts
// af-prelude-version: 2
const choice: LLMToolChoice = "function:get_weather";
llm.chat([{ role: "user", content: "Weather in Tokyo?" }], { tools: tools.list(), tool_choice: choice });
```

### `LLMResponseFormat`

在 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams) 中约束模型输出格式（`"text"`、`"json_object"`，或嵌套/扁平形式的 `"json_schema"`）。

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

[`llm.chat`](ops-reference.md#llmchat) 与 [`llm.stream`](ops-reference.md#llmstream) 的选项对象，涵盖 `model`、采样参数、`tools`、`tool_choice`、`response_format` 与 `thinking`。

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

[`llm.forward`](ops-reference.md#llmforward) 中嵌套在 [`LLMForwardOpts`](types-reference.md#llmforwardopts) 的 `opts.params` 下的采样与工具选择覆写参数。

```ts
// af-prelude-version: 2
const forwardParams: LLMForwardParams = {
  temperature: 0.1,
  max_tokens: 1024,
  tool_choice: "auto",
};
```

### `LLMForwardOpts`

[`llm.forward`](ops-reference.md#llmforward) 的选项对象。允许覆写 `model`、替换 `messages`、在前后追加 `prepend`/`append` 轮次、补充 `tools`、限制 `max_tokens_cap`，以及在 `params` 下传入 [`LLMForwardParams`](types-reference.md#llmforwardparams)。

```ts
// af-prelude-version: 2
const opts: LLMForwardOpts = {
  prepend: [{ role: "system", content: "Answer in JSON." }],
  max_tokens_cap: 4096,
  params: { response_format: { type: "json_object" } },
};
```

### `LLMEmbedOpts`

[`llm.embed`](ops-reference.md#llmembed) 的选项：`model`、`task`（`"retrieval.query"`、`"retrieval.passage"` 等）、Matryoshka 截断 `dimensions` 以及用于多模态分组的 `merged`。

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

[`llm.embed`](ops-reference.md#llmembed) 的返回结果，包含向量数组 `vectors` 与 token `usage`。

```ts
// af-prelude-version: 2
function firstVector(res: LLMEmbedResult): number[] {
  return res.vectors[0] || [];
}
```

### `LLMRerankOpts`

[`llm.rerank`](ops-reference.md#llmrerank) 的选项，用于指定 `provider: rerank` 的 `model` 别名及可选的 `top_n` 上限。

```ts
// af-prelude-version: 2
const rerankOpts: LLMRerankOpts = { model: "rerank", top_n: 3 };
```

### `LLMRerankItem`

[`LLMRerankResult`](types-reference.md#llmrerankresult) 中的单条带分文档条目（`index`、`score`）。`index` 是对应输入 `documents` 数组的 0 基索引。

```ts
// af-prelude-version: 2
function isStrongMatch(item: LLMRerankItem): boolean {
  return item.score >= 0.7;
}
```

### `LLMRerankResult`

[`llm.rerank`](ops-reference.md#llmrerank) 的返回结果，在 `results` 中按序保存 [`LLMRerankItem`](types-reference.md#llmrerankitem) 条目。

```ts
// af-prelude-version: 2
function topIndices(res: LLMRerankResult): number[] {
  return res.results.map((r) => r.index);
}
```

### `LLMDecideOpts`

[`llm.decide`](ops-reference.md#llmdecide) 的选项，用于指定可选的 `model` 别名。

```ts
// af-prelude-version: 2
const decideOpts: LLMDecideOpts = { model: "classifier" };
```

### `DecisionQuestion`

[`llm.decide`](ops-reference.md#llmdecide) 的问题定义，支持 `"boolean"`、`"choice"` 或 `"score"` 判定，并附带 `instructions` 及评估标准/选项/等级。

```ts
// af-prelude-version: 2
const q: DecisionQuestion = {
  type: "choice",
  instructions: "Pick the severity",
  choices: [{ value: "sev1", description: "Outage" }, { value: "sev2", description: "Degraded" }],
};
```

### `DecisionAnswer`

[`DecisionResponse`](types-reference.md#decisionresponse) 中单个问题的输出，包含校准概率 `probability` / `probabilities`、`confidence` 以及 `value` / `choice` / `score`。

```ts
// af-prelude-version: 2
function isHighConfidenceYes(ans: DecisionAnswer): boolean {
  return ans.type === "boolean" && ans.value === true && (ans.probability || 0) >= 0.85;
}
```

### `DecisionResponse`

[`llm.decide`](ops-reference.md#llmdecide) 的返回结果，包含 `model`、按键索引的 `answers` 与 token `usage`。

```ts
// af-prelude-version: 2
function readDecision(res: DecisionResponse, key: string): DecisionAnswer | undefined {
  return res.answers[key];
}
```

### `OpenAIRequestParams`

嵌套在 [`OpenAIRequest`](types-reference.md#openairequest) 中的归一化采样参数。

```ts
// af-prelude-version: 2
function effectiveMaxTokens(p: OpenAIRequestParams): number {
  return p.max_tokens || 2048;
}
```

### `OpenAIRequest`

由 [`openai.request`](ops-reference.md#openairequest) 返回的只读入站 OpenAI 兼容请求对象。

```ts
// af-prelude-version: 2
function requestedStreaming(): boolean {
  return openai.request().stream;
}
```

## 沙箱 Shell、SSH 与文件

### `WorkspaceSkip`

[`ExecResult`](types-reference.md#execresult) 与 [`SandboxJob`](types-reference.md#sandboxjob) 的 `skipped` 字段中的条目，报告未能写回的沙箱文件变更及原因。

```ts
// af-prelude-version: 2
function logSkips(skips?: WorkspaceSkip[]): void {
  for (const s of skips || []) {
    log.warn("skipped write-back " + s.path + ": " + s.reason);
  }
}
```

### `ShellJobOpts`

[`shell.run`](ops-reference.md#shellrun) 与 [`shell.start`](ops-reference.md#shellstart) 的选项：`project`、`environment`、`workdir`、`env`、`packages` 和 `timeout`（秒）。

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

[`shell.packages`](ops-reference.md#shellpackages) 的选项，用于查看或修改 `.sandclave/shell.yaml` 软件包声明（`action`、`packages`、`project`、`verify`、`translate_apt`）。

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

[`shell.packages`](ops-reference.md#shellpackages) 的返回结果，包含 `manifest_path`、`packages`、`effective_packages`、`added`/`removed` 及 `verified`。

```ts
// af-prelude-version: 2
function summarizePackages(res: ShellPackagesResult): string {
  return res.project + ": " + res.effective_packages.join(", ");
}
```

### `ExecResult`

[`shell.run`](ops-reference.md#shellrun) 的返回结果，包含 `stdout`、`stderr`、`exit_code`、`duration_ms`、`timed_out`、`truncated` 以及工作区写回差异（`changed`、`deleted`、`conflicts`、`skipped`）。

```ts
// af-prelude-version: 2
function assertCleanRun(res: ExecResult): string {
  if (!res.ok || res.exit_code !== 0) throw new Error(res.stderr || "command failed");
  return res.stdout;
}
```

### `SandboxJob`

由 [`shell.start`](ops-reference.md#shellstart)、[`shell.status`](ops-reference.md#shellstatus) 与 [`shell.cancel`](ops-reference.md#shellcancel) 返回的后台沙箱任务状态快照。

```ts
// af-prelude-version: 2
function isTerminalJob(job: SandboxJob): boolean {
  return job.state === "finished" || job.state === "failed" || job.state === "cancelled";
}
```

### `SSHSpawnOpts`

[`ssh.spawn`](ops-reference.md#sshspawn) 的选项，会继承 `agents.<name>.ssh` 默认配置并支持项目检出（`project`、`ref`、`volumes`、`scratch_mount`）。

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

[`SSHHandle`](types-reference.md#sshhandle) 的数值状态：`1` = 运行中，`3` = 已销毁（`0` 与 `2` 保留）。

```ts
// af-prelude-version: 2
function isSSHRunning(state: SSHHandleState): boolean {
  return state === 1;
}
```

### `SSHHandle`

由 [`ssh.spawn`](ops-reference.md#sshspawn) 返回的已打开 SSH 会话句柄，供 [`ssh.exec`](ops-reference.md#sshexec)、[`ssh.read`](ops-reference.md#sshread)、[`ssh.write`](ops-reference.md#sshwrite) 与 [`ssh.close`](ops-reference.md#sshclose) 使用。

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

[`ssh.exec`](ops-reference.md#sshexec) 的选项，指定 `timeout`（秒）。

```ts
// af-prelude-version: 2
const execOpts: SSHExecOpts = { timeout: 30 };
```

### `SSHExecResult`

[`ssh.exec`](ops-reference.md#sshexec) 的输出结构（`stdout`、`stderr`、`exit_code`、`duration_ms`）。

```ts
// af-prelude-version: 2
function checkExit(res: SSHExecResult): void {
  if (res.exit_code !== 0) throw new Error(res.stderr);
}
```

### `SSHReadResult`

[`ssh.read`](ops-reference.md#sshread) 的读取结果，包含 `ok`、`path` 与 UTF-8 `content`。

```ts
// af-prelude-version: 2
function parseRemoteJSON(res: SSHReadResult): unknown {
  return json.decode(res.content);
}
```

### `FileEntry`

项目或暂存文件的元数据描述符（`path`、`size`、`mime`、`handle`、`ts`、`revision`、`exec`、`scope`）。

```ts
// af-prelude-version: 2
function formatEntry(e: FileEntry): string {
  return e.path + " (rev " + e.revision + ", " + e.size + " bytes)";
}
```

### `FileCommit`

由 [`files.commit`](ops-reference.md#filescommit) 返回以及包含在 [`FileManifest`](types-reference.md#filemanifest) 中的不可变快照提交元数据。

```ts
// af-prelude-version: 2
function commitSummary(c: FileCommit): string {
  return c.id + ": " + c.message;
}
```

### `FileManifest`

[`files.checkout`](ops-reference.md#filescheckout) 返回的快照清单，将 `commit` 元数据与所有 `files` 条目组合在一起。

```ts
// af-prelude-version: 2
function manifestPaths(m: FileManifest): string[] {
  return m.files.map((f) => f.path);
}
```

### `FilePutContent`

[`files.put`](ops-reference.md#filesput) 与 [`files.scratch.put`](ops-reference.md#filesscratchput) 接受的内容输入：原始 UTF-8 `string`、`{ data, mime? }` base64 或 `{ handle, mime? }` blob 引用。

```ts
// af-prelude-version: 2
const content: FilePutContent = { data: "SGVsbG8=", mime: "text/plain" };
files.scratch.put("hello.txt", content);
```

### `FilePutOpts`

[`files.put`](ops-reference.md#filesput) 与 [`files.scratch.put`](ops-reference.md#filesscratchput) 的可选设置，用于在写入纯文本时指定 `mime` 类型。

```ts
// af-prelude-version: 2
const opts: FilePutOpts = { mime: "text/markdown" };
```

### `FileEntryResult`

[`files.put`](ops-reference.md#filesput)、[`files.meta`](ops-reference.md#filesmeta)、[`files.scratch.put`](ops-reference.md#filesscratchput) 与 [`files.scratch.meta`](ops-reference.md#filesscratchmeta) 的返回值。

```ts
// af-prelude-version: 2
function entryHandle(res: FileEntryResult): string {
  return res.entry.handle;
}
```

### `FileListResult`

[`files.list`](ops-reference.md#fileslist) 与 [`files.scratch.list`](ops-reference.md#filesscratchlist) 返回的文件列表结果，包含 `entries`。

```ts
// af-prelude-version: 2
function countFiles(res: FileListResult): number {
  return res.entries.length;
}
```

### `FileCommitOpts`

[`files.commit`](ops-reference.md#filescommit) 的选项，指定分支/标签 `ref` 与提交说明 `message`。

```ts
// af-prelude-version: 2
const commitOpts: FileCommitOpts = { ref: "main", message: "update docs" };
```

### `FileCommitResult`

[`files.commit`](ops-reference.md#filescommit) 的返回结果，包含 `ok` 与 `commit`（[FileCommit](types-reference.md#filecommit)）。

```ts
// af-prelude-version: 2
function readCommitId(res: FileCommitResult): string {
  return res.commit.id;
}
```

### `FileCheckoutResult`

[`files.checkout`](ops-reference.md#filescheckout) 的返回结果，包含 `ok` 与 `manifest`（[FileManifest](types-reference.md#filemanifest)）。

```ts
// af-prelude-version: 2
function checkedOutFiles(res: FileCheckoutResult): FileEntry[] {
  return res.manifest.files;
}
```

### `FileReadOpts`

[`files.read`](ops-reference.md#filesread) 与 [`files.scratch.read`](ops-reference.md#filesscratchread) 的行号/字节边界选项。

```ts
// af-prelude-version: 2
const readOpts: FileReadOpts = { start_line: 10, end_line: 60, max_bytes: 32768 };
```

### `FileReadResult`

[`files.read`](ops-reference.md#filesread) 与 [`files.scratch.read`](ops-reference.md#filesscratchread) 的返回结果，包含 `entry`、`content`、行范围与 `truncated`。

```ts
// af-prelude-version: 2
function hasMoreLines(res: FileReadResult): boolean {
  return res.truncated || res.end_line < res.total_lines;
}
```

### `FileGrepOpts`

[`files.grep`](ops-reference.md#filesgrep) 与 [`files.scratch.grep`](ops-reference.md#filesscratchgrep) 的检索选项（`prefix`、`regex`、`ignore_case`、`max_matches`、`context_lines`）。

```ts
// af-prelude-version: 2
const grepOpts: FileGrepOpts = { prefix: "src/", regex: true, ignore_case: true, context_lines: 2 };
```

### `FileGrepMatch`

[`FileGrepResult`](types-reference.md#filegrepresult) 中的单条匹配结果（`path`、`line`、`column`、`text`，以及可选的 `before`/`after` 上下文行）。

```ts
// af-prelude-version: 2
function formatMatch(m: FileGrepMatch): string {
  return m.path + ":" + m.line + ":" + m.column + " " + m.text;
}
```

### `FileGrepResult`

[`files.grep`](ops-reference.md#filesgrep) 与 [`files.scratch.grep`](ops-reference.md#filesscratchgrep) 的返回结果。

```ts
// af-prelude-version: 2
function matchedPaths(res: FileGrepResult): string[] {
  return res.matches.map((m) => m.path);
}
```

### `FilePatchEdit`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 使用的单条查找替换编辑（`old_text`、`new_text`、可选 `replace_all`）。

```ts
// af-prelude-version: 2
const edit: FilePatchEdit = { old_text: "foo", new_text: "bar", replace_all: true };
```

### `FilePatchOpts`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 的可选 CAS 并发保护参数（`expected_revision`）。

```ts
// af-prelude-version: 2
const patchOpts: FilePatchOpts = { expected_revision: 3 };
```

### `FilePatchInput`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 接受的灵活补丁参数：单条编辑、编辑数组或 `{ edits, expected_revision }`。

```ts
// af-prelude-version: 2
const patch: FilePatchInput = {
  edits: [{ old_text: "v1", new_text: "v2" }],
  expected_revision: 1,
};
```

### `FilePatchResult`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 的返回结果，报告 `entry`、`replacements` 与 `previous_revision`。

```ts
// af-prelude-version: 2
function logPatch(res: FilePatchResult): void {
  log.info("applied " + res.replacements + " edits, new rev=" + res.entry.revision);
}
```

## 记忆、存储、智能体、调度、用户、运行时与邮件

### `StorePutOpts`

[`store.put`](ops-reference.md#storeput) 的选项：`ttl`（整秒，`0` 表示永不过期）与可选的 `vector` 嵌入。

```ts
// af-prelude-version: 2
const putOpts: StorePutOpts = { ttl: 86400, vector: [0.1, 0.2, 0.3] };
```

### `StoreGetResult`

[`store.get`](ops-reference.md#storeget) 返回的可辨识联合类型：`{ found: true; value: T } | { found: false; value: null }`。

```ts
// af-prelude-version: 2
function unwrapOr<T>(res: StoreGetResult<T>, fallback: T): T {
  return res.found ? res.value : fallback;
}
```

### `StoreQuery`

传给 [`store.query`](ops-reference.md#storequery) 的查询描述符（`kind`：`"all" | "prefix" | "text" | "vector" | "time_range"`，以及 `prefix`、`text`、`vector`、`k`、`from`/`to`、`scopes`）。

```ts
// af-prelude-version: 2
const q: StoreQuery = { kind: "prefix", prefix: "task:", k: 25 };
```

### `StoreRecord`

由 [`store.query`](ops-reference.md#storequery) 与 [`memory.recall`](ops-reference.md#memoryrecall) 返回的键值记录。

```ts
// af-prelude-version: 2
function recordKeys(records: StoreRecord[]): string[] {
  return records.map((r) => r.key);
}
```

### `StoreQueryResult`

[`store.query`](ops-reference.md#storequery) 的返回结果，包含 `records: StoreRecord[] | null`。

```ts
// af-prelude-version: 2
function firstRecord(res: StoreQueryResult): StoreRecord | null {
  return res.records && res.records.length > 0 ? res.records[0] : null;
}
```

### `MemoryRouteTarget`

[`memory_routing_table`](ops-reference.md#memory_routing_table) 返回的具体写入目标（`store`、`key`、`value`、可选 `ttl`）。

```ts
// af-prelude-version: 2
const target: MemoryRouteTarget = { store: "facts", key: "lang", value: { text: "en" }, ttl: 0 };
```

### `MemoryRecord`

传给 [`memory.write`](ops-reference.md#memorywrite) 与 [`memory_routing_table`](ops-reference.md#memory_routing_table) 的记忆输入记录（`type`、`id`、`key`、`text`、`ts`、`ttl`、`attachments`、`targets`）。

```ts
// af-prelude-version: 2
const rec: MemoryRecord = { type: "fact", key: "role", text: "User is a Go developer." };
memory.write(rec);
```

### `MemoryRecallQuery`

传给 [`memory.recall`](ops-reference.md#memoryrecall)、[`memory_recall_handler`](ops-reference.md#memory_recall_handler) 与 [`memory_semantic_recall_handler`](ops-reference.md#memory_semantic_recall_handler) 的查询对象。

```ts
// af-prelude-version: 2
const mq: MemoryRecallQuery = { store: "facts", kind: "text", text: "developer", k: 5 };
```

### `MemoryRecallOpts`

作为 [`memory.recall`](ops-reference.md#memoryrecall) 第二个参数传入的可选模型覆写（`model`、`rerank_model`）。

```ts
// af-prelude-version: 2
const recallOpts: MemoryRecallOpts = { model: "embed", rerank_model: "rerank" };
```

### `AgentMemoryStoreInfo`

[`AgentMemoryInfo`](types-reference.md#agentmemoryinfo) 中单个已配置记忆存储的运行时元数据（`backend`、`table`、`features`、`locality`）。

```ts
// af-prelude-version: 2
function isDeploymentScoped(s: AgentMemoryStoreInfo): boolean {
  return s.locality === "deployment";
}
```

### `AgentMemoryInfo`

附着在 [`AgentInfo`](types-reference.md#agentinfo) 上的记忆方案摘要。

```ts
// af-prelude-version: 2
function storeNames(m: AgentMemoryInfo): string[] {
  return Object.keys(m.stores || {});
}
```

### `AgentInfo`

由 [`agent.info`](ops-reference.md#agentinfo) 返回的有效身份与运行时能力描述。

```ts
// af-prelude-version: 2
function hasCap(info: AgentInfo, cap: string): boolean {
  return (info.capabilities || []).indexOf(cap) >= 0;
}
```

### `AgentConfig`

由 [`agent.config`](ops-reference.md#agentconfig) 返回的部署配置，其中凭据已脱敏为 `{ env }` / `{ cred }` 标记。

```ts
// af-prelude-version: 2
function getPrompt(cfg: AgentConfig, key: string): string {
  return cfg.prompts[key] || "";
}
```

### `AgentSummary`

由 [`agent.list`](ops-reference.md#agentlist) 返回的会话摘要条目（`session_id`、`agent`、可选 `parent_id`）。

```ts
// af-prelude-version: 2
function childSessions(list: AgentSummary[], parentId: string): AgentSummary[] {
  return list.filter((s) => s.parent_id === parentId);
}
```

### `AgentSpawnResult`

[`agent.spawn`](ops-reference.md#agentspawn) 的返回结果，包含新派生子会话的 `address`、`session_id` 与 `agent` 名称。

```ts
// af-prelude-version: 2
function pingSpawned(res: AgentSpawnResult): void {
  agent.send(res.address, { text: "hello child" });
}
```

### `SchedulerTimerRef`

[`scheduler.every`](ops-reference.md#schedulerevery)、[`scheduler.after`](ops-reference.md#schedulerafter) 与 [`scheduler.cron`](ops-reference.md#schedulercron) 返回的定时器句柄 `{ id }`。

```ts
// af-prelude-version: 2
function cancelLater(ref: SchedulerTimerRef): boolean {
  return scheduler.cancel(ref.id);
}
```

### `UserIdentity`

[`UserProfile`](types-reference.md#userprofile) 中的渠道身份条目（`channel`、`username?`、`name?`）。

```ts
// af-prelude-version: 2
function identityLabel(id: UserIdentity): string {
  return id.channel + ":" + (id.username || id.name || "unknown");
}
```

### `UserProfile`

由 [`user.get`](ops-reference.md#userget)、[`user.list`](ops-reference.md#userlist) 以及（当 `registered: true` 时）[`user.current`](ops-reference.md#usercurrent) 返回的已注册用户资料。

```ts
// af-prelude-version: 2
function displayUser(p: UserProfile): string {
  return p.display_name || p.id;
}
```

### `UserCurrent`

[`user.current`](ops-reference.md#usercurrent) 的返回值：`{ registered: false }` 或 `{ registered: true } & UserProfile`。

```ts
// af-prelude-version: 2
function currentUserId(): string | null {
  const u: UserCurrent = user.current();
  return u.registered ? u.id : null;
}
```

### `UserInfo`

已弃用的 [`UserCurrent`](types-reference.md#usercurrent) 别名（类型完全一致），请优先使用 `UserCurrent`。

```ts
// af-prelude-version: 2
function isRegistered(u: UserInfo): boolean {
  return u.registered;
}
```

### `UserUsageDetails`

当 [`UserUsage`](types-reference.md#userusage) 中 `registered: true` 时的 token 用量与配额明细，由 [`user.usage`](ops-reference.md#userusage) 返回。

```ts
// af-prelude-version: 2
function hasQuotaRemaining(d: UserUsageDetails): boolean {
  return Boolean(d.unlimited) || (d.remaining || 0) > 0;
}
```

### `UserUsage`

[`user.usage`](ops-reference.md#userusage) 的返回值：`{ registered: false }` 或 [`UserUsageDetails`](types-reference.md#userusagedetails)。

```ts
// af-prelude-version: 2
function usageSummary(u: UserUsage): string {
  return u.registered ? "calls=" + u.calls + ", billable=" + u.billable : "unregistered";
}
```

### `UserHasCredentialResult`

[`user.has_credential`](ops-reference.md#userhas_credential) 的返回结果，指示该用户是否已存储 `service` 凭据（`present`）。

```ts
// af-prelude-version: 2
function ensureUserCred(res: UserHasCredentialResult): void {
  if (!res.present) throw new Error("Missing user credential for " + res.service);
}
```

### `TriggerSpec`

[`RuntimeTriggersResult`](types-reference.md#runtimetriggersresult) 中的单条触发器定义（`event`、`cron`、`every`）。

```ts
// af-prelude-version: 2
function isBootTrigger(tSpec: TriggerSpec): boolean {
  return tSpec.run_on_boot;
}
```

### `RuntimeTriggersResult`

[`runtime.triggers`](ops-reference.md#runtimetriggers) 的返回值，包含 `ok` 与 `triggers`。

```ts
// af-prelude-version: 2
function triggerNames(res: RuntimeTriggersResult): string[] {
  return res.triggers.map((tr) => tr.name);
}
```

### `CredentialResult`

[`credential.get`](ops-reference.md#credentialget) 的返回值，携带 `ok`、`name` 与明文 `value`。

```ts
// af-prelude-version: 2
function bearerHeader(c: CredentialResult): string {
  return "Bearer " + c.value;
}
```

### `MailImapFetchOpts`

[`mail.imap_fetch`](ops-reference.md#mailimap_fetch) 的选项，包含服务器连接信息、`mailbox`、`unseen`、`limit` 及按用户凭据 `auth: { service }`。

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

[`MailImapFetchResult`](types-reference.md#mailimapfetchresult) 中的单封邮件（`seq`、`uid`、`flags`、`subject`、`from`、`to`、RFC 3339 `date` 以及在 256 KiB 处截断的 `body`）。

```ts
// af-prelude-version: 2
function subjectLine(m: MailImapMessage): string {
  return (m.subject || "(no subject)") + " <" + (m.from || "unknown") + ">";
}
```

### `MailImapFetchResult`

[`mail.imap_fetch`](ops-reference.md#mailimap_fetch) 的返回结果，包含 `ok`、`mailbox`、`count` 与 `messages`。

```ts
// af-prelude-version: 2
function latestSubject(res: MailImapFetchResult): string {
  return res.messages.length > 0 ? (res.messages[0].subject || "") : "";
}
```

### `MailSmtpSendOpts`

[`mail.smtp_send`](ops-reference.md#mailsmtp_send) 的选项，指定 SMTP 服务器、`from`、`to`、`subject`、`text_body` / `body` 及按用户凭据 `auth: { service }`。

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

[`mail.smtp_send`](ops-reference.md#mailsmtp_send) 的返回结果，报告 `ok` 与被接收的收件人数量 `sent`。

```ts
// af-prelude-version: 2
function didSendAll(res: MailSmtpSendResult, expected: number): boolean {
  return res.ok && res.sent === expected;
}
```

## 搜索、浏览器与系统时间

### `SearchWebOpts`

[`search.web`](ops-reference.md#searchweb) 的选项：`engine`、`count` 与 `time_range`（`"OneDay"`、`"OneWeek"`、`"OneMonth"`、`"OneYear"` 或 `"YYYY-MM-DD..YYYY-MM-DD"`）。

```ts
// af-prelude-version: 2
const searchOpts: SearchWebOpts = { engine: "google", count: 5, time_range: "OneWeek" };
```

### `SearchWebResult`

[`SearchWebResponse`](types-reference.md#searchwebresponse) 中的单条搜索命中（`title`、`url`、`site`、`summary`、`snippet`、`content`、`published`、`score`、`engine`）。

```ts
// af-prelude-version: 2
function formatSearchHit(hit: SearchWebResult): string {
  return hit.title + " - " + (hit.url || "");
}
```

### `SearchWebResponse`

[`search.web`](ops-reference.md#searchweb) 的返回响应，包含 `ok`、`query`、`engine`、`count`、`results` 与 `time_cost_ms`。

```ts
// af-prelude-version: 2
function hitTitles(res: SearchWebResponse): string[] {
  return res.results.map((r) => r.title);
}
```

### `SearchEnginesResult`

[`search.engines`](ops-reference.md#searchengines) 的返回值，列出已配置的 `engines` 与默认引擎 `default`。

```ts
// af-prelude-version: 2
function pickEngine(info: SearchEnginesResult): string {
  return info.default || info.engines[0] || "";
}
```

### `BrowserOpenOpts`

[`browser.open`](ops-reference.md#browseropen) 的选项：初始 `url`、`wait_until`、`timeout_ms`、`user_agent`、`viewport_width` 与 `viewport_height`。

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

由 [`browser.open`](ops-reference.md#browseropen) 返回的页面句柄信息（`ok`、`handle`、`id`、`url`、`title`、`status`）。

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

[`browser.goto`](ops-reference.md#browsergoto) 的导航选项（`wait_until`、`timeout_ms`）。

```ts
// af-prelude-version: 2
const gotoOpts: BrowserGotoOpts = { wait_until: "domcontentloaded", timeout_ms: 10000 };
```

### `BrowserGotoResult`

[`browser.goto`](ops-reference.md#browsergoto) 的返回结果（`ok`、`url`、`title`、`status`）。

```ts
// af-prelude-version: 2
function isHttpOk(res: BrowserGotoResult): boolean {
  return res.ok && (res.status || 200) < 400;
}
```

### `BrowserClickOpts`

[`browser.click`](ops-reference.md#browserclick) 的点击选项（`button`、`click_count`、`timeout_ms`）。

```ts
// af-prelude-version: 2
const clickOpts: BrowserClickOpts = { button: "left", click_count: 2, timeout_ms: 3000 };
```

### `BrowserTypeOpts`

[`browser.type`](ops-reference.md#browsertype) 的输入选项（`delay_ms`、`timeout_ms`）。

```ts
// af-prelude-version: 2
const typeOpts: BrowserTypeOpts = { delay_ms: 20, timeout_ms: 5000 };
```

### `BrowserActionOpts`

[`browser.fill`](ops-reference.md#browserfill) 与 [`browser.press`](ops-reference.md#browserpress) 的超时选项（`timeout_ms`）。

```ts
// af-prelude-version: 2
const actionOpts: BrowserActionOpts = { timeout_ms: 4000 };
```

### `BrowserWaitOpts`

[`browser.wait_for`](ops-reference.md#browserwait_for) 的等待选项（`state`：`"visible" | "hidden" | "attached" | "detached"`、`timeout_ms`）。

```ts
// af-prelude-version: 2
const waitOpts: BrowserWaitOpts = { state: "visible", timeout_ms: 8000 };
```

### `BrowserContentOpts`

[`browser.content`](ops-reference.md#browsercontent) 的提取选项（`mode`：`"text" | "html" | "markdown" | "links"`、`max_chars`、`save_to`）。

```ts
// af-prelude-version: 2
const contentOpts: BrowserContentOpts = { mode: "markdown", max_chars: 12000, save_to: "article.md" };
```

### `BrowserLink`

当以 `mode: "links"` 调用 [`browser.content`](ops-reference.md#browsercontent) 时在 `links` 中返回的单个 `{ text, href }` 链接项。

```ts
// af-prelude-version: 2
function externalLinks(links: BrowserLink[]): string[] {
  return links.map((l) => l.href).filter((h) => h.indexOf("https://") === 0);
}
```

### `BrowserContentResult`

[`browser.content`](ops-reference.md#browsercontent) 的返回结果，包含提取到的 `text`/`html`/`markdown`/`links` 及可选的暂存区 `saved` 元数据。

```ts
// af-prelude-version: 2
function pickText(res: BrowserContentResult): string {
  return res.markdown || res.text || "";
}
```

### `BrowserScreenshotOpts`

[`browser.screenshot`](ops-reference.md#browserscreenshot) 的截图选项（`full_page`、`format`、`save_to`、`base64`、`timeout_ms`）。

```ts
// af-prelude-version: 2
const shotOpts: BrowserScreenshotOpts = { full_page: false, format: "png", save_to: "view.png" };
```

### `BrowserScreenshotResult`

[`browser.screenshot`](ops-reference.md#browserscreenshot) 的返回结果（`ok`、`url`、`format`、`mime`、`size`，以及可选的 `handle`/`path`/`data_base64`/`saved`）。

```ts
// af-prelude-version: 2
function shotHandle(res: BrowserScreenshotResult): string | undefined {
  return res.handle || res.saved?.handle;
}
```

### `BrowserOKResult`

[`browser.click`](ops-reference.md#browserclick)、[`browser.fill`](ops-reference.md#browserfill)、[`browser.type`](ops-reference.md#browsertype)、[`browser.press`](ops-reference.md#browserpress)、[`browser.wait_for`](ops-reference.md#browserwait_for) 与 [`browser.close`](ops-reference.md#browserclose) 返回的标准 `{ ok: boolean }` 确认对象。

```ts
// af-prelude-version: 2
function ensureBrowserOK(res: BrowserOKResult): void {
  if (!res.ok) throw new Error("browser action failed");
}
```

### `OSDateFields`

在不传格式字符串或传入 `""` / `"*t"` / `"!*t"` 调用 [`os.date`](ops-reference.md#osdate) 时返回的 UTC 日历字段结构。

```ts
// af-prelude-version: 2
function currentYearUTC(): number {
  const d: OSDateFields = os.date();
  return d.year;
}
```

## 路由器与全局接口表面

### `RouterState`

在 `gateway.route` 路由脚本中通过 `router.state` 暴露的持久键值存储接口（[`router.state.get`](ops-reference.md#routerstateget)、[`router.state.set`](ops-reference.md#routerstateset)、[`router.state.delete`](ops-reference.md#routerstatedelete)、[`router.state.list`](ops-reference.md#routerstatelist)）。

```ts
// af-prelude-version: 2
function readRouteCount(state: RouterState, key: string): number {
  return state.get<number>(key) ?? 0;
}
```

### `RouterInboxItem`

在 `gateway.route` 路由脚本中调用 `session.inbox()` 返回的入站项（[`router: session.inbox & deliver`](ops-reference.md#router-sessioninbox--deliver)）。

```ts
// af-prelude-version: 2
function describeRouteItem(item: RouterInboxItem): string {
  return item.agent + " <- " + item.message.from;
}
```

### `RouterDeliverOp`

在 `gateway.route` 路由脚本中传给 `af.op(...)` 以将消息投递到目标会话键的操作载荷（`type: "deliver"`）。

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

`gateway.route` 路由脚本内可用的完整全局接口表面（`router.state`、`session.inbox`、`af`、`log`、`runtime`、`json`）。

```ts
// af-prelude-version: 2
function useRouterGlobals(g: RouterGlobals): void {
  const item = g.session.inbox();
  g.log.info("routing message for " + item.agent);
}
```

### `SandclaveGlobals`

注入到智能体循环 VM 中的完整 Prelude v2 全局命名空间表面。

```ts
// af-prelude-version: 2
function runtimeVersion(g: SandclaveGlobals): number {
  return g.af.version;
}
```
