# 类型

从手头的值出发。每个条目都列出字段、示例和相关操作。可以直接搜索类型的英文名称。

| 正在处理的内容 | 对应类型 |
| --- | --- |
| 收到的消息或模型提示词 | [`Message`](#message) · [`ChatMessage`](#chatmessage) |
| 工具和问答结果 | [`ToolSpec`](#toolspec) · [`LoopOptions`](loops-reference.md#chat-and-turn-options) · [`TurnResult`](loops-reference.md#turn-failures) |
| 已保存的对话或文件 | [`TurnRecord`](#turnrecord) · [`FileEntry`](#fileentry) |
| 执行命令 | [`ShellJobOpts`](#shelljobopts) · [`ExecResult`](#execresult) · [`SandboxJob`](#sandboxjob) |

可以直接打开 [Prelude](../ts/af.d.ts)、[工具](../ts/standard_tools.d.ts)或[循环](../ts/standard_loops.d.ts)的类型声明。调用签名和所需能力见[操作](ops-reference.md)。

## 共享基础类型

### `AuthRef`

引用宿主侧保存的凭据服务名称，而不把密钥明文暴露进 JS VM。由 [`http.request`](ops-reference.md#httprequest)、[`mail.imap_fetch`](ops-reference.md#mailimapfetch) 与 [`mail.smtp_send`](ops-reference.md#mailsmtpsend) 使用。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `service` | `string` | 是 | 宿主侧存储的凭据服务名称（由 Go 解析，绝不暴露给 JS）。 |

```ts
// af-prelude-version: 2
const auth: AuthRef = { service: "github" };
const res = http.get("https://api.github.com/user", { auth });
```

### `MediaPart`

文本或媒体附件描述符（`"text"`、`"image"`、`"audio"`、`"video"`、`"file"`）。入站渠道附件会携带 blob 句柄（`"media:<sha256>"`），使原始字节始终留在 JS VM 之外，直到在 [`session.send`](ops-reference.md#sessionsend)、[`llm.chat`](ops-reference.md#llmchat) 或 [`llm.embed`](ops-reference.md#llmembed) 的边界处解析。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"text" \| "image" \| "audio" \| "video" \| "file" \| string` | 是 | 媒体分片类型：`"text"`、`"image"`、`"audio"`、`"video"`、`"file"` 或特定提供商字符串。 |
| `text` | `string` | 否 | 当 `type` 为 `"text"` 时的文本内容。 |
| `mime` | `string` | 否 | MIME 类型（如 `"image/png"`、`"audio/wav"`、`"application/pdf"`）。 |
| `handle` | `string` | 否 | 内容寻址的 blob 句柄（`"media:<sha256>"`）；在提供商或渠道边界解析为字节。 |
| `url` | `string` | 否 | 远程 URL 或提供商文件 URI（如 `mm_file://...`、`ms://...`）。 |
| `data` | `string` | 否 | Base64 编码的内联数据。 |
| `name` | `string` | 否 | 展示给模型或渠道的可选文件名。 |
| `size` | `number` | 否 | 已知时媒体载荷的字节大小。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 当前会话中的暂存文件名。 |
| `handle` | `string` | 是 | 内容寻址的 blob 句柄（`"media:<sha256>"`）。 |
| `size` | `number` | 是 | 已保存的字节数。 |
| `truncated` | `boolean` | 否 | 若保存输出触及大小上限而被截断则为 `true`。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `method` | `string` | 否 | HTTP 方法（默认为 `"GET"`）。 |
| `url` | `string` | 是 | 目标 URL（必须满足统一 `net` 访问控制策略）。 |
| `headers` | `Record<string, string>` | 否 | 附加请求头（`Record<string, string>`）。 |
| `query` | `Record<string, string>` | 否 | URL 查询参数（`Record<string, string>`）。 |
| `body` | `string` | 否 | 原始请求体字符串。 |
| `json` | `Record<string, unknown>` | 否 | JSON 对象请求体（`Record<string, unknown>`）；优先于 `body` 并自动设置 `Content-Type: application/json`。 |
| `auth` | `AuthRef` | 否 | 在请求时由宿主注入的凭据引用（`AuthRef`）。 |
| `timeout` | `number` | 否 | 请求超时时间，单位为**秒**（默认 `30`，上限 `120`）。 |
| `save_to` | `string` | 否 | 将响应体保存到此名称的会话暂存文件。 |
| `idempotency_key` | `string` | 否 | 用于有副作用 HTTP 调用的持久化幂等键。 |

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

由 [`http.request`](ops-reference.md#httprequest)、[`http.get`](ops-reference.md#httpget) 和 [`http.post`](ops-reference.md#httppost) 返回的响应对象，包含状态码、响应头、响应体、截断标志以及可选的暂存区 `saved` 元数据（只要收到 HTTP 响应即含 4xx/5xx，`ok` 均返回 `true`；传输或 ACL 错误会抛出异常）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 只要收到 HTTP 响应即返回 `true`（含 4xx/5xx）；传输、ACL 或超时错误会直接抛出异常。 |
| `status` | `number` | 是 | HTTP 状态码（如 `200`、`404`、`500`）。 |
| `headers` | `Record<string, string>` | 是 | 响应头（`Record<string, string>`）。 |
| `body` | `string` | 是 | 响应体文本（上限 10 MiB）。 |
| `truncated` | `boolean` | 否 | 若 `body` 超过 10 MiB 上限而被截断则为 `true`。 |
| `saved` | `ScratchSaveInfo` | 否 | 当 `save_to` 将响应体写入会话暂存区时返回的元数据（`ScratchSaveInfo`）。 |
| `save_error` | `string` | 否 | 若 `save_to` 失败时的错误信息（请求本身仍会返回）。 |

```ts
// af-prelude-version: 2
function parseJsonResponse(res: HTTPResponse): unknown {
  if (res.status < 200 || res.status >= 300) throw new Error("HTTP " + res.status);
  return json.decode(res.body);
}
```

## 安全脚本过滤器

安全脚本过滤器（`safety.script_filters`）运行在**没有** Sandclave prelude 的纯 ES QuickJS-NG 裸 VM 中（其中不存在 `session`、`llm`、`http`、`log`、`json` 等全局对象）。

### `SafetyIngressInput`

传入入站安全过滤器 `ingress(input)` 钩子的输入对象，包含入站 `message`、`source`、`session_id` 与 `annotations`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | `string` | 是 | 待检查的入站消息文本。 |
| `source` | `"channel" \| "agent" \| "scheduler" \| "system" \| string` | 是 | 轮次来源（`"channel"`、`"agent"`、`"scheduler"`、`"system"`）。 |
| `session_id` | `string` | 是 | 目标会话 ID。 |
| `annotations` | `Record<string, string>` | 是 | 前置过滤器附加的字符串注解（如 `source-attribution`、`signal-gate`、`steady-directive`、`support-offer`、`affect-guard`）。 |

```ts
function inspectIngress(input: SafetyIngressInput): string {
  return "[" + input.source + "] " + input.message;
}
```

### `SafetyIngressResult`

入站安全过滤器钩子的返回值：可改写 `text`、使用 `drop` / `skip` 拦截或跳过轮次并给出 `refusal`、通过 `redirect` / `model` 覆盖模型、附加 `directives` 或补充 `annotations`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 否 | 改写后的入站消息文本。 |
| `drop` | `boolean` | 否 | 为 `true` 时拦截该轮次（会对非布尔值做真值转换）。 |
| `skip` | `boolean` | 否 | 省略时默认等于 `drop`（`{ drop: true }` 隐含 `skip: true`）。 |
| `refusal` | `string` | 否 | 拦截时返回给调用方的拒绝提示文本。 |
| `reason` | `string` | 否 | 记录到日志与追踪中的拦截原因。 |
| `redirect` | `string` | 否 | 覆盖本轮使用的模型别名（优先于 `model`；拦截时忽略）。 |
| `model` | `string` | 否 | 当 `redirect` 未设置时的模型覆盖别名。 |
| `directive` | `string` | 否 | 附加到本轮的单条系统指令（排在 `directives` 之前）。 |
| `directives` | `string[]` | 否 | 按顺序附加的更多系统指令（跳过纯空白项）。 |
| `annotations` | `Record<string, string \| number \| boolean>` | 否 | 合并到本轮的注解（基础类型会转为字符串，忽略对象与 null）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 是 | 待检查的出站回复文本。 |
| `source` | `string` | 是 | 来源标识。 |
| `session_id` | `string` | 是 | 发出回复的会话 ID。 |
| `annotations` | `Record<string, string>` | 是 | 来自入站与前置出站过滤器的字符串注解。 |

```ts
function readEgressText(input: SafetyEgressInput): string {
  return input.text.trim();
}
```

### `SafetyEgressResult`

出站安全过滤器钩子的返回值：可改写 `text`，或用 `drop` 拦截出站回复并提供可选的 `fallback` 与 `reason`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 否 | 改写后的出站回复文本。 |
| `drop` | `boolean` | 否 | 为 `true` 时拦截该出站回复。 |
| `fallback` | `string` | 否 | 当 `drop` 为 `true` 时发送的兜底替代文本。 |
| `reason` | `string` | 否 | 记录出站拦截或改写的审计原因。 |
| `annotations` | `Record<string, string \| number \| boolean>` | 否 | 合并到出站记录的注解（基础类型转为字符串）。 |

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

| 成员 | 签名 | 说明 |
| --- | --- | --- |
| `ingress` | `(input: SafetyIngressInput) => SafetyIngressResult \| null \| undefined \| void` | 检查入站轮次并可选地改写、拦截、重定向模型或附加注解。 |

```ts
const ingress: SafetyIngressHook = (input) => {
  if (!input.message) return { drop: true, reason: "empty" };
  return { text: input.message.trim() };
};
```

### `SafetyEgressHook`

`safety.script_filters` 导出为 `egress(input)` 的出站钩子函数签名。

| 成员 | 签名 | 说明 |
| --- | --- | --- |
| `egress` | `(input: SafetyEgressInput) => SafetyEgressResult \| null \| undefined \| void` | 检查出站回复并可选地改写、拦截并返回兜底文本或附加注解。 |

```ts
const egress: SafetyEgressHook = (input) => {
  return { text: input.text, annotations: { sanitized: true } };
};
```

## 会话、消息与 LLM

### `Provenance`

[`Message`](types-reference.md#message) 上的来源元数据，标识 `kind`（`"channel"`、`"agent"`、`"scheduler"`、`"system"`、`"timer"`、`"shell"`）、`principal`、可选 `user_uuid`、`membership_uuid` 以及 `request_id`（供 [`agent.reply`](ops-reference.md#agentreply) 使用）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `"channel" \| "agent" \| "scheduler" \| "system" \| "timer" \| "shell" \| "studio" \| string` | 是 | 核心分配的来源类型：`"channel"`、`"agent"`、`"scheduler"`、`"timer"`、`"shell"`、`"system"` 或 `"studio"`。 |
| `principal` | `string` | 是 | 经过认证的主体标识（如 `"agent:planner"`、`"trigger:<name>"`、`"session:<id>"`）。 |
| `parent` | `string` | 否 | 派生或生命周期通知时的父会话 ID。 |
| `user_uuid` | `string` | 否 | 解析后的租户用户 UUID（未关联时为 `""`，未标记时省略）。 |
| `membership_uuid` | `string` | 否 | 经校验的群组成员 UUID，用于按 `(user, group)` 隔离文件与记忆。 |
| `request_id` | `string` | 否 | 用于 `agent.request` / `agent.reply` 的关联请求 ID。 |

```ts
// af-prelude-version: 2
function isMaintenanceTurn(p?: Provenance): boolean {
  return p?.kind === "system" || p?.kind === "scheduler";
}
```

### `Message`

由 [`session.inbox`](ops-reference.md#sessioninbox) 与 [`agent.request`](ops-reference.md#agentrequest) 返回的邮箱消息项，携带 `id`、`type`、`from`，以及可选的 `text`、`channel`、`reply_to`、`payload`、`attachments` 与 `provenance`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 唯一消息标识符。 |
| `type` | `"user" \| "timer" \| "agent" \| "shell.result" \| "cron" \| "confirm.decision" \| "boot" \| "system" \| string` | 是 | 信封类型：`"user"`、`"timer"`、`"agent"`、`"shell.result"`、`"cron"`、`"confirm.decision"`、`"system"` 或 `"boot"`。 |
| `from` | `string` | 是 | 核心标记的发送方（如 `"telegram:123"`、`"agent:lead"`、`"system:shell"`）。 |
| `to` | `string` | 否 | 可选目标地址。 |
| `text` | `string` | 否 | 存在时的主文本内容。 |
| `channel` | `string` | 否 | 渠道消息所属的渠道名称。 |
| `reply_to` | `string` | 否 | `session.send()` 使用的渠道回复目标。 |
| `origin_owner` | `string` | 否 | 中继或发起轮次的所属会话键。 |
| `payload` | `Record<string, unknown>` | 否 | 按类型或渠道携带的元数据：`{ timer_id }`（`timer`）、`SandboxJob`（`shell.result`）、`{ event: "agent.died", session_id, agent, reason }`（`system`）、OpenAI `chatapi` 元数据或渠道字段（`chat_id`、`scene`、`mentioned`、`identity_id`、`registered`、`trust`、`native_from` 等）。 |
| `attachments` | `MediaPart[]` | 否 | 携带 blob 句柄的入站 `MediaPart[]`（原始字节不进入 JS）。 |
| `provenance` | `Provenance` | 否 | 核心分配的 `Provenance`（脚本不可伪造）。 |
| `ts` | `number` | 否 | Unix 时间戳（秒）。 |

```ts
// af-prelude-version: 2
function summarizeMessage(msg: Message): string {
  return msg.type + " from " + msg.from + ": " + (msg.text || "");
}
```

### `UserTextMessage`

收窄后的用户文本消息类型（`Message & { type: "user"; text: string }`），供可选类型守卫使用。

```ts
// af-prelude-version: 2
function isUserText(msg: Message): msg is UserTextMessage {
  return msg.type === "user" && typeof msg.text === "string" && msg.text.length > 0;
}
```

### `AgentRequestMessage`

收窄后的智能体请求消息类型（`Message & { type: "agent"; provenance: Provenance & { kind: "agent"; request_id: string }; payload: Record<string, unknown> }`）。

```ts
// af-prelude-version: 2
function isAgentReq(msg: Message): msg is AgentRequestMessage {
  return msg.type === "agent" && typeof msg.provenance?.request_id === "string" && !!msg.payload;
}
```

### `ShellResultMessage`

收窄后的后台 Shell 完成事件类型（`Message & { type: "shell.result"; payload: SandboxJob }`）。

```ts
// af-prelude-version: 2
function isShellResult(msg: Message): msg is ShellResultMessage {
  return msg.type === "shell.result" && typeof msg.payload?.id === "string";
}
```

### `SessionSendOpts`

[`session.send`](ops-reference.md#sessionsend) 与 [`session.push`](ops-reference.md#sessionpush) 的可选参数对象，用于携带 `attachments`（`MediaPart[]`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `attachments` | `MediaPart[]` | 否 | 在渠道出站边界解析的 `MediaPart[]` 附件（句柄、URL 或 base64）。 |

```ts
// af-prelude-version: 2
const sendOpts: SessionSendOpts = {
  attachments: [{ type: "image", mime: "image/png", handle: "media:1234", name: "plot.png" }],
};
session.send("Attached plot.", sendOpts);
```

### `ChatMessage`

传给 [`llm.chat`](ops-reference.md#llmchat)、[`llm.stream`](ops-reference.md#llmstream)、[`llm.forward`](ops-reference.md#llmforward) 或 [`token_budget`](ops-reference.md#tokenbudget) 的单条对话消息。支持纯文本 `content`、多模态 `parts`、`tool_calls`、`tool_call_id`/`tool_result` 与 `thinking_blocks`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `role` | `"system" \| "developer" \| "user" \| "assistant" \| "tool"` | 是 | 消息角色：`"system"`、`"developer"`、`"user"`、`"assistant"` 或 `"tool"`。 |
| `content` | `string` | 否 | 纯文本消息内容。 |
| `parts` | `MediaPart[]` | 否 | 多模态 `MediaPart[]` 数组（`content` 的替代形式）。 |
| `tool_calls` | `ToolCallSpec[]` | 否 | 助手发起的工具调用列表（`ToolCallSpec[]`）。 |
| `tool_call_id` | `string` | 否 | `"tool"` 角色轮次对应的工具调用 ID。 |
| `tool_result` | `unknown` | 否 | `"tool"` 轮次上的结构化工具结果。 |
| `thinking_blocks` | `Array<Record<string, unknown>>` | 否 | 在 Anthropic/Responses/Gemini 多轮工具调用中原样回放的原始推理块。 |

```ts
// af-prelude-version: 2
const history: ChatMessage[] = [
  { role: "system", content: "You are concise." },
  { role: "user", parts: [{ type: "text", text: "Summarize this." }] },
];
```

### `ToolCallSpec`

表示 [`ChatResponse`](types-reference.md#chatresponse) 或 [`ReplySpec`](types-reference.md#replyspec) 中模型请求的工具调用，包含 `id`、`name`、解析后的 `args` 以及原始 `arguments` JSON 文本。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 否 | 提供商分配的工具调用 ID。 |
| `name` | `string` | 是 | 要执行的工具名称。 |
| `args` | `Record<string, unknown>` | 否 | 解码后的参数对象（在 `llm.chat` / `llm.stream` 中为空时可能为 `null`）。 |
| `arguments` | `string` | 否 | 模型返回的原始 JSON 参数字符串；`session.reply` 优先使用它而非 `args`（修改 `args` 时需清空此字段）。 |

```ts
// af-prelude-version: 2
function dispatchToolCall(call: ToolCallSpec): unknown {
  return tools.run(call.name, call.args || {});
}
```

### `Usage`

由 [`llm.chat`](ops-reference.md#llmchat)、[`llm.embed`](ops-reference.md#llmembed) 与 [`llm.decide`](ops-reference.md#llmdecide) 返回的 token 计量对象（`input`、`output`，以及可选的 `cached`、`cache_write`、`reasoning`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `input` | `number` | 是 | 提示词输入 token 数。 |
| `output` | `number` | 是 | 补全输出 token 数。 |
| `cached` | `number` | 否 | 命中缓存的输入 token 数（提供商上报时）。 |
| `cache_write` | `number` | 否 | 写入提示词缓存的 token 数（提供商上报时）。 |
| `reasoning` | `number` | 否 | 推理思考 token 数（提供商上报时）。 |

```ts
// af-prelude-version: 2
function totalTokens(u: Usage): number {
  return u.input + u.output + (u.reasoning || 0);
}
```

### `ChatResponse`

由 [`llm.chat`](ops-reference.md#llmchat) 与 [`llm.forward`](ops-reference.md#llmforward) 返回的响应，包含 `text`、`thinking`、`thinking_blocks`、`tool_calls`、`finish_reason`、`usage` 以及可选 `media`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 是 | 助手回复文本。 |
| `thinking` | `string` | 是 | 可读的推理文本（无则为空字符串 `""`）。 |
| `thinking_blocks` | `Array<Record<string, unknown>> \| null` | 否 | 原始提供商推理块（`thinking`/`redacted_thinking`、`reasoning` 或 `thought`），无则为 `null`。 |
| `tool_calls` | `ToolCallSpec[] \| null` | 否 | 模型请求的工具调用列表（`ToolCallSpec[]`），无则为 `null`。 |
| `finish_reason` | `"stop" \| "length" \| "tool_calls" \| "content_filter" \| string` | 是 | 结束原因：`"stop"`、`"length"`、`"tool_calls"`、`"content_filter"` 等。 |
| `usage` | `Usage` | 是 | Token 用量统计（`Usage`）。 |
| `media` | `MediaPart[]` | 否 | 提供商返回的输出媒体分片列表。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 否 | 最终助手回复文本。 |
| `tool_calls` | `ToolCallSpec[]` | 否 | 转发给 OpenAI 兼容客户端的工具调用。 |
| `finish_reason` | `"stop" \| "length" \| "tool_calls" \| "content_filter" \| string` | 否 | 结束原因（`"stop"`、`"tool_calls"`、`"length"`、`"content_filter"`）。 |
| `usage` | `Usage` | 否 | Token 用量元数据（`Usage`）。 |
| `reasoning` | `string` | 否 | 在配置允许时返回给客户端的推理文本。 |
| `thinking` | `string` | 否 | `reasoning` 的别名（便于直接透传 `llm.chat` / `llm.forward` 返回值）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `delta` | `string` | 否 | 流式输出期间产生的文本增量片段。 |
| `done` | `boolean` | 否 | 在最后一帧时为 `true`。 |
| `usage` | `Usage` | 否 | 完成时的最终 `Usage` 汇总。 |
| `tool_calls` | `ToolCallSpec[]` | 否 | 累积的 `ToolCallSpec[]`，无则为 `null`。 |
| `thinking` | `string` | 否 | 流式返回的推理文本。 |
| `thinking_blocks` | `Array<Record<string, unknown>>` | 否 | 原始提供商推理块，无则为 `null`。 |
| `finish_reason` | `string` | 否 | 最终结束原因。 |
| `error` | `string` | 否 | 流失败时的错误字符串，无则为 `null`。 |
| `media` | `MediaPart[]` | 否 | 存在时生成的输出 `MediaPart[]`。 |

```ts
// af-prelude-version: 2
function formatFrame(ev: StreamEvent): string {
  return ev.error ? "ERROR: " + ev.error : (ev.delta || "");
}
```

### `LLMStream`

由 [`llm.stream`](ops-reference.md#llmstream) 返回的带 `.close()` 方法的 ES6 `IterableIterator<string>`。在 `for...of` 中提前 `break` 会自动关闭底层流。

| 成员 | 签名 | 说明 |
| --- | --- | --- |
| `[Symbol.iterator]` | `() => IterableIterator<string>` | 支持通过 `for (const delta of llm.stream(...))` 迭代文本增量。 |
| `next` | `() => IteratorResult<string>` | 拉取下一段流式文本增量。 |
| `close` | `() => void` | 提前关闭底层 Go 流（`break` 也会通过 `return()` 自动触发）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"function"` | 是 | 固定为 `"function"`。 |
| `function` | `{ name: string; description: string; parameters: Record<string, unknown>; }` | 是 | 嵌套工具描述符 `{ name, description, parameters }`（其中 `parameters` 为 JSON Schema 对象）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 工具名称。 |
| `description` | `string` | 否 | 展示给模型的工具描述。 |
| `parameters` | `Record<string, unknown>` | 否 | 描述参数的 JSON Schema 对象。 |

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

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| `ToolSpec` | `{ type: "function", function: { name, description, parameters } }` | `tools.list()` 返回的 OpenAI 包装格式。 |
| `FlatToolSpec` | `{ name, description?, parameters? }` | `llm.chat` / `llm.forward` 直接接受的扁平工具定义。 |

```ts
// af-prelude-version: 2
const defs: LLMToolSpec[] = [
  { name: "echo", description: "Echo text", parameters: { type: "object", properties: { text: { type: "string" } } } },
];
```

### `ToolDefSpec`

传给 [`tool.def`](ops-reference.md#tooldef) 以声明脚本工具的参数对象。注意 `ToolDefSpec` 使用 `params`（不同于 `ToolSpec`/`FlatToolSpec` 使用的 `parameters`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 注册到 `tools.list()` 与 `tools.run()` 的工具名称。 |
| `description` | `string` | 否 | 工具描述（可通过 `tools.policy.overrides` 覆盖）。 |
| `params` | `Record<string, unknown>` | 否 | 参数的 JSON Schema（注意：`tool.def` 使用 `params`，而 `ToolSpec` 使用 `parameters`）。 |
| `handler` | `handler(args: Record<string, unknown>): unknown` | 是 | 由 `tools.run()` 调用的同步 JS 函数 `(args: Record<string, unknown>) => unknown`。 |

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

动态工具工厂函数 `(info: AgentInfo) => ToolDefSpec | ToolDefSpec[] | null | undefined`，会在每次 `tools.list()` 时求值（若先调用 `tools.run()` 则惰性求值）。返回 `null` 或 `undefined` 可为当前轮次或租户隐藏该工具。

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

标准库标识符。模型看到的名称使用下划线代替点号。

```ts
const id: StandardToolName = "files.read";
```

### `StandardToolGroup`

工具组或精选预设。

```ts
const group: StandardToolGroup = "preset.coding";
```

### `StandardToolOptions`

请使用 JSON 值。参阅[筛选规则与示例](standard-tools.md#options)。

| 字段 | 含义 |
|---|---|
| `only` | 仅选择指定成员 |
| `exclude` | 排除指定成员 |
| `description` | 替换模型看到的描述 |
| `defaults` | 提供默认参数 |
| `fixed` | 固定并隐藏参数 |
| `requireRevision` | 修改文件时要求提供版本号 |
| `timeout` | 默认命令超时秒数 |

```ts
const settings: StandardToolOptions = { defaults: { limit: 20 }, fixed: { workspace: "app" } };
```

### `StandardToolDefinition`

附带来源和影响类型的可编辑脚本工具。

| 字段 | 含义 |
|---|---|
| `capability` | 主要操作能力 |
| `group` | 目录分组 |
| `effect` | 操作影响类型 |
| `params` | 面向模型的 JSON Schema |

```ts
const definition: StandardToolDefinition = tool.builtin("files.read");
```

### `ToolRunOpts`

传给 [`tools.run`](ops-reference.md#toolsrun) 的可选设置，为有副作用的工具调用提供持久幂等键 `idempotency_key`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `idempotency_key` | `string` | 否 | 用于有副作用工具调用的持久化幂等键。 |

```ts
// af-prelude-version: 2
const runOpts: ToolRunOpts = { idempotency_key: "charge-order-42" };
tools.run("billing:charge", { order_id: 42 }, runOpts);
```

### `LLMThinkingLevel`

推理强度级别（`"off" | "low" | "medium" | "high" | "xhigh" | "max"`），可用于 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams)。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| `"off"` | literal | 关闭扩展推理。 |
| `"low"` | literal | 低推理预算。 |
| `"medium"` | literal | 中等推理预算。 |
| `"high"` | literal | 高推理预算。 |
| `"xhigh"` | literal | 超高推理预算（视提供商支持而定）。 |
| `"max"` | literal | 最大推理预算。 |

```ts
// af-prelude-version: 2
const level: LLMThinkingLevel = "medium";
llm.chat([{ role: "user", content: "Solve this step by step." }], { thinking: level });
```

### `LLMToolChoice`

在 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams) 中控制工具选择策略：`"auto"`、`"none"`、`"required"`、`"function:<name>"`、`{ name }` 或 `{ type: "function", function: { name } }`。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| `"auto"` | literal | 由模型自行决定是否调用工具。 |
| `"none"` | literal | 本次调用禁用工具调用。 |
| `"required"` | literal | 强制模型至少调用一个工具。 |
| `function:<name>` | template literal | 按名称强制调用指定工具。 |
| Named object | `{ name: string }` | 指定必填工具名称的扁平对象。 |
| OpenAI object | `{ type?: "function", function: { name: string } }` | OpenAI 风格的嵌套工具选择对象。 |

```ts
// af-prelude-version: 2
const choice: LLMToolChoice = "function:get_weather";
llm.chat([{ role: "user", content: "Weather in Tokyo?" }], { tools: tools.list(), tool_choice: choice });
```

### `LLMResponseFormat`

在 [`LLMChatOpts`](types-reference.md#llmchatopts) 与 [`LLMForwardParams`](types-reference.md#llmforwardparams) 中约束模型输出格式（`"text"`、`"json_object"`，或嵌套/扁平形式的 `"json_schema"`）。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Text | `{ type: "text" }` | 标准无约束文本输出。 |
| JSON object | `{ type: "json_object" }` | 要求输出合法的 JSON 对象。 |
| Nested schema | `{ type: "json_schema", json_schema: { name, description?, schema?, strict? } }` | OpenAI Chat Completions 接受的嵌套 JSON Schema 格式。 |
| Flat schema | `{ type: "json_schema", name, description?, schema?, strict? }` | `openai-responses` 接受的扁平 JSON Schema 格式。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | `models:` 配置中的模型别名（留空使用智能体或用户默认模型）。 |
| `temperature` | `number` | 否 | 采样温度。 |
| `max_tokens` | `number` | 否 | 最大输出 token 数。 |
| `top_p` | `number` | 否 | 核采样概率阈值 `top_p`。 |
| `stop` | `string \| string[]` | 否 | 停止词字符串或字符串数组。 |
| `seed` | `number` | 否 | 确定性采样随机种子（视提供商支持而定）。 |
| `tools` | `LLMToolSpec[]` | 否 | `ToolSpec` 或 `FlatToolSpec` 工具定义数组。 |
| `tool_choice` | `LLMToolChoice` | 否 | 工具选择策略（`LLMToolChoice`）。 |
| `parallel_tool_calls` | `boolean` | 否 | 是否允许模型单轮并发返回多个工具调用。 |
| `response_format` | `LLMResponseFormat` | 否 | 结构化输出约束（`LLMResponseFormat`）。 |
| `thinking` | `LLMThinkingLevel` | 否 | 推理思考强度级别（`LLMThinkingLevel`）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `temperature` | `number` | 否 | 覆盖采样温度。 |
| `max_tokens` | `number` | 否 | 覆盖最大输出 token 数。 |
| `top_p` | `number` | 否 | 覆盖 `top_p`。 |
| `stop` | `string \| string[]` | 否 | 覆盖停止词序列。 |
| `seed` | `number` | 否 | 覆盖采样种子。 |
| `response_format` | `LLMResponseFormat` | 否 | 覆盖 `response_format`（`LLMResponseFormat`）。 |
| `parallel_tool_calls` | `boolean` | 否 | 覆盖 `parallel_tool_calls`。 |
| `tool_choice` | `LLMToolChoice` | 否 | 覆盖 `tool_choice`（`LLMToolChoice`）。 |
| `thinking` | `LLMThinkingLevel` | 否 | 覆盖 `thinking`（`LLMThinkingLevel`）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | 覆盖模型别名。 |
| `messages` | `ChatMessage[]` | 否 | 完全替换客户端传入的消息列表。 |
| `prepend` | `ChatMessage[]` | 否 | 插入到客户端消息列表之前的消息。 |
| `append` | `ChatMessage[]` | 否 | 追加到客户端消息列表之后的消息。 |
| `tools` | `LLMToolSpec[]` | 否 | 追加到客户端工具列表的额外 `LLMToolSpec[]`。 |
| `max_tokens_cap` | `number` | 否 | 对客户端请求 `max_tokens` 施加的上限。 |
| `params` | `LLMForwardParams` | 否 | 采样参数覆盖（`LLMForwardParams`；必须嵌套在 `params` 下）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | 向量嵌入模型别名（Anthropic/Gemini 不支持并会报错）。 |
| `task` | `"retrieval.query" \| "retrieval.passage" \| "text-matching" \| "clustering" \| "classification" \| string` | 否 | 嵌入任务类型提示（如 `"retrieval.query"`、`"retrieval.passage"`、`"text-matching"`、`"clustering"`、`"classification"`）。 |
| `dimensions` | `number` | 否 | Matryoshka 输出向量维度截断值。 |
| `merged` | `boolean` | 否 | 将全部输入合并为单个 Jina 内容组向量（PDF 仅支持单输入）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `vectors` | `number[][]` | 是 | 生成的嵌入向量列表（`number[][]`）。 |
| `usage` | `Usage` | 是 | Token 用量统计（`Usage`）。 |

```ts
// af-prelude-version: 2
function firstVector(res: LLMEmbedResult): number[] {
  return res.vectors[0] || [];
}
```

### `LLMRerankOpts`

[`llm.rerank`](ops-reference.md#llmrerank) 的选项，用于指定 `provider: rerank` 的 `model` 别名及可选的 `top_n` 上限。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | 配置为 `provider: rerank` 的模型别名。 |
| `top_n` | `number` | 否 | 最多返回的排序结果条数。 |

```ts
// af-prelude-version: 2
const rerankOpts: LLMRerankOpts = { model: "rerank", top_n: 3 };
```

### `LLMRerankItem`

[`LLMRerankResult`](types-reference.md#llmrerankresult) 中的单条带分文档条目（`index`、`score`）。`index` 是对应输入 `documents` 数组的 0 基索引。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `index` | `number` | 是 | 输入 `documents` 数组中的从 0 开始的索引。 |
| `score` | `number` | 是 | 重排模型给出的相关性分数。 |

```ts
// af-prelude-version: 2
function isStrongMatch(item: LLMRerankItem): boolean {
  return item.score >= 0.7;
}
```

### `LLMRerankResult`

[`llm.rerank`](ops-reference.md#llmrerank) 的返回结果，在 `results` 中按序保存 [`LLMRerankItem`](types-reference.md#llmrerankitem) 条目。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `results` | `LLMRerankItem[]` | 是 | 按相关性排序的 `LLMRerankItem` 数组。 |

```ts
// af-prelude-version: 2
function topIndices(res: LLMRerankResult): number[] {
  return res.results.map((r) => r.index);
}
```

### `LLMDecideOpts`

[`llm.decide`](ops-reference.md#llmdecide) 的选项，用于指定可选的 `model` 别名。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | 决策模型别名（`openai-decisions`、`gemini-decisions`、`systemone` 或标准对话模型）。 |

```ts
// af-prelude-version: 2
const decideOpts: LLMDecideOpts = { model: "classifier" };
```

### `DecisionQuestion`

[`llm.decide`](ops-reference.md#llmdecide) 的问题定义，支持 `"boolean"`、`"choice"` 或 `"score"` 判定，并附带 `instructions` 及评估标准/选项/等级。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"boolean" \| "bool" \| "noul" \| "predicate" \| "choice" \| "score"` | 否 | 问题类型：`"boolean"`（别名 `"bool"`、`"noul"`、`"predicate"`，默认）、`"choice"` 或 `"score"`。 |
| `instructions` | `string` | 是 | 针对该问题的评估说明或准则。 |
| `criteria` | `Record<string, string> \| Array<string \| { label?: string; description?: string }>` | 否 | 可选评分准则映射或数组（`Record<string, string>` 或 `Array<string | { label?, description? }>`）。 |
| `choices` | `Array<string \| { value: string; description?: string }>` | 否 | `"choice"` 类型必填（至少 2 项，除非由 `criteria` 推导），支持 `string` 或 `{ value, description? }`。 |
| `levels` | `Array<string \| { label?: string; description?: string }>` | 否 | `"score"` 类型必填（至少 2 项，除非由 `criteria` 推导），支持 `string` 或 `{ label?, description? }`。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 问题键名。 |
| `type` | `"boolean" \| "choice" \| "score"` | 是 | 规范化类型：`"boolean"`、`"choice"` 或 `"score"`。 |
| `value` | `boolean` | 否 | `"boolean"` 问题的布尔判定结果。 |
| `probability` | `number` | 否 | 所选答案的校准概率。 |
| `choice` | `string` | 否 | `"choice"` 问题的选中项。 |
| `score` | `number` | 否 | `"score"` 问题的数值评分。 |
| `legend` | `string[]` | 否 | `"score"` 问题的有序等级标签。 |
| `probabilities` | `Record<string, number>` | 否 | 各候选项的概率映射表。 |
| `confidence` | `number` | 否 | 模型或后端提供的置信度。 |

```ts
// af-prelude-version: 2
function isHighConfidenceYes(ans: DecisionAnswer): boolean {
  return ans.type === "boolean" && ans.value === true && (ans.probability || 0) >= 0.85;
}
```

### `DecisionResponse`

[`llm.decide`](ops-reference.md#llmdecide) 的返回结果，包含 `model`、按键索引的 `answers` 与 token `usage`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 是 | 实际执行评估的模型别名或名称。 |
| `answers` | `Record<string, DecisionAnswer>` | 是 | 问题名称到 `DecisionAnswer` 的映射。 |
| `usage` | `Usage` | 是 | Token 用量统计（`Usage`）。 |

```ts
// af-prelude-version: 2
function readDecision(res: DecisionResponse, key: string): DecisionAnswer | undefined {
  return res.answers[key];
}
```

### `OpenAIRequestParams`

嵌套在 [`OpenAIRequest`](types-reference.md#openairequest) 中的归一化采样参数。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `temperature` | `number` | 否 | 客户端请求的采样温度。 |
| `top_p` | `number` | 否 | 客户端请求的 `top_p`。 |
| `max_tokens` | `number` | 否 | 客户端请求的 `max_tokens`。 |
| `stop` | `string[]` | 否 | 规范化后的停止词数组（`string[]`）。 |
| `seed` | `number` | 否 | 客户端请求的随机种子。 |
| `response_format` | `Record<string, unknown>` | 否 | 客户端原始 `response_format` JSON 对象。 |
| `parallel_tool_calls` | `boolean` | 否 | 客户端请求的 `parallel_tool_calls` 标志。 |

```ts
// af-prelude-version: 2
function effectiveMaxTokens(p: OpenAIRequestParams): number {
  return p.max_tokens || 2048;
}
```

### `OpenAIRequest`

由 [`openai.request`](ops-reference.md#openairequest) 返回的只读入站 OpenAI 兼容请求对象。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 是 | 请求的模型名称。 |
| `stream` | `boolean` | 是 | 客户端是否请求了 SSE 流式输出。 |
| `messages` | `ChatMessage[]` | 是 | 入站 `ChatMessage[]`（可能包含 `"developer"` 角色）。 |
| `params` | `OpenAIRequestParams` | 是 | 规范化的采样参数（`OpenAIRequestParams`）。 |
| `tools` | `FlatToolSpec[]` | 否 | 入站工具定义（`FlatToolSpec[]`）。 |
| `tool_choice` | `string` | 否 | 规范化的工具选择字符串（`"auto"`、`"none"`、`"required"`、`"function:<name>"`）。 |
| `user` | `string` | 否 | 客户端传入的 `user` 字符串（未校验）。 |
| `metadata` | `Record<string, unknown>` | 否 | 客户端原始 `metadata` JSON 对象（可能含 `conversation_id`）。 |

```ts
// af-prelude-version: 2
function requestedStreaming(): boolean {
  return openai.request().stream;
}
```

## 沙箱 Shell、SSH 与文件

### `WorkspaceSkip`

[`ExecResult`](types-reference.md#execresult) 与 [`SandboxJob`](types-reference.md#sandboxjob) 的 `skipped` 字段中的条目，报告未能写回的沙箱文件变更及原因。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string` | 是 | 写回时跳过的工作区相对路径。 |
| `reason` | `string` | 是 | 跳过原因（如超过大小限制、符号链接、配额不足等）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `project` | `string` | 否 | 调用方作用域内的项目名称（默认取档案 `project`，否则为 `"workspace"`）。 |
| `environment` | `string` | 否 | 已声明的沙箱环境名称。 |
| `workdir` | `string` | 否 | 相对于 `/workspace` 的工作目录。 |
| `env` | `Record<string, string>` | 否 | 附加环境变量（`Record<string, string>`）。 |
| `packages` | `string[]` | 否 | 仅对本次作业生效的临时 Nixpkgs 软件包列表。 |
| `timeout` | `number` | 否 | 超时时间，单位为**秒**（`shell.run` 默认 60s、上限 600s；`shell.start` 默认/上限 7200s）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `action` | `"list" \| "add" \| "remove" \| "set" \| "clear" \| "install" \| "uninstall" \| "replace"` | 否 | 操作类型：`"list"`（默认）、`"add"`（`"install"`）、`"remove"`（`"uninstall"`）、`"set"`（`"replace"`）或 `"clear"`。 |
| `packages` | `string[]` | 否 | Nixpkgs 包属性名（`add`/`install`/`remove`/`uninstall` 必填）。 |
| `project` | `string` | 否 | 目标项目（默认取档案 `project`，否则为 `"workspace"`）。 |
| `verify` | `boolean` | 否 | 为 `true` 时在写入 `.sandclave/shell.yaml` 前先执行一次空命令 `":"` 验证包解析。 |
| `translate_apt` | `boolean` | 否 | 为 `true` 时自动将常见 `apt` 包名转换为 Nixpkgs 等价包名。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `action` | `string` | 是 | 实际执行的动作名称。 |
| `project` | `string` | 是 | 目标项目名称。 |
| `manifest_path` | `string` | 是 | 项目内清单文件路径（`".sandclave/shell.yaml"`）。 |
| `packages` | `string[]` | 是 | 更新后的清单 `packages` 列表。 |
| `profile_packages` | `string[]` | 否 | 从智能体 shell 档案继承的软件包列表。 |
| `environment_packages` | `string[]` | 否 | 沙箱环境自带的软件包列表。 |
| `effective_packages` | `string[]` | 是 | 合并并经过策略校验的有效软件包列表。 |
| `added` | `string[]` | 否 | 本次调用新增的软件包。 |
| `removed` | `string[]` | 否 | 本次调用移除的软件包。 |
| `translated` | `Record<string, string[]>` | 否 | 当 `translate_apt: true` 时，`apt` 包名到 Nixpkgs 包名的映射。 |
| `apt_hints` | `Record<string, string[]>` | 否 | 当 `translate_apt: false` 时检测到的 Nixpkgs 替代建议。 |
| `verified` | `boolean` | 是 | 若 `verify: true` 验证通过则为 `true`。 |

```ts
// af-prelude-version: 2
function summarizePackages(res: ShellPackagesResult): string {
  return res.project + ": " + res.effective_packages.join(", ");
}
```

### `ExecResult`

[`shell.run`](ops-reference.md#shellrun) 的返回结果，包含 `stdout`、`stderr`、`exit_code`、`duration_ms`、`timed_out`、`truncated` 以及工作区写回差异（`changed`、`deleted`、`conflicts`、`skipped`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 沙箱成功执行即返回 `true`（即使 `exit_code !== 0`）。 |
| `stdout` | `string` | 是 | 捕获的标准输出（上限 256 KiB）。 |
| `stderr` | `string` | 是 | 捕获的标准错误（上限 256 KiB）。 |
| `exit_code` | `number` | 是 | 进程退出码（成功为 `0`）。 |
| `duration_ms` | `number` | 是 | 执行耗时（毫秒）。 |
| `timed_out` | `boolean` | 是 | 若因超时被终止则为 `true`。 |
| `truncated` | `boolean` | 是 | 若输出超出流限制而被截断则为 `true`。 |
| `project` | `string` | 是 | 挂载到 `/workspace` 的项目名称。 |
| `environment` | `string` | 是 | 使用的沙箱环境名称。 |
| `changed` | `string[]` | 否 | 写回项目工作区的变更文件路径。 |
| `deleted` | `string[]` | 否 | 从项目工作区删除的文件路径。 |
| `conflicts` | `string[]` | 否 | 因文件存储存在更新版本而保留存储版本的冲突路径。 |
| `skipped` | `WorkspaceSkip[]` | 否 | 被写回策略跳过的路径列表（`WorkspaceSkip[]`）。 |

```ts
// af-prelude-version: 2
function assertCleanRun(res: ExecResult): string {
  if (!res.ok || res.exit_code !== 0) throw new Error(res.stderr || "command failed");
  return res.stdout;
}
```

### `SandboxJob`

由 [`shell.start`](ops-reference.md#shellstart)、[`shell.status`](ops-reference.md#shellstatus) 与 [`shell.cancel`](ops-reference.md#shellcancel) 返回的后台沙箱任务状态快照。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功启动或查询作业时为 `true`。 |
| `id` | `string` | 是 | 后台作业 ID。 |
| `state` | `"running" \| "finished" \| "failed" \| "cancelled" \| string` | 是 | 作业状态：`"running"`、`"finished"`、`"failed"` 或 `"cancelled"`。 |
| `project` | `string` | 是 | 挂载到 `/workspace` 的项目名称。 |
| `command` | `string` | 是 | 命令字符串（后台摘要中截断为 512 字符）。 |
| `started_at` | `number` | 是 | 开始时间戳（Unix 毫秒）。 |
| `ended_at` | `number` | 否 | 结束时间戳（Unix 毫秒，终态时存在）。 |
| `stdout` | `string` | 是 | 标准输出尾部内容（`shell.result` 与状态查询中保留末尾 16 KiB）。 |
| `stderr` | `string` | 是 | 标准错误尾部内容（`shell.result` 与状态查询中保留末尾 16 KiB）。 |
| `exit_code` | `number` | 是 | 进程退出码。 |
| `timed_out` | `boolean` | 是 | 若超时则为 `true`。 |
| `truncated` | `boolean` | 是 | 若输出被截断则为 `true`。 |
| `duration_ms` | `number` | 是 | 耗时（毫秒）。 |
| `error` | `string` | 否 | 作业无法运行或异常退出时的错误信息。 |
| `changed` | `string[]` | 否 | 写回的变更路径（远程取消时不写回）。 |
| `deleted` | `string[]` | 否 | 从项目树删除的路径。 |
| `conflicts` | `string[]` | 否 | CAS 版本冲突路径。 |
| `skipped` | `WorkspaceSkip[]` | 否 | 跳过的写回路径（`WorkspaceSkip[]`）。 |

```ts
// af-prelude-version: 2
function isTerminalJob(job: SandboxJob): boolean {
  return job.state === "finished" || job.state === "failed" || job.state === "cancelled";
}
```

### `SSHSpawnOpts`

[`ssh.spawn`](ops-reference.md#sshspawn) 的选项，会继承 `agents.<name>.ssh` 默认配置并支持项目检出（`project`、`ref`、`volumes`、`scratch_mount`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `host` | `string` | 否 | 目标 `host:port`（覆盖绑定档案需要 `allow_host_override: true`）。 |
| `user` | `string` | 否 | SSH 登录用户名。 |
| `password` | `string` | 否 | SSH 密码（推荐由宿主档案配置）。 |
| `key_file` | `string` | 否 | 仅宿主可用字段：Go 会直接拒绝脚本传入的非空 `key_file`。 |
| `workdir` | `string` | 否 | 远程初始工作目录。 |
| `env` | `Record<string, string>` | 否 | 应用于 `ssh.exec` 的环境变量。 |
| `project` | `string` | 否 | 可选同步到远程 `volumes` 的文件项目名称。 |
| `ref` | `string` | 否 | 用于 `volumes` 检出的引用或提交 ID（默认使用工作区）。 |
| `volumes` | `string[]` | 否 | 挂载复制规则，如 `["src:/remote/dir"]`。 |
| `scratch_mount` | `string` | 否 | 将会话暂存文件复制到的远程目录。 |
| `shell_opts` | `Record<string, unknown>` | 否 | 保留选项对象（当前内置 SSH 驱动未使用）。 |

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

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| `1` | literal | 句柄已打开且正在运行。 |
| `3` | literal | 句柄已关闭或销毁。 |
| `0`, `2` | reserved | 保留内部状态值。 |

```ts
// af-prelude-version: 2
function isSSHRunning(state: SSHHandleState): boolean {
  return state === 1;
}
```

### `SSHHandle`

由 [`ssh.spawn`](ops-reference.md#sshspawn) 返回的已打开 SSH 会话句柄，供 [`ssh.exec`](ops-reference.md#sshexec)、[`ssh.read`](ops-reference.md#sshread)、[`ssh.write`](ops-reference.md#sshwrite) 与 [`ssh.close`](ops-reference.md#sshclose) 使用。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 已打开的 SSH 句柄 ID。 |
| `provider` | `string` | 是 | SSH 驱动名称。 |
| `state` | `SSHHandleState` | 是 | 生命周期状态（`SSHHandleState`：`1` = 运行中，`3` = 已销毁）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `timeout` | `number` | 否 | 命令超时时间，单位为**秒**。 |

```ts
// af-prelude-version: 2
const execOpts: SSHExecOpts = { timeout: 30 };
```

### `SSHExecResult`

[`ssh.exec`](ops-reference.md#sshexec) 的输出结构（`stdout`、`stderr`、`exit_code`、`duration_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stdout` | `string` | 是 | 命令标准输出（硬上限 4 MiB）。 |
| `stderr` | `string` | 是 | 命令标准错误（硬上限 4 MiB）。 |
| `exit_code` | `number` | 是 | 远程退出码（注意：`SSHExecResult` 不含 `ok` 字段）。 |
| `duration_ms` | `number` | 是 | 耗时（毫秒）。 |

```ts
// af-prelude-version: 2
function checkExit(res: SSHExecResult): void {
  if (res.exit_code !== 0) throw new Error(res.stderr);
}
```

### `SSHReadResult`

[`ssh.read`](ops-reference.md#sshread) 的读取结果，包含 `ok`、`path` 与 UTF-8 `content`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 读取成功时为 `true`。 |
| `path` | `string` | 是 | 读取的远程文件路径。 |
| `content` | `string` | 是 | UTF-8 文件内容。 |

```ts
// af-prelude-version: 2
function parseRemoteJSON(res: SSHReadResult): unknown {
  return json.decode(res.content);
}
```

### `FileEntry`

项目或暂存文件的元数据描述符（`path`、`size`、`mime`、`handle`、`ts`、`revision`、`exec`、`scope`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string` | 是 | 规范化的项目相对路径（最长 512 字节）。 |
| `size` | `number` | 是 | Blob 字节大小（通过 `handle` 写入时可能为 `0`）。 |
| `mime` | `string` | 否 | 记录的 MIME 类型。 |
| `handle` | `string` | 是 | 内容寻址的 blob 句柄（`"media:<sha256>"`）。 |
| `ts` | `number` | 是 | Unix 时间戳（秒）。 |
| `revision` | `number` | 是 | 按路径单调递增的版本号（从 `1` 开始）。 |
| `exec` | `boolean` | 否 | 可执行权限位（在沙箱往返期间保留）。 |
| `scope` | `string` | 否 | 归因时暂存条目所属的作用域。 |

```ts
// af-prelude-version: 2
function formatEntry(e: FileEntry): string {
  return e.path + " (rev " + e.revision + ", " + e.size + " bytes)";
}
```

### `FileCommit`

由 [`files.commit`](ops-reference.md#filescommit) 返回以及包含在 [`FileManifest`](types-reference.md#filemanifest) 中的不可变快照提交元数据。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 提交快照 ID。 |
| `parent` | `string` | 否 | 存在时的父提交 ID。 |
| `ts` | `number` | 是 | Unix 时间戳（秒）。 |
| `message` | `string` | 是 | 提交说明。 |
| `tree` | `Record<string, string>` | 是 | 完整树快照映射 `path -> blob handle`。 |
| `sizes` | `Record<string, number>` | 否 | 可选映射 `handle -> 字节大小`。 |
| `exec` | `Record<string, boolean>` | 否 | 可选可执行路径映射（`path -> true`）。 |

```ts
// af-prelude-version: 2
function commitSummary(c: FileCommit): string {
  return c.id + ": " + c.message;
}
```

### `FileManifest`

[`files.checkout`](ops-reference.md#filescheckout) 返回的快照清单，将 `commit` 元数据与所有 `files` 条目组合在一起。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `commit` | `FileCommit` | 是 | 解析得到的 `FileCommit` 快照。 |
| `files` | `FileEntry[]` | 是 | 带大小信息的 `FileEntry[]` 文件列表。 |

```ts
// af-prelude-version: 2
function manifestPaths(m: FileManifest): string[] {
  return m.files.map((f) => f.path);
}
```

### `FilePutContent`

[`files.put`](ops-reference.md#filesput) 与 [`files.scratch.put`](ops-reference.md#filesscratchput) 接受的内容输入：原始 UTF-8 `string`、`{ data, mime? }` base64 或 `{ handle, mime? }` blob 引用。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| UTF-8 text | `string` | 纯 UTF-8 字符串（不可为空；空字符串 `""` 会被拒绝）。 |
| Base64 payload | `{ data: string, mime?: string }` | Base64 编码字节（MIME 默认为 `"application/octet-stream"`）。 |
| Existing handle | `{ handle: string, mime?: string }` | 直接引用已授权的 blob 句柄写入目录树，无需传输字节。 |

```ts
// af-prelude-version: 2
const content: FilePutContent = { data: "SGVsbG8=", mime: "text/plain" };
files.scratch.put("hello.txt", content);
```

### `FilePutOpts`

[`files.put`](ops-reference.md#filesput) 与 [`files.scratch.put`](ops-reference.md#filesscratchput) 的可选设置，用于在写入纯文本时指定 `mime` 类型。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mime` | `string` | 否 | MIME 类型覆盖（base64 默认为 `"application/octet-stream"`）。 |

```ts
// af-prelude-version: 2
const opts: FilePutOpts = { mime: "text/markdown" };
```

### `FileEntryResult`

[`files.put`](ops-reference.md#filesput)、[`files.meta`](ops-reference.md#filesmeta)、[`files.scratch.put`](ops-reference.md#filesscratchput) 与 [`files.scratch.meta`](ops-reference.md#filesscratchmeta) 的返回值。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `entry` | `FileEntry` | 是 | 更新或读取的 `FileEntry`。 |

```ts
// af-prelude-version: 2
function entryHandle(res: FileEntryResult): string {
  return res.entry.handle;
}
```

### `FileListResult`

[`files.list`](ops-reference.md#fileslist) 与 [`files.scratch.list`](ops-reference.md#filesscratchlist) 返回的文件列表结果，包含 `entries`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `entries` | `FileEntry[]` | 是 | 匹配的 `FileEntry[]` 列表。 |

```ts
// af-prelude-version: 2
function countFiles(res: FileListResult): number {
  return res.entries.length;
}
```

### `FileCommitOpts`

[`files.commit`](ops-reference.md#filescommit) 的选项，指定分支/标签 `ref` 与提交说明 `message`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ref` | `string` | 否 | 要推进的引用名称（默认为 `"main"`）。 |
| `message` | `string` | 否 | 提交说明。 |

```ts
// af-prelude-version: 2
const commitOpts: FileCommitOpts = { ref: "main", message: "update docs" };
```

### `FileCommitResult`

[`files.commit`](ops-reference.md#filescommit) 的返回结果，包含 `ok` 与 `commit`（[FileCommit](types-reference.md#filecommit)）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `commit` | `FileCommit` | 是 | 创建的 `FileCommit` 快照。 |

```ts
// af-prelude-version: 2
function readCommitId(res: FileCommitResult): string {
  return res.commit.id;
}
```

### `FileCheckoutResult`

[`files.checkout`](ops-reference.md#filescheckout) 的返回结果，包含 `ok` 与 `manifest`（[FileManifest](types-reference.md#filemanifest)）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `manifest` | `FileManifest` | 是 | 只读解析得到的 `FileManifest`（授予 blob 句柄，不修改工作区）。 |

```ts
// af-prelude-version: 2
function checkedOutFiles(res: FileCheckoutResult): FileEntry[] {
  return res.manifest.files;
}
```

### `FileReadOpts`

[`files.read`](ops-reference.md#filesread) 与 [`files.scratch.read`](ops-reference.md#filesscratchread) 的行号/字节边界选项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `start_line` | `number` | 否 | 从 1 开始的起始行号（默认 `1`）。 |
| `end_line` | `number` | 否 | 从 1 开始的包含式结束行号。 |
| `limit` | `number` | 否 | 省略 `end_line` 时最多返回的行数。 |
| `max_bytes` | `number` | 否 | 最大返回 UTF-8 字节数（默认 256 KiB、上限 1 MiB；底层文件加载上限 4 MiB）。 |

```ts
// af-prelude-version: 2
const readOpts: FileReadOpts = { start_line: 10, end_line: 60, max_bytes: 32768 };
```

### `FileReadResult`

[`files.read`](ops-reference.md#filesread) 与 [`files.scratch.read`](ops-reference.md#filesscratchread) 的返回结果，包含 `entry`、`content`、行范围与 `truncated`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `entry` | `FileEntry` | 是 | `FileEntry` 元数据。 |
| `content` | `string` | 是 | 解码后的 UTF-8 文本切片。 |
| `total_lines` | `number` | 是 | 文件总行数。 |
| `start_line` | `number` | 是 | 返回的起始行号（从 1 开始）。 |
| `end_line` | `number` | 是 | 返回的结束行号（从 1 开始）。 |
| `truncated` | `boolean` | 是 | 若因 `max_bytes` 或行范围截断则为 `true`。 |

```ts
// af-prelude-version: 2
function hasMoreLines(res: FileReadResult): boolean {
  return res.truncated || res.end_line < res.total_lines;
}
```

### `FileGrepOpts`

[`files.grep`](ops-reference.md#filesgrep) 与 [`files.scratch.grep`](ops-reference.md#filesscratchgrep) 的检索选项（`prefix`、`regex`、`ignore_case`、`max_matches`、`context_lines`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `prefix` | `string` | 否 | 路径前缀过滤条件。 |
| `regex` | `boolean` | 否 | 为 `true` 时将 `pattern` 作为 RE2 正则解析。 |
| `ignore_case` | `boolean` | 否 | 是否忽略大小写。 |
| `max_matches` | `number` | 否 | 匹配数量上限（默认 `100`，上限 `500`）。 |
| `context_lines` | `number` | 否 | 每条匹配前后的上下文行数（`0` 到 `5`）。 |

```ts
// af-prelude-version: 2
const grepOpts: FileGrepOpts = { prefix: "src/", regex: true, ignore_case: true, context_lines: 2 };
```

### `FileGrepMatch`

[`FileGrepResult`](types-reference.md#filegrepresult) 中的单条匹配结果（`path`、`line`、`column`、`text`，以及可选的 `before`/`after` 上下文行）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `path` | `string` | 是 | 匹配的文件路径。 |
| `line` | `number` | 是 | 从 1 开始的行号。 |
| `column` | `number` | 是 | 从 1 开始的 UTF-8 字符列号。 |
| `text` | `string` | 是 | 匹配行文本（上限 2,048 字节）。 |
| `before` | `string[]` | 否 | 前置上下文行。 |
| `after` | `string[]` | 否 | 后置上下文行。 |

```ts
// af-prelude-version: 2
function formatMatch(m: FileGrepMatch): string {
  return m.path + ":" + m.line + ":" + m.column + " " + m.text;
}
```

### `FileGrepResult`

[`files.grep`](ops-reference.md#filesgrep) 与 [`files.scratch.grep`](ops-reference.md#filesscratchgrep) 的返回结果。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `matches` | `FileGrepMatch[]` | 是 | `FileGrepMatch` 命中列表。 |
| `files_scanned` | `number` | 是 | 扫描的文件数。 |
| `files_matched` | `number` | 是 | 包含匹配的文件数。 |
| `truncated` | `boolean` | 是 | 若触及 `max_matches`、16 MiB 总量或 1,000 文件上限则为 `true`。 |
| `skipped_binary` | `number` | 是 | 跳过的二进制文件数。 |
| `skipped_large` | `number` | 是 | 跳过的超过 1 MiB 文件数。 |

```ts
// af-prelude-version: 2
function matchedPaths(res: FileGrepResult): string[] {
  return res.matches.map((m) => m.path);
}
```

### `FilePatchEdit`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 使用的单条查找替换编辑（`old_text`、`new_text`、可选 `replace_all`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `old_text` | `string` | 是 | 待精确匹配的旧文本。 |
| `new_text` | `string` | 是 | 替换后的新文本。 |
| `replace_all` | `boolean` | 否 | 为 `true` 时替换所有匹配（默认要求唯一匹配）。 |

```ts
// af-prelude-version: 2
const edit: FilePatchEdit = { old_text: "foo", new_text: "bar", replace_all: true };
```

### `FilePatchOpts`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 的可选 CAS 并发保护参数（`expected_revision`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `expected_revision` | `number` | 否 | CAS 并发保护：若当前 `entry.revision` 不匹配则失败。 |

```ts
// af-prelude-version: 2
const patchOpts: FilePatchOpts = { expected_revision: 3 };
```

### `FilePatchInput`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 接受的灵活补丁参数：单条编辑、编辑数组或 `{ edits, expected_revision }`。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Single edit | `FilePatchEdit & FilePatchOpts` | 内联单次编辑 `{ old_text, new_text, replace_all?, expected_revision? }`。 |
| Edit list | `FilePatchEdit[]` | 按顺序执行的 `FilePatchEdit` 数组。 |
| Batched w/ CAS | `{ edits: FilePatchEdit[], expected_revision?: number }` | 带 `expected_revision` CAS 校验的批量编辑对象。 |

```ts
// af-prelude-version: 2
const patch: FilePatchInput = {
  edits: [{ old_text: "v1", new_text: "v2" }],
  expected_revision: 1,
};
```

### `FilePatchResult`

[`files.patch`](ops-reference.md#filespatch) 与 [`files.scratch.patch`](ops-reference.md#filesscratchpatch) 的返回结果，报告 `entry`、`replacements` 与 `previous_revision`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `entry` | `FileEntry` | 是 | 更新后版本号递增的 `FileEntry`。 |
| `replacements` | `number` | 是 | 实际应用的替换次数。 |
| `previous_revision` | `number` | 是 | 本次补丁前的版本号。 |

```ts
// af-prelude-version: 2
function logPatch(res: FilePatchResult): void {
  log.info("applied " + res.replacements + " edits, new rev=" + res.entry.revision);
}
```

## 记忆、存储、智能体、调度、用户、运行时与邮件

### `StorePutOpts`

[`store.put`](ops-reference.md#storeput) 的选项：`ttl`（整秒，`0` 表示永不过期）与可选的 `vector` 嵌入。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ttl` | `number` | 否 | 生存时间，单位为整**秒**（`0` 表示默认或永不过期）。 |
| `vector` | `number[]` | 否 | 可选嵌入向量（在不支持 `vector` 特性的后端上会报错）。 |

```ts
// af-prelude-version: 2
const putOpts: StorePutOpts = { ttl: 86400, vector: [0.1, 0.2, 0.3] };
```

### `StoreGetResult`

[`store.get`](ops-reference.md#storeget) 返回的可辨识联合类型：`{ found: true; value: T } | { found: false; value: null }`。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Hit | `{ found: true, value: T }` | 键存在，`value` 为解码后的记录值。 |
| Miss | `{ found: false, value: null }` | 键不存在或已过期。 |

```ts
// af-prelude-version: 2
function unwrapOr<T>(res: StoreGetResult<T>, fallback: T): T {
  return res.found ? res.value : fallback;
}
```

### `StoreQuery`

传给 [`store.query`](ops-reference.md#storequery) 的查询描述符（`kind`：`"all" | "prefix" | "text" | "vector" | "time_range"`，以及 `prefix`、`text`、`vector`、`k`、`from`/`to`、`scopes`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` | `"all" \| "prefix" \| "text" \| "vector" \| "time_range" \| string` | 否 | 查询模式：`"all"`、`"prefix"`、`"text"`、`"vector"` 或 `"time_range"`。 |
| `prefix` | `string` | 否 | 用于 `"prefix"` 查询的键前缀。 |
| `text` | `string` | 否 | 用于 `"text"` 查询的文本。 |
| `vector` | `number[]` | 否 | 用于 `"vector"` 查询的向量。 |
| `k` | `number` | 否 | 最大返回数（`> 0` 时对 `all`、`prefix`、`time_range`、`text` 与 `vector` 生效）。 |
| `from` | `string` | 否 | `"time_range"` 查询的 RFC 3339 起始时间。 |
| `to` | `string` | 否 | `"time_range"` 查询的 RFC 3339 结束时间。 |
| `scopes` | `string[]` | 否 | 维护态上下文查询的作用域过滤列表。 |

```ts
// af-prelude-version: 2
const q: StoreQuery = { kind: "prefix", prefix: "task:", k: 25 };
```

### `StoreRecord`

由 [`store.query`](ops-reference.md#storequery) 与 [`memory.recall`](ops-reference.md#memoryrecall) 返回的键值记录。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string` | 是 | 存储记录键。 |
| `value` | `unknown` | 是 | 存储的 JSON 值。 |
| `meta` | `Record<string, unknown>` | 否 | 可选元数据（Go 后端不填充；`plugin:semantic` 会附加 `{ rerank_score?: number }`）。 |

```ts
// af-prelude-version: 2
function recordKeys(records: StoreRecord[]): string[] {
  return records.map((r) => r.key);
}
```

### `StoreQueryResult`

[`store.query`](ops-reference.md#storequery) 的返回结果，包含 `records: StoreRecord[] | null`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `records` | `StoreRecord[] \| null` | 是 | 匹配的 `StoreRecord[]` 数组，为空时可能为 `null`。 |

```ts
// af-prelude-version: 2
function firstRecord(res: StoreQueryResult): StoreRecord | null {
  return res.records && res.records.length > 0 ? res.records[0] : null;
}
```

### `MemoryRouteTarget`

[`memory_routing_table`](ops-reference.md#memoryroutingtable) 返回的具体写入目标（`store`、`key`、`value`、可选 `ttl`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `string` | 是 | 目标已配置存储名称。 |
| `key` | `string` | 是 | 目标记录键。 |
| `value` | `unknown` | 是 | 写入目标存储的值。 |
| `ttl` | `number` | 否 | 可选 TTL（秒）。 |

```ts
// af-prelude-version: 2
const target: MemoryRouteTarget = { store: "facts", key: "lang", value: { text: "en" }, ttl: 0 };
```

### `TurnRecord`

由 [`memory.turns.save`](ops-reference.md#memoryturnssave) 与 [`memory.write`](ops-reference.md#memorywrite) 写入 `dialogue` 的标准轮次记录。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"turn"` | 是 | 固定为 `"turn"`。 |
| `id` | `string` | 是 | 唯一轮次 ID（写入未传时自动生成）。 |
| `ts` | `number` | 是 | Unix 毫秒时间戳。 |
| `messages` | `ChatMessage[]` | 是 | 本轮的标准对话消息列表（用户消息、工具调用往返与最终回复）。 |
| `text` | `string` | 是 | 用于全文检索、向量嵌入与重排的纯文本摘要。 |
| `thread` | `string` | 否 | 可选分区键（如群聊 ID 或话题），用于共享作用域存储。 |
| `channel` | `string` | 否 | 可选入站渠道标识。 |
| `from` | `string` | 否 | 可选发送者标识。 |
| `meta` | `Record<string, unknown>` | 否 | 可选调用方元数据。 |

```ts
// af-prelude-version: 2
function turnSummary(t: TurnRecord): string {
  return t.id + ": " + t.text;
}
```

### `TurnWriteInput`

传给 [`memory.write`](ops-reference.md#memorywrite) 或（省略 `type` 后）传给 [`memory.turns.save`](ops-reference.md#memoryturnssave) 的轮次输入。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"turn"` | 是 | 类型判别字段 `"turn"`。 |
| `id` | `string` | 否 | 可选轮次 ID（省略时自动生成）。 |
| `ts` | `number` | 否 | 可选 Unix 毫秒时间戳（默认 `Date.now()`）。 |
| `messages` | `ChatMessage[]` | 是 | 必填的标准对话消息数组。 |
| `text` | `string` | 否 | 可选检索/嵌入摘要；省略时从 `messages` 自动生成。 |
| `thread` | `string` | 否 | 可选分区键（如群聊 ID 或话题）。 |
| `channel` | `string` | 否 | 可选入站渠道标识。 |
| `from` | `string` | 否 | 可选发送者标识。 |
| `meta` | `Record<string, unknown>` | 否 | 可选调用方元数据。 |
| `ttl` | `number` | 否 | 仅写入时使用的 TTL 覆盖（秒，不存入 `TurnRecord`）。 |
| `attachments` | `MediaPart[]` | 否 | 自动嵌入时随 `text` 一并嵌入的临时多模态附件。 |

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

传给 [`memory.write`](ops-reference.md#memorywrite) 的事实输入（`type: "fact"`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"fact"` | 是 | 类型判别字段 `"fact"`。 |
| `key` | `string` | 否 | `facts` 存储中的显式键名。 |
| `id` | `string` | 否 | 省略 `key` 时的回退键名。 |
| `text` | `string` | 否 | 文本内容（也用于自动向量嵌入）。 |
| `ts` | `string \| number` | 否 | 时间戳字符串或 Unix 数字。 |
| `ttl` | `number` | 否 | 可选 TTL（秒）。 |
| `attachments` | `MediaPart[]` | 否 | 参与多模态自动嵌入的 `MediaPart[]`。 |

```ts
// af-prelude-version: 2
const factIn: FactWriteInput = { type: "fact", key: "pref:lang", text: "Prefers TypeScript." };
```

### `TargetWriteInput`

传给 [`memory.write`](ops-reference.md#memorywrite) 的显式多目标写入记录（`targets: MemoryRouteTarget[]`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `string` | 否 | 可选自定义记录类型。 |
| `targets` | `MemoryRouteTarget[]` | 是 | 显式 `MemoryRouteTarget[]` 写入目标。 |
| `attachments` | `MediaPart[]` | 否 | 参与多模态自动嵌入的 `MediaPart[]`。 |

```ts
// af-prelude-version: 2
const customIn: TargetWriteInput = {
  targets: [{ store: "notes", key: "k1", value: { text: "note" }, ttl: 3600 }],
};
```

### `MemoryRecord`

传给 [`memory.write`](ops-reference.md#memorywrite) 与 [`memory_routing_table`](ops-reference.md#memoryroutingtable) 的可辨识联合类型：`TurnWriteInput | FactWriteInput | TargetWriteInput`。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Turn | `TurnWriteInput` | 标准轮次（`type: "turn"`，`messages: ChatMessage[]`），路由至 `dialogue`。 |
| Fact | `FactWriteInput` | 事实（`type: "fact"`），路由至 `facts`。 |
| Targets | `TargetWriteInput` | 显式 `targets: MemoryRouteTarget[]` 目标。 |

```ts
// af-prelude-version: 2
const rec: MemoryRecord = { type: "fact", key: "role", text: "User is a Go developer." };
memory.write(rec);
```

### `TurnWriteOpts`

传给 [`memory.turns.save`](ops-reference.md#memoryturnssave) 或 [`memory.write`](ops-reference.md#memorywrite)（用于 `"turn"` 记录）的清洗选项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `keep_thinking` | `boolean` | 否 | 是否在存储消息中保留 `thinking_blocks`（默认 `false`）。 |
| `tools` | `"truncate" \| "full" \| "omit"` | 否 | 写入时工具调用处理方式：`"truncate"`（默认）、`"full"` 或 `"omit"`。 |
| `max_tool_chars` | `number` | 否 | `tools === "truncate"` 时单条工具输出最大字符数（默认 `4000`）。 |
| `strip_inline_media` | `boolean` | 否 | 存储前是否剥离内联 base64 `parts[].data`（默认 `true`）。 |

```ts
// af-prelude-version: 2
const writeOpts: TurnWriteOpts = { tools: "truncate", max_tool_chars: 2000 };
```

### `TurnRecentOpts`

传给 [`memory.turns.recent`](ops-reference.md#memoryturnsrecent) 的选项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `string` | 否 | 逻辑存储名称（默认 `"dialogue"`）。 |
| `thread` | `string` | 否 | 可选分区键，匹配 `TurnRecord.thread`。 |
| `limit` | `number` | 否 | 最多加载的近期轮次数（默认 `20`）。 |

```ts
// af-prelude-version: 2
const recentOpts: TurnRecentOpts = { thread: "tg:123", limit: 20 };
```

### `TurnMessagesOpts`

传给 [`memory.turns.messages`](ops-reference.md#memoryturnsmessages) 的选项（继承自 [`TurnRecentOpts`](types-reference.md#turnrecentopts)）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `string` | 否 | 逻辑存储名称（默认 `"dialogue"`）。 |
| `thread` | `string` | 否 | 可选分区键，匹配 `TurnRecord.thread`。 |
| `limit` | `number` | 否 | 最多加载的近期轮次数（默认 `20`）。 |
| `include_tools` | `boolean` | 否 | 是否保留 `assistant.tool_calls` 与 `role: "tool"` 消息（默认 `true`）。 |
| `include_media` | `boolean` | 否 | 是否保留历史轮次上的非文本 `parts` 描述符（默认 `false`）。 |

```ts
// af-prelude-version: 2
const msgOpts: TurnMessagesOpts = { limit: 15, include_tools: true, include_media: false };
```

### `TurnSearchOpts`

传给 [`memory.turns.search`](ops-reference.md#memoryturnssearch) 的选项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `string` | 否 | 逻辑存储名称（默认 `"dialogue"`）。 |
| `thread` | `string` | 否 | 可选分区键，匹配 `TurnRecord.thread`。 |
| `k` | `number` | 否 | 最多返回条数（默认 `6`）。 |
| `model` | `string` | 否 | `plugin:semantic` 的可选嵌入模型覆写。 |
| `rerank_model` | `string` | 否 | `plugin:semantic` 的可选重排模型覆写。 |

```ts
// af-prelude-version: 2
const searchOpts: TurnSearchOpts = { thread: "tg:123", k: 6 };
```

### `TurnFlattenOpts`

传给 [`memory.turns.to_messages`](ops-reference.md#memoryturnstomessages) 的选项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `include_tools` | `boolean` | 否 | 是否保留 `assistant.tool_calls` 与 `role: "tool"` 消息（默认 `true`）。 |
| `include_media` | `boolean` | 否 | 是否保留历史轮次上的非文本 `parts` 描述符（默认 `false`）。 |
| `sort` | `"preserve" \| "chronological"` | 否 | 展平前的排序方式：`"preserve"`（默认）或 `"chronological"`。 |

```ts
// af-prelude-version: 2
const flatOpts: TurnFlattenOpts = { include_tools: false, sort: "chronological" };
```

### `TurnHit`

[`memory.turns.search`](ops-reference.md#memoryturnssearch) 返回的检索命中项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string` | 是 | 存储记录键。 |
| `turn` | `TurnRecord` | 是 | 命中的标准 `TurnRecord`。 |
| `score` | `number` | 否 | 可选的相关性/重排分数。 |
| `meta` | `Record<string, unknown>` | 否 | 可选的底层存储元数据。 |

```ts
// af-prelude-version: 2
function hitTexts(hits: TurnHit[]): string[] {
  return hits.map((h) => h.turn.text);
}
```

### `MemoryRecallQuery`

传给 [`memory.recall`](ops-reference.md#memoryrecall)、[`memory_recall_handler`](ops-reference.md#memoryrecallhandler) 与 [`memory_semantic_recall_handler`](ops-reference.md#memorysemanticrecallhandler) 的查询对象。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `store` | `string` | 否 | 覆盖目标存储名称。 |
| `kind` | `"all" \| "prefix" \| "text" \| "time_range" \| "time" \| string` | 否 | 召回模式（`"all"`、`"prefix"`、`"text"`、`"time_range"`、`"time"`）。 |
| `prefix` | `string` | 否 | 键前缀过滤。 |
| `text` | `string` | 否 | 查询文本。 |
| `q` | `string` | 否 | 语义召回中 `text` 的别名。 |
| `k` | `number` | 否 | 最大返回条数（`text`/`vector` 默认 `10`）。 |
| `limit` | `number` | 否 | `k` 的别名。 |
| `from` | `string` | 否 | RFC 3339 起始时间。 |
| `to` | `string` | 否 | RFC 3339 结束时间。 |

```ts
// af-prelude-version: 2
const mq: MemoryRecallQuery = { store: "facts", kind: "text", text: "developer", k: 5 };
```

### `MemoryRecallOpts`

作为 [`memory.recall`](ops-reference.md#memoryrecall) 第二个参数传入的可选模型覆写（`model`、`rerank_model`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `model` | `string` | 否 | 覆盖嵌入模型别名。 |
| `rerank_model` | `string` | 否 | 覆盖重排模型别名。 |

```ts
// af-prelude-version: 2
const recallOpts: MemoryRecallOpts = { model: "embed", rerank_model: "rerank" };
```

### `AgentMemoryStoreInfo`

[`AgentMemoryInfo`](types-reference.md#agentmemoryinfo) 中单个已配置记忆存储的运行时元数据（`backend`、`table`、`features`、`locality`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `backend` | `string` | 是 | 配置的存储驱动（如 `"sqlite"`、`"pgvector"`、`"qdrant"`）。 |
| `table` | `string` | 是 | 底层表名或集合名。 |
| `features` | `string[] \| null` | 是 | 支持的特性列表（如 `["text", "vector"]`）或 `null`。 |
| `locality` | `"deployment" \| "region" \| "instance" \| string` | 是 | 数据作用域：`"deployment"`、`"region"` 或 `"instance"`。 |

```ts
// af-prelude-version: 2
function isDeploymentScoped(s: AgentMemoryStoreInfo): boolean {
  return s.locality === "deployment";
}
```

### `AgentMemoryInfo`

附着在 [`AgentInfo`](types-reference.md#agentinfo) 上的记忆方案摘要。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `stores` | `Record<string, AgentMemoryStoreInfo>` | 否 | 已配置存储名称到 `AgentMemoryStoreInfo` 的映射。 |
| `write` | `string[] \| null` | 否 | 配置的记忆写入插件列表（或 `null`）。 |
| `recall` | `string` | 否 | 配置的召回插件名称。 |
| `embed_model` | `string` | 否 | 默认嵌入模型别名。 |
| `rerank_model` | `string` | 否 | 默认重排模型别名。 |
| `oversample` | `number` | 否 | 重排过采样倍数（默认 `4`）。 |

```ts
// af-prelude-version: 2
function storeNames(m: AgentMemoryInfo): string[] {
  return Object.keys(m.stores || {});
}
```

### `AgentShellInfo`

通过 `agent.info().shell` 暴露的已解析 Shell 档案与运行时超时上限。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `provider` | `string` | 否 | Shell 档案提供方（`"sandbox"`）。 |
| `environment` | `string` | 否 | 声明的沙箱环境名称。 |
| `project` | `string` | 否 | 默认工作区项目名称（未设时为 `"workspace"`）。 |
| `workdir` | `string` | 否 | 工作区内的默认工作目录。 |
| `network` | `string` | 否 | 网络模式（`"none"` 或 `"public"`）。 |
| `timeout` | `number` | 否 | 生效的默认命令超时秒数（档案 `timeout` 或部署默认值，受 `max_timeout` 上限约束）。 |
| `max_timeout` | `number` | 否 | 生效的同步命令最大超时秒数（部署配置 + 当前租户护栏）。 |
| `background_max_timeout` | `number` | 否 | 生效的后台作业最大超时秒数（部署配置 + 当前租户护栏）。 |
| `ignore` | `string[]` | 否 | 工作区回写时忽略的路径列表。 |
| `memory_bytes` | `number` | 否 | 生效的单作业内存上限（字节）。 |
| `cpu_limit` | `number` | 否 | 生效的单作业 CPU 核心数上限。 |
| `pids` | `number` | 否 | 生效的进程数上限。 |
| `tmp_bytes` | `number` | 否 | 生效的 `/tmp` 与主目录大小上限（字节）。 |
| `output_bytes` | `number` | 否 | 生效的标准输出/错误流上限（字节）。 |
| `allowed_environments` | `string[]` | 否 | 若已限制，当前租户允许使用的沙箱环境列表。 |
| `labels` | `string[]` | 否 | 远程工作节点所需标签。 |
| `packages` | `string[]` | 否 | 档案级 nixpkgs 软件包列表。 |
| `env` | `Record<string, string>` | 否 | 档案环境变量。 |

```ts
// af-prelude-version: 2
function shellMaxTimeout(info: AgentInfo): number {
  return info.shell?.max_timeout ?? 600;
}
```

### `AgentInfo`

由 [`agent.info`](ops-reference.md#agentinfo) 返回的有效身份与运行时能力描述。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 配置的智能体名称。 |
| `session_id` | `string` | 是 | 会话 Actor ID（`<agent>|<sessionKey>`）。 |
| `address` | `string` | 是 | 可路由地址（`"session:" + session_id`）。 |
| `model` | `string` | 是 | 本轮生效的默认 LLM 模型（已应用按用户与轮次覆盖）。 |
| `agent_model` | `string` | 否 | 当 `model` 被覆盖时出现，保存智能体基础模型。 |
| `instructions` | `string` | 是 | 生效的系统指令（支持热重载，含按用户追加的段落）。 |
| `instructions_append` | `string` | 否 | 当按用户档案追加指令时出现，保存追加文本。 |
| `history_budget` | `number` | 是 | 配置的历史记录 token 预算（默认 `6000`）。 |
| `memory` | `AgentMemoryInfo` | 是 | `AgentMemoryInfo` 摘要（未配置时为 `{}`）。 |
| `shell` | `AgentShellInfo \| null` | 是 | 已解析的 [`AgentShellInfo`](types-reference.md#agentshellinfo)（含 `timeout`、`max_timeout`、`background_max_timeout` 等）或 `null`。 |
| `ssh` | `Record<string, unknown> \| null` | 是 | 解析后的 SSH 档案对象（含 `host`、`user`、`password`、`key_file`、`workdir`、`env`、`allow_host_override`）或 `null`。 |
| `skills` | `string[] \| null` | 是 | 配置的技能白名单（`string[]`）或 `null`。 |
| `capabilities` | `string[] \| null` | 是 | 授予的能力名称列表（`string[]`）或 `null`。 |

```ts
// af-prelude-version: 2
function hasCap(info: AgentInfo, cap: string): boolean {
  return (info.capabilities || []).indexOf(cap) >= 0;
}
```

### `AgentConfig`

由 [`agent.config`](ops-reference.md#agentconfig) 返回的部署配置，其中凭据已脱敏为 `{ env }` / `{ cred }` 标记。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 配置的智能体名称。 |
| `model` | `string` | 是 | 智能体基础模型别名。 |
| `instructions_path` | `string` | 是 | 重定基后的指令文件路径（使用 `instructions_prompt` 时为空）。 |
| `instructions_prompt` | `string` | 否 | 当指令来自 `prompts` 注册表时对应的键名。 |
| `prompts` | `Record<string, string>` | 是 | 部署级已解析 `prompts` 注册表映射（`Record<string, string>`）。 |
| `extras` | `Record<string, unknown>` | 是 | 部署配置 `extras` 块，其中密钥已脱敏为 `{ env: "VAR" }` / `{ cred: "svc" }`。 |
| `goal` | `unknown` | 否 | 从 `extras.goal` 提升到顶层的自由格式目标配置（缺失时省略，密钥已脱敏）。 |

```ts
// af-prelude-version: 2
function getPrompt(cfg: AgentConfig, key: string): string {
  return cfg.prompts[key] || "";
}
```

### `AgentSummary`

由 [`agent.list`](ops-reference.md#agentlist) 返回的会话摘要条目（`session_id`、`agent`、可选 `parent_id`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `session_id` | `string` | 是 | 可见会话 ID。 |
| `agent` | `string` | 是 | 拥有该会话的智能体名称。 |
| `parent_id` | `string` | 否 | 若由其他会话派生则为父会话 ID。 |

```ts
// af-prelude-version: 2
function childSessions(list: AgentSummary[], parentId: string): AgentSummary[] {
  return list.filter((s) => s.parent_id === parentId);
}
```

### `AgentSpawnResult`

[`agent.spawn`](ops-reference.md#agentspawn) 的返回结果，包含新派生子会话的 `address`、`session_id` 与 `agent` 名称。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `address` | `string` | 是 | 可路由地址 `"session:" + session_id`。 |
| `session_id` | `string` | 是 | 派生的子会话 ID。 |
| `agent` | `string` | 是 | 派生的智能体名称。 |

```ts
// af-prelude-version: 2
function pingSpawned(res: AgentSpawnResult): void {
  agent.send(res.address, { text: "hello child" });
}
```

### `SchedulerTimerRef`

[`scheduler.every`](ops-reference.md#schedulerevery)、[`scheduler.after`](ops-reference.md#schedulerafter) 与 [`scheduler.cron`](ops-reference.md#schedulercron) 返回的定时器句柄 `{ id }`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 定时器 ID，用于匹配 `msg.payload.timer_id` 与 `scheduler.cancel(id)`。 |

```ts
// af-prelude-version: 2
function cancelLater(ref: SchedulerTimerRef): boolean {
  return scheduler.cancel(ref.id);
}
```

### `UserIdentity`

[`UserProfile`](types-reference.md#userprofile) 中的渠道身份条目（`channel`、`username?`、`name?`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `channel` | `string` | 是 | 关联的渠道名称（如 `"telegram"`、`"discord"`）。 |
| `username` | `string` | 否 | 已知时的渠道用户名。 |
| `name` | `string` | 否 | 已知时的渠道显示名称。 |

```ts
// af-prelude-version: 2
function identityLabel(id: UserIdentity): string {
  return id.channel + ":" + (id.username || id.name || "unknown");
}
```

### `UserProfile`

由 [`user.get`](ops-reference.md#userget)、[`user.list`](ops-reference.md#userlist) 以及（当 `registered: true` 时）[`user.current`](ops-reference.md#usercurrent) 返回的已注册用户资料。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 规范化用户 UUID。 |
| `display_name` | `string` | 否 | 用户显示名称。 |
| `identities` | `UserIdentity[]` | 是 | 已关联的 `UserIdentity[]` 列表。 |

```ts
// af-prelude-version: 2
function displayUser(p: UserProfile): string {
  return p.display_name || p.id;
}
```

### `UserCurrent`

[`user.current`](ops-reference.md#usercurrent) 的返回值：`{ registered: false }` 或 `{ registered: true } & UserProfile`。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Unregistered | `{ registered: false }` | 当前轮次无关联用户身份。 |
| Registered | `{ registered: true } & UserProfile` | 已关联的用户档案（`id`、`display_name?`、`identities`）。 |

```ts
// af-prelude-version: 2
function currentUserId(): string | null {
  const u: UserCurrent = user.current();
  return u.registered ? u.id : null;
}
```

### `UserInfo`

已弃用的 [`UserCurrent`](types-reference.md#usercurrent) 别名（类型完全一致），请优先使用 `UserCurrent`。

| 别名 | 目标类型 | 说明 |
| --- | --- | --- |
| `UserInfo` | `UserCurrent` | 已弃用的别名，与 `UserCurrent` 完全相同。 |

```ts
// af-prelude-version: 2
function isRegistered(u: UserInfo): boolean {
  return u.registered;
}
```

### `UserUsageDetails`

当 [`UserUsage`](types-reference.md#userusage) 中 `registered: true` 时的 token 用量与配额明细，由 [`user.usage`](ops-reference.md#userusage) 返回。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `registered` | `true` | 是 | 在 `UserUsageDetails` 中恒为 `true`（未注册调用方返回 `{ registered: false }`）。 |
| `input` | `number` | 是 | 累计消耗的输入 token 数。 |
| `output` | `number` | 是 | 累计消耗的输出 token 数。 |
| `cached` | `number` | 是 | 命中缓存的 token 数。 |
| `reasoning` | `number` | 是 | 推理思考消耗的 token 数。 |
| `calls` | `number` | 是 | LLM 调用总次数。 |
| `failed` | `number` | 是 | 失败的 LLM 调用次数。 |
| `billable` | `number` | 是 | 计费 token 总量。 |
| `used` | `number` | 否 | 当前配额窗口内已使用的 token 数。 |
| `in_flight` | `number` | 否 | 当前在途预占的 token 数。 |
| `limit` | `number` | 否 | 配置的配额上限。 |
| `unlimited` | `boolean` | 否 | 无配额上限时为 `true`。 |
| `remaining` | `number` | 否 | 当前窗口剩余可用 token 数。 |

```ts
// af-prelude-version: 2
function hasQuotaRemaining(d: UserUsageDetails): boolean {
  return Boolean(d.unlimited) || (d.remaining || 0) > 0;
}
```

### `UserUsage`

[`user.usage`](ops-reference.md#userusage) 的返回值：`{ registered: false }` 或 [`UserUsageDetails`](types-reference.md#userusagedetails)。

| 变体 | 结构 | 说明 |
| --- | --- | --- |
| Unregistered | `{ registered: false }` | 当前轮次无关联用户身份。 |
| Registered | `UserUsageDetails` | 完整的 token 用量与配额状态。 |

```ts
// af-prelude-version: 2
function usageSummary(u: UserUsage): string {
  return u.registered ? "calls=" + u.calls + ", billable=" + u.billable : "unregistered";
}
```

### `UserHasCredentialResult`

[`user.has_credential`](ops-reference.md#userhascredential) 的返回结果，指示该用户是否已存储 `service` 凭据（`present`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `service` | `string` | 是 | 查询的凭据服务名称。 |
| `present` | `boolean` | 是 | 若用户已为 `service` 存储凭据则为 `true`。 |

```ts
// af-prelude-version: 2
function ensureUserCred(res: UserHasCredentialResult): void {
  if (!res.present) throw new Error("Missing user credential for " + res.service);
}
```

### `TriggerSpec`

[`RuntimeTriggersResult`](types-reference.md#runtimetriggersresult) 中的单条触发器定义（`event`、`cron`、`every`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | `string` | 是 | 触发器名称。 |
| `kind` | `"event" \| "cron" \| "every" \| "unknown"` | 是 | 触发器类型：`"event"`、`"cron"`、`"every"` 或 `"unknown"`。 |
| `run_on_boot` | `boolean` | 是 | 是否在启动时也触发一次。 |
| `target` | `{ profile: string }` | 是 | 目标对象 `{ profile: string }`，指定目标智能体。 |
| `payload` | `Record<string, unknown> \| null` | 是 | 配置的触发器载荷对象，或 `null`。 |
| `event` | `{ channel: string; match: string }` | 否 | 当 `kind === "event"` 时的事件匹配器 `{ channel: string, match: string }`。 |
| `cron` | `string` | 否 | 当 `kind === "cron"` 时的 Cron 表达式。 |
| `every` | `string` | 否 | 当 `kind === "every"` 时的间隔字符串。 |

```ts
// af-prelude-version: 2
function isBootTrigger(tSpec: TriggerSpec): boolean {
  return tSpec.run_on_boot;
}
```

### `RuntimeTriggersResult`

[`runtime.triggers`](ops-reference.md#runtimetriggers) 的返回值，包含 `ok` 与 `triggers`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `triggers` | `TriggerSpec[]` | 是 | 启动时快照的 `TriggerSpec[]` 列表。 |

```ts
// af-prelude-version: 2
function triggerNames(res: RuntimeTriggersResult): string[] {
  return res.triggers.map((tr) => tr.name);
}
```

### `CredentialResult`

[`credential.get`](ops-reference.md#credentialget) 的返回值，携带 `ok`、`name` 与明文 `value`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `name` | `string` | 是 | 白名单内的凭据名称。 |
| `value` | `string` | 是 | 解析后的密钥明文（切勿记录日志或输出给用户）。 |

```ts
// af-prelude-version: 2
function bearerHeader(c: CredentialResult): string {
  return "Bearer " + c.value;
}
```

### `MailImapFetchOpts`

[`mail.imap_fetch`](ops-reference.md#mailimapfetch) 的选项，包含服务器连接信息、`mailbox`、`unseen`、`limit` 及按用户凭据 `auth: { service }`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `host` | `string` | 是 | IMAP 服务器主机名（受 `net` ACL 与凭据 `allowed_hosts` 约束）。 |
| `port` | `number` | 否 | IMAP 端口（默认 `993`，隐式 TLS）。 |
| `user` | `string` | 是 | IMAP 登录用户名。 |
| `mailbox` | `string` | 否 | 邮箱文件夹（默认 `"INBOX"`）。 |
| `unseen` | `boolean` | 否 | 为 `true` 时仅拉取未读邮件（默认 `false`）。 |
| `limit` | `number` | 否 | 最多拉取的最近邮件数（默认 `10`）。 |
| `auth` | `AuthRef` | 是 | IMAP 密码的宿主凭据引用（`AuthRef`）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `seq` | `number` | 是 | IMAP 序列号。 |
| `uid` | `number` | 是 | IMAP UID（未请求或未返回时为 `0`）。 |
| `flags` | `string[] \| null` | 是 | 邮件标志或 `null`（默认未请求）。 |
| `subject` | `string` | 否 | 解码后的邮件主题。 |
| `from` | `string` | 否 | 发件人地址字符串。 |
| `to` | `string[]` | 否 | 收件人地址列表。 |
| `date` | `string` | 否 | RFC 3339 时间戳字符串。 |
| `body` | `string` | 否 | 原始 RFC 822 邮件正文（上限 256 KiB）。 |

```ts
// af-prelude-version: 2
function subjectLine(m: MailImapMessage): string {
  return (m.subject || "(no subject)") + " <" + (m.from || "unknown") + ">";
}
```

### `MailImapFetchResult`

[`mail.imap_fetch`](ops-reference.md#mailimapfetch) 的返回结果，包含 `ok`、`mailbox`、`count` 与 `messages`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `mailbox` | `string` | 是 | 查询的邮箱文件夹名称。 |
| `count` | `number` | 是 | 返回的邮件数量。 |
| `messages` | `MailImapMessage[]` | 是 | 拉取到的 `MailImapMessage[]` 列表。 |

```ts
// af-prelude-version: 2
function latestSubject(res: MailImapFetchResult): string {
  return res.messages.length > 0 ? (res.messages[0].subject || "") : "";
}
```

### `MailSmtpSendOpts`

[`mail.smtp_send`](ops-reference.md#mailsmtpsend) 的选项，指定 SMTP 服务器、`from`、`to`、`subject`、`text_body` / `body` 及按用户凭据 `auth: { service }`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `host` | `string` | 是 | SMTP 服务器主机名。 |
| `port` | `number` | 否 | SMTP 端口（默认 `465` 隐式 TLS；其他端口使用 STARTTLS）。 |
| `user` | `string` | 是 | SMTP 登录用户名。 |
| `from` | `string` | 是 | 发件人地址。 |
| `to` | `string[]` | 是 | 收件人邮箱地址列表。 |
| `subject` | `string` | 否 | 邮件主题。 |
| `text_body` | `string` | 否 | 纯文本邮件正文（优先于 `body`）。 |
| `body` | `string` | 否 | `text_body` 的备选别名。 |
| `auth` | `AuthRef` | 是 | SMTP 密码的宿主凭据引用（`AuthRef`）。 |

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

[`mail.smtp_send`](ops-reference.md#mailsmtpsend) 的返回结果，报告 `ok` 与被接收的收件人数量 `sent`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `sent` | `number` | 是 | 被接收的收件人数量。 |

```ts
// af-prelude-version: 2
function didSendAll(res: MailSmtpSendResult, expected: number): boolean {
  return res.ok && res.sent === expected;
}
```

## 搜索、浏览器与系统时间

### `SearchWebOpts`

[`search.web`](ops-reference.md#searchweb) 的选项：`engine`、`count` 与 `time_range`（`"OneDay"`、`"OneWeek"`、`"OneMonth"`、`"OneYear"` 或 `"YYYY-MM-DD..YYYY-MM-DD"`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `engine` | `string` | 否 | 搜索引擎驱动名称（默认使用配置的 `search.default`）。 |
| `count` | `number` | 否 | 请求的结果条数（默认 `5`-`10`，各驱动有上限）。 |
| `time_range` | `"OneDay" \| "OneWeek" \| "OneMonth" \| "OneYear" \| `${string}..${string}` \| string` | 否 | 时间范围过滤（`"OneDay"`、`"OneWeek"`、`"OneMonth"`、`"OneYear"` 或 `"YYYY-MM-DD..YYYY-MM-DD"`，由 `doubao`/`stackoverflow`/`github`/`youtube` 支持）。 |

```ts
// af-prelude-version: 2
const searchOpts: SearchWebOpts = { engine: "google", count: 5, time_range: "OneWeek" };
```

### `SearchWebResult`

[`SearchWebResponse`](types-reference.md#searchwebresponse) 中的单条搜索命中（`title`、`url`、`site`、`summary`、`snippet`、`content`、`published`、`score`、`engine`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string` | 是 | 结果标题。 |
| `url` | `string` | 否 | 结果 URL。 |
| `site` | `string` | 否 | 来源站点名称。 |
| `summary` | `string` | 否 | 引擎摘要文本。 |
| `snippet` | `string` | 否 | 简短摘录片段。 |
| `content` | `string` | 否 | 提供时的扩展正文片段。 |
| `published` | `string` | 否 | 发布日期字符串。 |
| `score` | `number` | 否 | 相关性评分。 |
| `engine` | `string` | 否 | 产生该结果的引擎名称。 |

```ts
// af-prelude-version: 2
function formatSearchHit(hit: SearchWebResult): string {
  return hit.title + " - " + (hit.url || "");
}
```

### `SearchWebResponse`

[`search.web`](ops-reference.md#searchweb) 的返回响应，包含 `ok`、`query`、`engine`、`count`、`results` 与 `time_cost_ms`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `query` | `string` | 是 | 执行的查询字符串。 |
| `engine` | `string` | 是 | 实际使用的搜索引擎。 |
| `count` | `number` | 是 | 返回结果数量。 |
| `results` | `SearchWebResult[]` | 是 | `SearchWebResult` 数组。 |
| `time_cost_ms` | `number` | 是 | 搜索耗时（毫秒）。 |

```ts
// af-prelude-version: 2
function hitTitles(res: SearchWebResponse): string[] {
  return res.results.map((r) => r.title);
}
```

### `SearchEnginesResult`

[`search.engines`](ops-reference.md#searchengines) 的返回值，列出已配置的 `engines` 与默认引擎 `default`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `engines` | `string[]` | 是 | 已配置的搜索引擎名称列表。 |
| `default` | `string` | 是 | 默认搜索引擎名称。 |

```ts
// af-prelude-version: 2
function pickEngine(info: SearchEnginesResult): string {
  return info.default || info.engines[0] || "";
}
```

### `BrowserOpenOpts`

[`browser.open`](ops-reference.md#browseropen) 的选项：初始 `url`、`wait_until`、`timeout_ms`、`user_agent`、`viewport_width` 与 `viewport_height`。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `url` | `string` | 否 | 可选初始导航 URL。 |
| `wait_until` | `"load" \| "domcontentloaded" \| "networkidle" \| "commit" \| string` | 否 | 导航等待事件（默认 `"load"`，另支持 `"domcontentloaded"`、`"networkidle"`、`"commit"`、`"networkidle0"`、`"networkidle2"`）。 |
| `timeout_ms` | `number` | 否 | 操作超时时间，单位为**毫秒**（默认 `30000`）。 |
| `user_agent` | `string` | 否 | 自定义 User-Agent 字符串。 |
| `viewport_width` | `number` | 否 | 视口宽度（像素）。 |
| `viewport_height` | `number` | 否 | 视口高度（像素）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `handle` | `string` | 是 | 传给后续 `browser.*` 调用的页面句柄。 |
| `id` | `string` | 是 | 内部页面标识符。 |
| `url` | `string` | 否 | 当前页面 URL（空白时为 `""`）。 |
| `title` | `string` | 否 | 当前页面标题（空时为 `""`）。 |
| `status` | `number` | 否 | 初始导航的 HTTP 状态码（无则为 `0`）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `wait_until` | `"load" \| "domcontentloaded" \| "networkidle" \| "commit" \| string` | 否 | 导航就绪事件（默认 `"load"`）。 |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const gotoOpts: BrowserGotoOpts = { wait_until: "domcontentloaded", timeout_ms: 10000 };
```

### `BrowserGotoResult`

[`browser.goto`](ops-reference.md#browsergoto) 的返回结果（`ok`、`url`、`title`、`status`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `url` | `string` | 是 | 重定向后的最终 URL。 |
| `title` | `string` | 否 | 页面标题。 |
| `status` | `number` | 否 | HTTP 状态码。 |

```ts
// af-prelude-version: 2
function isHttpOk(res: BrowserGotoResult): boolean {
  return res.ok && (res.status || 200) < 400;
}
```

### `BrowserClickOpts`

[`browser.click`](ops-reference.md#browserclick) 的点击选项（`button`、`click_count`、`timeout_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `button` | `"left" \| "right" \| "middle" \| string` | 否 | 鼠标按键（默认 `"left"`，可选 `"right"`、`"middle"`）。 |
| `click_count` | `number` | 否 | 点击次数（默认 `1`）。 |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const clickOpts: BrowserClickOpts = { button: "left", click_count: 2, timeout_ms: 3000 };
```

### `BrowserTypeOpts`

[`browser.type`](ops-reference.md#browsertype) 的输入选项（`delay_ms`、`timeout_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `delay_ms` | `number` | 否 | 每次按键间隔，单位为**毫秒**（默认 `0`）。 |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const typeOpts: BrowserTypeOpts = { delay_ms: 20, timeout_ms: 5000 };
```

### `BrowserActionOpts`

[`browser.fill`](ops-reference.md#browserfill) 与 [`browser.press`](ops-reference.md#browserpress) 的超时选项（`timeout_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const actionOpts: BrowserActionOpts = { timeout_ms: 4000 };
```

### `BrowserWaitOpts`

[`browser.wait_for`](ops-reference.md#browserwaitfor) 的等待选项（`state`：`"visible" | "hidden" | "attached" | "detached"`、`timeout_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `state` | `"visible" \| "hidden" \| "attached" \| "detached" \| string` | 否 | 等待的元素状态（默认 `"visible"`，可选 `"hidden"`、`"attached"`、`"detached"`）。 |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const waitOpts: BrowserWaitOpts = { state: "visible", timeout_ms: 8000 };
```

### `BrowserContentOpts`

[`browser.content`](ops-reference.md#browsercontent) 的提取选项（`mode`：`"text" | "html" | "markdown" | "links"`、`max_chars`、`save_to`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `"text" \| "html" \| "markdown" \| "links"` | 否 | 提取模式（默认 `"text"`，可选 `"html"`、`"markdown"`、`"links"`）。 |
| `max_chars` | `number` | 否 | 最大字符/字节数（默认 `20000`；`<= 0` 或超过 2 MiB 时上限为 2 MiB）。 |
| `save_to` | `string` | 否 | 将提取内容保存到会话暂存区（`mode === "links"` 或内容为空时忽略）。 |

```ts
// af-prelude-version: 2
const contentOpts: BrowserContentOpts = { mode: "markdown", max_chars: 12000, save_to: "article.md" };
```

### `BrowserLink`

当以 `mode: "links"` 调用 [`browser.content`](ops-reference.md#browsercontent) 时在 `links` 中返回的单个 `{ text, href }` 链接项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `string` | 是 | 链接文本（最长截断为 200 字符）。 |
| `href` | `string` | 是 | 解析后的链接 URL。 |

```ts
// af-prelude-version: 2
function externalLinks(links: BrowserLink[]): string[] {
  return links.map((l) => l.href).filter((h) => h.indexOf("https://") === 0);
}
```

### `BrowserContentResult`

[`browser.content`](ops-reference.md#browsercontent) 的返回结果，包含提取到的 `text`/`html`/`markdown`/`links` 及可选的暂存区 `saved` 元数据。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `url` | `string` | 是 | 当前页面 URL。 |
| `title` | `string` | 否 | 当前页面标题。 |
| `mode` | `string` | 是 | 实际使用的提取模式。 |
| `text` | `string` | 否 | `mode === "text"` 时的纯文本内容。 |
| `html` | `string` | 否 | `mode === "html"` 时的 HTML 源码。 |
| `markdown` | `string` | 否 | `mode === "markdown"` 时的 Markdown 文本。 |
| `links` | `BrowserLink[] \| null` | 否 | `mode === "links"` 时提取的 `BrowserLink[]`（最多 500 条）。 |
| `count` | `number` | 否 | 返回的链接数量。 |
| `chars` | `number` | 否 | 提取输出长度。 |
| `truncated` | `boolean` | 否 | 若因 `max_chars` 或链接上限截断则为 `true`。 |
| `saved` | `ScratchSaveInfo` | 否 | `save_to` 成功时返回的暂存元数据（`ScratchSaveInfo`）。 |
| `save_error` | `string` | 否 | `save_to` 失败时的错误信息。 |

```ts
// af-prelude-version: 2
function pickText(res: BrowserContentResult): string {
  return res.markdown || res.text || "";
}
```

### `BrowserScreenshotOpts`

[`browser.screenshot`](ops-reference.md#browserscreenshot) 的截图选项（`full_page`、`format`、`save_to`、`base64`、`timeout_ms`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `full_page` | `boolean` | 否 | 为 `true` 时截取整页（默认 `false`）。 |
| `format` | `"png" \| "jpeg"` | 否 | 图片格式（默认 `"png"`，另支持 `"jpeg"` / `"jpg"`）。 |
| `save_to` | `string` | 否 | 启用 `files` 时覆盖默认的 `screenshot-<id>.<ext>` 暂存文件名。 |
| `base64` | `boolean` | 否 | 为 `true` 时内联返回 `data_base64`（原图上限 2 MiB）。 |
| `timeout_ms` | `number` | 否 | 超时时间，单位为**毫秒**（默认 `30000`）。 |

```ts
// af-prelude-version: 2
const shotOpts: BrowserScreenshotOpts = { full_page: false, format: "png", save_to: "view.png" };
```

### `BrowserScreenshotResult`

[`browser.screenshot`](ops-reference.md#browserscreenshot) 的返回结果（`ok`、`url`、`format`、`mime`、`size`，以及可选的 `handle`/`path`/`data_base64`/`saved`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |
| `url` | `string` | 是 | 截图时的页面 URL。 |
| `format` | `string` | 是 | 图片格式（`"png"` 或 `"jpeg"`）。 |
| `mime` | `string` | 是 | 图片 MIME 类型。 |
| `size` | `number` | 是 | 图片字节大小。 |
| `handle` | `string` | 否 | 自动保存到暂存区时的 blob 句柄。 |
| `path` | `string` | 否 | 保存时的暂存路径。 |
| `data_base64` | `string` | 否 | 当 `base64: true` 且 `size <= 2 MiB` 时返回的内联 base64 图片。 |
| `base64_truncated` | `boolean` | 否 | 若图片超过 2 MiB 导致省略 `data_base64` 则为 `true`。 |
| `saved` | `ScratchSaveInfo` | 否 | 暂存保存元数据（`ScratchSaveInfo`）。 |
| `save_error` | `string` | 否 | 保存失败时的错误信息。 |

```ts
// af-prelude-version: 2
function shotHandle(res: BrowserScreenshotResult): string | undefined {
  return res.handle || res.saved?.handle;
}
```

### `BrowserOKResult`

[`browser.click`](ops-reference.md#browserclick)、[`browser.fill`](ops-reference.md#browserfill)、[`browser.type`](ops-reference.md#browsertype)、[`browser.press`](ops-reference.md#browserpress)、[`browser.wait_for`](ops-reference.md#browserwaitfor) 与 [`browser.close`](ops-reference.md#browserclose) 返回的标准 `{ ok: boolean }` 确认对象。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ok` | `boolean` | 是 | 成功时为 `true`。 |

```ts
// af-prelude-version: 2
function ensureBrowserOK(res: BrowserOKResult): void {
  if (!res.ok) throw new Error("browser action failed");
}
```

### `OSDateFields`

在不传格式字符串或传入 `""` / `"*t"` / `"!*t"` 调用 [`os.date`](ops-reference.md#osdate) 时返回的 UTC 日历字段结构。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `year` | `number` | 是 | 4 位 UTC 年份。 |
| `month` | `number` | 是 | UTC 月份（`1` 到 `12`）。 |
| `day` | `number` | 是 | UTC 日期（`1` 到 `31`）。 |
| `hour` | `number` | 是 | UTC 小时（`0` 到 `23`）。 |
| `min` | `number` | 是 | UTC 分钟（`0` 到 `59`）。 |
| `sec` | `number` | 是 | UTC 秒（`0` 到 `59`）。 |
| `wday` | `number` | 是 | 星期几（`1` = 周日 .. `7` = 周六，沿用 Lua 约定）。 |
| `yday` | `number` | 是 | 一年中的第几天（`1` 到 `366`）。 |
| `isdst` | `boolean` | 是 | 恒为 `false`（UTC 无夏令时）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `get` | `get<T = unknown>(key: string): T \| null` | 是 | 读取存储的 JSON 值（`T | null`）。 |
| `set` | `set(key: string, value: unknown, opts?: { ttl_seconds?: number }): boolean` | 是 | 写入 JSON 值（上限 64 KiB；拒绝 `null`/`undefined`；键最长 128 字符；`opts.ttl_seconds` 默认 30 天，`0` 为永久）。 |
| `delete` | `delete(key: string): boolean` | 是 | 删除键，若成功删除返回 `true`。 |
| `list` | `list(prefix?: string): Record<string, unknown>` | 是 | 列出匹配 `prefix` 的最多 1,000 条键值对。 |

```ts
// af-prelude-version: 2
function readRouteCount(state: RouterState, key: string): number {
  return state.get<number>(key) ?? 0;
}
```

### `RouterInboxItem`

在 `gateway.route` 路由脚本中调用 `session.inbox()` 返回的入站项（[`router: session.inbox & deliver`](ops-reference.md#router-sessioninbox--deliver)）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `agent` | `string` | 是 | 配置的目标智能体名称。 |
| `message` | `Message` | 是 | 待路由的入站 `Message` 信封。 |

```ts
// af-prelude-version: 2
function describeRouteItem(item: RouterInboxItem): string {
  return item.agent + " <- " + item.message.from;
}
```

### `RouterDeliverOp`

在 `gateway.route` 路由脚本中传给 `af.op(...)` 以将消息投递到目标会话键的操作载荷（`type: "deliver"`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `"deliver"` | 是 | 固定为 `"deliver"`。 |
| `agent` | `string` | 是 | 目标智能体名称。 |
| `key` | `string` | 是 | 会话路由键。 |
| `message` | `Message` | 是 | 要投递的 `Message` 信封。 |
| `kind` | `"ephemeral" \| string` | 否 | 可选 `"ephemeral"`，用于单轮无状态会话。 |
| `identity_group` | `string` | 否 | 可选群组 ID，用于按群隔离成员身份（不能与 `kind: "ephemeral"` 同时使用）。 |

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

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `router` | `{ readonly state: RouterState; }` | 是 | 暴露 `router.state`（`RouterState`）。 |
| `session` | `{ inbox(): RouterInboxItem; }` | 是 | 在路由脚本中仅暴露 `session.inbox(): RouterInboxItem`。 |
| `af` | `SandclaveGlobals["af"]` | 是 | Prelude 版本（`af.version`）与 `af.op()` 桥接。 |
| `log` | `SandclaveGlobals["log"]` | 是 | 结构化日志（`debug`、`info`、`warn`、`error`）。 |
| `runtime` | `SandclaveGlobals["runtime"]` | 是 | 暴露 `runtime.triggers()`。 |
| `json` | `SandclaveGlobals["json"]` | 是 | `json.encode` / `json.decode`。 |

```ts
// af-prelude-version: 2
function useRouterGlobals(g: RouterGlobals): void {
  const item = g.session.inbox();
  g.log.info("routing message for " + item.agent);
}
```

### `SandclaveGlobals`

注入到智能体循环 VM 中的完整 Prelude v2 全局命名空间表面。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `json` | `{ encode, decode }` | 是 | `json.encode` / `json.decode`（见 [json](ops-reference.md#json)）。 |
| `af` | `{ version: 2, op }` | 是 | `af.version`（`2`）与 `af.op()`（见 [af](ops-reference.md#af)）。 |
| `session` | `{ inbox, send, reply, send_delta, push, push_user, skip, exit, state }` | 是 | 邮箱、回复、主动推送、控制流与 `session.state`（见 [session](ops-reference.md#session)）。 |
| `log` | `{ debug, info, warn, error }` | 是 | 结构化日志（见 [log](ops-reference.md#log)）。 |
| `time` | `{ sleep }` | 是 | `time.sleep`（见 [time](ops-reference.md#time)）。 |
| `agent` | `{ info, config, send, request, reply, list, spawn }` | 是 | 身份、配置、智能体间通信与派生（见 [agent](ops-reference.md#agent)）。 |
| `scheduler` | `{ every, after, cron, cancel }` | 是 | 会话定时器与定时任务（见 [scheduler](ops-reference.md#scheduler)）。 |
| `store` | `{ put, get, query, delete, scopes }` | 是 | 底层键值与向量存储操作（见 [store](ops-reference.md#store)）。 |
| `user` | `{ current, usage, has_credential, get, list }` | 是 | 用户档案、用量与凭据检查（见 [user](ops-reference.md#user)）。 |
| `memory` | `{ write, recall, turns }` | 是 | 路由式 `memory.write`、`memory.recall` 与 `memory.turns`（见 [memory](ops-reference.md#memory)）。 |
| `tool` | `{ use, builtin, def }` | 是 | 注册[标准工具](standard-tools.md)或声明[自定义处理器](ops-reference.md#tooldef)。 |
| `tools` | `{ list, run }` | 是 | `tools.list` / `tools.run`（见 [tools](ops-reference.md#toolslist)）。 |
| `shell` | `{ run, start, status, cancel, packages }` | 是 | 一次性与后台沙箱作业及 Nix 软件包管理（见 [shell](ops-reference.md#shell)）。 |
| `ssh` | `{ spawn, exec, read, write, close }` | 是 | 持久化远程 SSH 句柄（见 [ssh](ops-reference.md#ssh)）。 |
| `http` | `{ request, get, post }` | 是 | 受 ACL 保护的出站 HTTP 请求（见 [http](ops-reference.md#http)）。 |
| `os` | `{ env, time, date }` | 是 | `os.env`、`os.time`、`os.date`（见 [os](ops-reference.md#os)）。 |
| `search` | `{ engines, web }` | 是 | 原生网页搜索引擎（见 [search](ops-reference.md#search)）。 |
| `browser` | `{ open, goto, click, fill, type, press, wait_for, content, screenshot, eval, close }` | 是 | 隔离的 Playwright 浏览器自动化（见 [browser](ops-reference.md#browser)）。 |
| `runtime` | `{ triggers }` | 是 | `runtime.triggers`（见 [runtime](ops-reference.md#runtime)）。 |
| `credential` | `{ get }` | 是 | 白名单引擎凭据读取（见 [credential](ops-reference.md#credential)）。 |
| `mail` | `{ imap_fetch, smtp_send }` | 是 | IMAP 收信与 SMTP 发信（见 [mail](ops-reference.md#mail)）。 |
| `llm` | `{ chat, forward, embed, rerank, decide, stream }` | 是 | 对话、流式、透传、嵌入、重排与决策（见 [llm](ops-reference.md#llm)）。 |
| `openai` | `{ request }` | 是 | `openai.request`（见 [openai](ops-reference.md#openai)）。 |
| `files` | `{ put, meta, read, grep, patch, list, projects, delete, commit, checkout, scratch }` | 是 | 项目文件树、提交快照与 `files.scratch`（见 [files](ops-reference.md#files)）。 |

```ts
// af-prelude-version: 2
function runtimeVersion(g: SandclaveGlobals): number {
  return g.af.version;
}
```
