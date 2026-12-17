# 操作

按方法名搜索，例如 `files.read`。每个条目都提供签名、所需权限和示例。让模型选择工具时，请看[标准工具](standard-tools.md)。要完成一次问答，请看 [`loops.turn`](composable-helpers.md#loopsturn)。

| 任务 | 常用调用 |
| --- | --- |
| 收发消息 | [`session.inbox`](#sessioninbox) · [`session.send`](#sessionsend) · [`agent.request`](#agentrequest) |
| 调用模型 | [`llm.chat`](#llmchat) · [`llm.stream`](#llmstream) · [`llm.forward`](#llmforward) |
| 保存进度 | [`session.state`](#sessionstate) · [`memory`](#memory) · [`store`](#store) |
| 提供和执行工具 | [`tool.set`](#toolset) · [`tools.list`](#toolslist) · [`tools.run`](#toolsrun) |
| 操作项目 | [`files.read`](#filesread) · [`shell.run`](#shellrun) · [`shell.start`](#shellstart) |

字段定义见[类型](types-reference.md)，面向模型的工具注册见[标准工具](standard-tools.md)。原始声明见 [af.d.ts](../ts/af.d.ts) 和 [standard_loops.d.ts](../ts/standard_loops.d.ts)。

## `session`

### `session.inbox`

- **签名**：`session.inbox(): Message` — [Message](types-reference.md#message)
- **能力要求**：无 · **执行方式**：内联（挂起会话）

挂起会话直到邮箱收到下一条入站消息，同时结束上一轮次。切勿在脚本顶层调用 `session.inbox()`，必须在 `loop()` 内调用。返回 `Message`（`id`、`type`、`from`、`to?`、`text?`、`channel?`、`reply_to?`、`origin_owner?`、`payload?`、`attachments?`、`provenance?`、`ts?`），其中 `msg.payload` 携带按类型或渠道划分的元数据（`timer` 为 `{ timer_id }`，`shell.result` 为 `SandboxJob`，OpenAI 渠道为 `chatapi` 元数据，或各类渠道字段）。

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

- **签名**：`session.send(text: string, opts?: SessionSendOpts): void` — [SessionSendOpts](types-reference.md#sessionsendopts)
- **能力要求**：无 · **执行方式**：阻塞

向当前入站消息发送文本回复（可选通过 `attachments` 附带 `media:<sha256>` 句柄）。需要存在活动入站消息；`timer`、`cron` 和 `boot` 轮次没有回复目标，需改用 `session.push` 或 `session.push_user`。

```ts
// af-prelude-version: 2
function handleReply(msg: Message, fileHandle: string): void {
  session.send("Here is the generated report.", {
    attachments: [{ type: "file", mime: "text/plain", handle: fileHandle, name: "report.txt" }],
  });
}
```

### `session.reply`

- **签名**：`session.reply(reply: ReplySpec): boolean` — [ReplySpec](types-reference.md#replyspec)
- **能力要求**：无 · **执行方式**：阻塞

以结构化助手消息结束当前轮次（支持 `text`、`tool_calls`、`finish_reason`、`usage`、`reasoning` / `thinking`）。每轮最多调用一次；传入 `llm.forward()` 或 `llm.chat()` 的返回值前将 `tool_calls` 的 `null` 转为 `undefined`。

```ts
// af-prelude-version: 2
function relayTurn(): void {
  const res = llm.forward();
  session.reply({ ...res, tool_calls: res.tool_calls ?? undefined });
}
```

### `session.send_delta`

- **签名**：`session.send_delta(text: string): boolean`
- **能力要求**：无 · **执行方式**：阻塞

发送流式回答的一个增量文本片段。仅当安全方案不会拦截出站内容时才会实时转发；否则运行时会缓冲并在轮次结束时统一检查后释放。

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

- **签名**：`session.push(channel: string, reply_to: string | null, text: string, opts?: SessionSendOpts): boolean` — [SessionSendOpts](types-reference.md#sessionsendopts)
- **能力要求**：`channel.push` · **执行方式**：阻塞

主动向指定渠道及可选 `reply_to` 目标发送消息（传 `null` 使用渠道默认目标）。适合没有入站回复目标的 `timer`、`cron` 或 `boot` 轮次。

```ts
// af-prelude-version: 2
function notifyChannel(summary: string): void {
  session.push("ops-alerts", null, "Daily digest: " + summary);
}
```

### `session.push_user`

- **签名**：`session.push_user(uuid: string, text: string): boolean`
- **能力要求**：`channel.push` · **执行方式**：阻塞

按用户 UUID 解析其绑定的渠道身份并主动推送消息。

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

- **签名**：`session.skip(reason?: string): boolean`
- **能力要求**：无 · **执行方式**：内联

干净地跳过对当前入站消息的回复而不结束会话，并把可选 `reason` 记录到事件中心。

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

- **签名**：`session.exit(): never`
- **能力要求**：无 · **执行方式**：内联

永久终止当前会话。调用 `session.exit()` 后循环不会再恢复。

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

- **签名**：`session.state.set(key: string, value: unknown): boolean`
- **能力要求**：`session.state` · **执行方式**：阻塞

以 `key` 为当前会话持久化存储可 JSON 编码的值（键名最多 128 个 `[A-Za-z0-9._:-]` 字符，单值上限 64 KiB，单会话最多 256 个键；拒绝 `null` 与 `undefined` 值）。支持卸载恢复、热重载及跨区域故障转移。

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

- **签名**：`session.state.get<T = unknown>(key: string): T | null`
- **能力要求**：`session.state` · **执行方式**：阻塞

读取会话状态中的值；若键从未设置则返回 `null`。

```ts
// af-prelude-version: 2
function loadCursor(): string {
  return session.state.get<string>("sync_cursor") ?? "";
}
```

### `session.state.delete`

- **签名**：`session.state.delete(key: string): boolean`
- **能力要求**：`session.state` · **执行方式**：阻塞

从会话持久化键值存储中删除 `key`，成功移除返回 `true`。

```ts
// af-prelude-version: 2
function clearDraft(): void {
  session.state.delete("pending_draft");
}
```

### `session.state.list`

- **签名**：`session.state.list(): Record<string, unknown>`
- **能力要求**：`session.state` · **执行方式**：阻塞

返回当前会话状态中保存的所有键值对对象。

```ts
// af-prelude-version: 2
function dumpStateSummary(): string {
  const all = session.state.list();
  return "Keys stored: " + Object.keys(all).join(", ");
}
```

## `log`

### `log.debug`

- **签名**：`log.debug(msg: unknown): void`
- **能力要求**：无 · **执行方式**：内联

写入带会话与智能体标签的结构化 debug 级别日志。

```ts
// af-prelude-version: 2
function traceStep(step: string): void {
  log.debug("entering step: " + step);
}
```

### `log.info`

- **签名**：`log.info(msg: unknown): void`
- **能力要求**：无 · **执行方式**：内联

写入带会话与智能体标签的结构化 info 级别日志。

```ts
// af-prelude-version: 2
function recordStart(from: string): void {
  log.info("handling message from " + from);
}
```

### `log.warn`

- **签名**：`log.warn(msg: unknown): void`
- **能力要求**：无 · **执行方式**：内联

为可恢复的异常情况写入结构化 warn 级别日志。

```ts
// af-prelude-version: 2
function warnFallback(reason: string): void {
  log.warn("falling back to default path: " + reason);
}
```

### `log.error`

- **签名**：`log.error(msg: unknown): void`
- **能力要求**：无 · **执行方式**：内联

当操作失败时写入结构化 error 级别日志。

```ts
// af-prelude-version: 2
function reportFailure(err: unknown): void {
  log.error("turn failed: " + String(err));
}
```

## `time`

### `time.sleep`

- **签名**：`time.sleep(seconds: number): void`
- **能力要求**：无 · **执行方式**：内联（挂起执行体）

在不忙等的前提下将当前会话挂起 `seconds` 秒。可被热重载或优雅停机中断。

```ts
// af-prelude-version: 2
function backoffAttempt(attempt: number): void {
  const delay = Math.min(5, attempt * 0.5);
  time.sleep(delay);
}
```

## `agent`

### `agent.info`

- **签名**：`agent.info(): AgentInfo` — [AgentInfo](types-reference.md#agentinfo)
- **能力要求**：无 · **执行方式**：内联

返回当前智能体的有效 `AgentInfo`（`name`、`session_id`、`address`、`model`、`agent_model?`、`instructions`、`instructions_append?`、`history_budget`、`memory`、`shell`、`ssh`、`skills`、`capabilities`），反映按用户与轮次的覆盖配置。`memory`、`shell` 与 `ssh` 子字段见 [AgentInfo](types-reference.md#agentinfo)。

```ts
// af-prelude-version: 2
function describeSelf(): string {
  const info = agent.info();
  return info.name + " (" + info.model + ") at " + info.address;
}
```

- `agent.info().instructions` 是应用了按用户层之后的系统提示词；`agent_model` 和 `instructions_append` 把覆盖片段暴露出来，循环想据此分支的话可以用。
- `agent.info().memory.stores[name].locality` 是 `deployment`、`region` 或 `instance`：存储区的数据能覆盖多远。持久对话数据（`dialogue`/`facts` 存储区）该放在 `deployment` 或 `region` 存储上；`instance` 存储随进程消亡，那它是缓存，不是历史。单实例部署可以有意用一个，区域单元里想这么做则必须在持久存储区上设 `locality_ok: true`。
- `agent.info().shell`（绑定了 Shell 方案时）返回 `AgentShellInfo`，包含解析后的超时上限（`timeout`、`max_timeout`、`background_max_timeout`）与方案字段（`provider`、`environment`、`project`、`workdir`、`network`、`ignore`、`memory_bytes`）。
- `agent.config()` 是作为数据的部署方案。密钥引用渲染成不透明标记 `{env: "VAR"}` / `{cred: "service"}`；解析后的值永远不过桥。
- 地址：配置好的静态智能体是 `agent:<name>`，活跃会话（以及派生出的子会话 —— 用 `spawn_result.address`）是 `session:<id>`。`send`/`request` 不接受 `:new`。
- `agent.request` 超时即取消；超时单位是**秒**。
- `agent.reply` 必须用核心盖章来源信息里的请求 ID：`msg.provenance.request_id`。绝不要从 `msg.payload` 里拼。
- `agent.spawn` 需要一个 `profiles.agent` 模板。子会话的能力是父会话 ∩ 模板，联系人也是父会话 ∩ 模板。`spec` 为兼容而接受，但在此版本中**不生效**；请改在模板里配置。

### `agent.config`

- **签名**：`agent.config(): AgentConfig` — [AgentConfig](types-reference.md#agentconfig)
- **能力要求**：无 · **执行方式**：内联

返回智能体的部署配置 `AgentConfig`（`name`、`model`、`instructions_path`、`instructions_prompt?`、`prompts`、`extras`、`goal?`），其中凭据会脱敏为 `{ env }` 或 `{ cred }` 标记。`extras.goal` 会提升到 `goal`，使用 `instructions_prompt` 时 `instructions_path` 为空。

```ts
// af-prelude-version: 2
function readPromptTemplate(): string {
  const cfg = agent.config();
  return cfg.prompts["system"] || "You are a helpful assistant.";
}
```

### `agent.send`

- **签名**：`agent.send(address: string, payload?: Record<string, unknown>): boolean`
- **能力要求**：`agent.send` · **执行方式**：阻塞

向 `agent:<name>` 或 `session:<id>` 异步投递消息，受 `can_contact` 策略约束。

```ts
// af-prelude-version: 2
function notifyWorker(taskId: string): void {
  agent.send("agent:indexer", { action: "reindex", task_id: taskId });
}
```

### `agent.request`

- **签名**：`agent.request(address: string, payload?: Record<string, unknown>, timeoutSeconds?: number): Message` — [Message](types-reference.md#message)
- **能力要求**：`agent.request` · **执行方式**：阻塞

向另一智能体或会话发送请求并阻塞等待回复或 `timeoutSeconds`（默认 30 秒）超时，受 `can_contact` 策略约束。

```ts
// af-prelude-version: 2
function askReviewer(diff: string): string {
  const reply = agent.request("agent:reviewer", { text: diff }, 20);
  return String(reply.text || reply.payload?.summary || "");
}
```

### `agent.reply`

- **签名**：`agent.reply(request_id: string, payload?: Record<string, unknown>): boolean`
- **能力要求**：无 · **执行方式**：阻塞

使用 `msg.provenance.request_id` 回复收到的 `agent.request`。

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

- **签名**：`agent.list(): AgentSummary[]` — [AgentSummary](types-reference.md#agentsummary)
- **能力要求**：无 · **执行方式**：阻塞

列出当前智能体被允许联系范围内的可见会话。

```ts
// af-prelude-version: 2
function activePeerCount(): number {
  const peers = agent.list();
  return peers.length;
}
```

### `agent.spawn`

- **签名**：`agent.spawn(profile: string, spec?: Record<string, unknown>): AgentSpawnResult` — [AgentSpawnResult](types-reference.md#agentspawnresult)
- **能力要求**：`agent.spawn` · **执行方式**：阻塞

按配置的 `profiles.agent` 派生模板启动一个子会话，返回 `address`、`session_id` 与 `agent` 名称（`spec` 预留未使用）。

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

- **签名**：`scheduler.every(intervalSeconds: number, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **能力要求**：`scheduler` · **执行方式**：阻塞

注册一个会话级周期定时器（`>= 0.1` 秒），每次触发都会向 `session.inbox()` 投递 `{ type: "timer" }` 消息。`opts` 预留未使用。

```ts
// af-prelude-version: 2
function startHeartbeat(): string {
  const ref = scheduler.every(60);
  return ref.id;
}
```

### `scheduler.after`

- **签名**：`scheduler.after(delaySeconds: number, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **能力要求**：`scheduler` · **执行方式**：阻塞

注册一个一次性延时定时器（`>= 0` 秒），到期时投递一条 `{ type: "timer" }` 消息。`opts` 预留未使用。

```ts
// af-prelude-version: 2
function scheduleReminder(): string {
  const ref = scheduler.after(300);
  return ref.id;
}
```

### `scheduler.cron`

- **签名**：`scheduler.cron(expr: string, opts?: Record<string, unknown>): SchedulerTimerRef` — [SchedulerTimerRef](types-reference.md#schedulertimerref)
- **能力要求**：`scheduler` · **执行方式**：阻塞

注册受支持的 cron 子集定时器：`*/N * * * *`（每 N 分钟）或固定 `M H * * *`。`opts` 预留未使用。

```ts
// af-prelude-version: 2
function scheduleDaily(): string {
  const ref = scheduler.cron("0 9 * * *");
  return ref.id;
}
```

计时器把 `Message{ type: "timer", payload: { timer_id: id } }` 投递到同一个会话。配置了 `runtime.persistence`（或 `topology: regional`）时，计时器由 SQL（`scheduled_timers`）持久化，可熬过重启和空闲卸载；否则仅存在内存里。热重载会重启循环但**不清除**计时器，所以盲目重注册会重复。先取消记住的 ID（见[计时器与周期任务](loop-recipes.md#timers-and-periodic-work)）。

`scheduler.cron` 是个子集：`*/N * * * *` 和 `30 9 * * *` 这类固定形式；日、月、星期必须是 `*`，`*/N` 分钟不能和固定小时搭配。更复杂的排期请用 `every`/`after`（或引擎触发器）。

### `scheduler.cancel`

- **签名**：`scheduler.cancel(timer_id: string): boolean`
- **能力要求**：`scheduler` · **执行方式**：阻塞

按 ID 取消已注册的定时器。定时器在热重载后仍然存活，因此在重新注册前应先取消保存在 `session.state` 中的旧定时器 ID。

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

- **签名**：`llm.chat(messages: ChatMessage[], opts?: LLMChatOpts): ChatResponse` — [ChatMessage](types-reference.md#chatmessage)、[LLMChatOpts](types-reference.md#llmchatopts)、[ChatResponse](types-reference.md#chatresponse)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

向已配置的模型发起一次对话补全请求（默认使用智能体模型或按用户覆写模型）。支持工具定义（`ToolSpec` 或使用 `parameters` 的 `FlatToolSpec`）、`thinking` 级别、`response_format` 以及多模态 `parts`。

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

- **签名**：`llm.stream(messages: ChatMessage[], opts?: LLMChatOpts): LLMStream` — [ChatMessage](types-reference.md#chatmessage)、[LLMChatOpts](types-reference.md#llmchatopts)、[LLMStream](types-reference.md#llmstream)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

开启流式补全并返回产出 `string` 文本增量的 ES6 可迭代对象。使用 `for (const delta of llm.stream(...))` 遍历；提前 `break` 会自动调用 `.return()` 关闭底层流。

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

- **签名**：`llm.forward(opts?: LLMForwardOpts): ChatResponse` — [LLMForwardOpts](types-reference.md#llmforwardopts)、[LLMForwardParams](types-reference.md#llmforwardparams)、[ChatResponse](types-reference.md#chatresponse)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

在计费路径上转发当前 OpenAI 兼容渠道的请求（`opts.messages` 会替换客户端消息，而 `opts.tools` 会追加到客户端工具列表）。采样参数必须嵌套在 `opts.params`（`LLMForwardParams`）中，而不能像 `llm.chat` 那样放在顶层。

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

- **签名**：`llm.embed(inputs: string | MediaPart | Array<string | MediaPart>, opts?: LLMEmbedOpts): LLMEmbedResult` — [MediaPart](types-reference.md#mediapart)、[LLMEmbedOpts](types-reference.md#llmembedopts)、[LLMEmbedResult](types-reference.md#llmembedresult)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

为字符串、`MediaPart` 或混合数组生成向量嵌入。支持 `task`、`dimensions` 维度截断以及用于多模态内容组的 `merged: true`。

```ts
// af-prelude-version: 2
function embedQuery(text: string): number[] {
  const res = llm.embed(text, { task: "retrieval.query", dimensions: 512 });
  return res.vectors[0];
}
```

### `llm.rerank`

- **签名**：`llm.rerank(query: string, documents: string[], opts?: LLMRerankOpts): LLMRerankResult` — [LLMRerankOpts](types-reference.md#llmrerankopts)、[LLMRerankResult](types-reference.md#llmrerankresult)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

使用已配置的 `provider: rerank` 模型对候选文档重排序，返回从 0 开始的索引及相关性分数。

```ts
// af-prelude-version: 2
function topCandidate(query: string, docs: string[]): string {
  const res = llm.rerank(query, docs, { model: "rerank", top_n: 1 });
  return res.results.length > 0 ? docs[res.results[0].index] : "";
}
```

### `llm.decide`

- **签名**：`llm.decide(input: string | MediaPart | MediaPart[] | Record<string, unknown>, questions: Record<string, DecisionQuestion> | Array<DecisionQuestion & { name: string }>, opts?: LLMDecideOpts): DecisionResponse` — [MediaPart](types-reference.md#mediapart)、[DecisionQuestion](types-reference.md#decisionquestion)、[LLMDecideOpts](types-reference.md#llmdecideopts)、[DecisionResponse](types-reference.md#decisionresponse)
- **能力要求**：`llm.chat` · **执行方式**：阻塞

针对输入 `input`（`string`、`MediaPart`、`MediaPart[]` 或对象）评估封闭集合的 `boolean`、`choice` 或 `score` 问题（支持键映射或 `DecisionQuestion & { name: string }` 数组），返回 `DecisionResponse`（`model`、`answers`、`usage`）。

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

- **签名**：`openai.request(): OpenAIRequest` — [OpenAIRequest](types-reference.md#openairequest)
- **能力要求**：`llm.chat` · **执行方式**：内联

将当前 OpenAI 兼容渠道请求作为结构化 JSON 数据返回。若序列化体超过 4 MiB 则会拒绝（请改用 `llm.forward()`）。

```ts
// af-prelude-version: 2
function inspectModelAlias(): string {
  const req = openai.request();
  return req.model;
}
```

## `memory`

### `memory.write`

- **签名**：`memory.write(record: MemoryRecord, opts?: TurnWriteOpts): boolean` — [MemoryRecord](types-reference.md#memoryrecord)、[TurnWriteOpts](types-reference.md#turnwriteopts)
- **能力要求**：`memory`（若自动生成嵌入还需 `llm.chat`） · **执行方式**：阻塞（经 `memory_routing_table`）

通过已配置的 `memory_routing_table` 支持块将记忆记录（`turn`、`fact` 或显式 `targets`）路由并持久化到智能体的记忆存储中。当 `record.type === "turn"` 时，运行时会先按 `opts` 将其规范化并清洗为标准的 `TurnRecord`。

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

- **签名**：`memory.recall(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery)、[MemoryRecallOpts](types-reference.md#memoryrecallopts)、[StoreRecord](types-reference.md#storerecord)
- **能力要求**：`memory` · **执行方式**：阻塞（经召回支持块）

通过 `memory_semantic_recall_handler` 或 `memory_recall_handler` 召回匹配 `query` 的作用域记忆，支持在 `all`、`prefix`、`text` 与 `time_range` 查询上使用 `k`（或 `limit`）。

```ts
// af-prelude-version: 2
function fetchContext(userText: string): StoreRecord[] {
  return memory.recall({ kind: "text", text: userText, k: 5 });
}
```

### `memory.turns.save`

- **签名**：`memory.turns.save(turn: Omit<TurnWriteInput, "type">, opts?: TurnWriteOpts): TurnRecord` — [TurnWriteInput](types-reference.md#turnwriteinput)、[TurnWriteOpts](types-reference.md#turnwriteopts)、[TurnRecord](types-reference.md#turnrecord)
- **能力要求**：`memory`（若自动生成嵌入还需 `llm.chat`） · **执行方式**：阻塞（经 `memory_routing_table`）

将一轮对话规范化、清洗并写入 `dialogue` 存储（键为 `turn:<id>` 或 `turn:<encodeURIComponent(thread)>:<id>`）。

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

- **签名**：`memory.turns.recent(opts?: TurnRecentOpts): TurnRecord[]` — [TurnRecentOpts](types-reference.md#turnrecentopts)、[TurnRecord](types-reference.md#turnrecord)
- **能力要求**：`memory` · **执行方式**：阻塞

从 `dialogue`（或 `opts.store`）加载最多 `opts.limit`（默认 `20`）条近期轮次，可按 `opts.thread` 分区，并按时间正序（`ts ASC`）返回。

```ts
// af-prelude-version: 2
function loadThreadTurns(chatId: string): TurnRecord[] {
  return memory.turns.recent({ thread: chatId, limit: 20 });
}
```

### `memory.turns.messages`

- **签名**：`memory.turns.messages(opts?: TurnMessagesOpts): ChatMessage[]` — [TurnMessagesOpts](types-reference.md#turnmessagesopts)、[ChatMessage](types-reference.md#chatmessage)
- **能力要求**：`memory` · **执行方式**：阻塞

通过 `memory.turns.recent()` 读取近期轮次，并将其展平为可直接传入 `llm.chat()` 的、工具调用配对完整的 `ChatMessage[]`。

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

- **签名**：`memory.turns.search(query: string, opts?: TurnSearchOpts): TurnHit[]` — [TurnSearchOpts](types-reference.md#turnsearchopts)、[TurnHit](types-reference.md#turnhit)
- **能力要求**：`memory` · **执行方式**：阻塞

通过全文或语义召回搜索已存储的轮次，支持按 `opts.thread` 过滤并自动过采样与去重。

```ts
// af-prelude-version: 2
function searchChat(chatId: string, queryText: string): TurnHit[] {
  return memory.turns.search(queryText, { thread: chatId, k: 6 });
}
```

### `memory.turns.to_messages`

- **签名**：`memory.turns.to_messages(items: Array<TurnRecord | TurnHit | StoreRecord>, opts?: TurnFlattenOpts): ChatMessage[]` — [TurnRecord](types-reference.md#turnrecord)、[TurnHit](types-reference.md#turnhit)、[StoreRecord](types-reference.md#storerecord)、[TurnFlattenOpts](types-reference.md#turnflattenopts)、[ChatMessage](types-reference.md#chatmessage)
- **能力要求**：无 · **执行方式**：纯 VM 内执行

将 `TurnRecord`、`TurnHit` 或 `StoreRecord` 数组展平为合法的 `ChatMessage[]`，支持按时间排序、过滤工具调用并修复孤立的工具消息。

```ts
// af-prelude-version: 2
function hitsToMessages(hits: TurnHit[]): ChatMessage[] {
  return memory.turns.to_messages(hits, { sort: "chronological", include_tools: false });
}
```

## `store`

### `store.put`

- **签名**：`store.put(table: string, key: string, value: unknown, opts?: StorePutOpts): boolean` — [StorePutOpts](types-reference.md#storeputopts)
- **能力要求**：`memory` · **执行方式**：阻塞

向指定记忆存储 `table` 直接写入一条可 JSON 序列化的记录，可选设置 `ttl`（整秒）和 `vector` 嵌入。

```ts
// af-prelude-version: 2
function cacheSummary(id: string, summary: string): boolean {
  return store.put("notes", id, { summary }, { ttl: 3600 });
}
```

### `store.get`

- **签名**：`store.get<T = unknown>(table: string, key: string): StoreGetResult<T>` — [StoreGetResult](types-reference.md#storegetresult)
- **能力要求**：`memory` · **执行方式**：阻塞

从 `table` 读取一条记录，存在时返回 `{ found: true, value }`，缺失时返回 `{ found: false, value: null }`。

```ts
// af-prelude-version: 2
function readSummary(id: string): string | null {
  const res = store.get<{ summary: string }>("notes", id);
  return res.found ? res.value.summary : null;
}
```

### `store.query`

- **签名**：`store.query(table?: string, query?: StoreQuery): StoreQueryResult` — [StoreQuery](types-reference.md#storequery)、[StoreQueryResult](types-reference.md#storequeryresult)
- **能力要求**：`memory` · **执行方式**：阻塞

按 `kind`（`"all"`、`"prefix"`、`"text"`、`"vector"` 或 `"time_range"`）查询记录。若智能体仅配置了一个存储，可省略 `table`。

```ts
// af-prelude-version: 2
function searchNotes(term: string): StoreRecord[] {
  const res = store.query("notes", { kind: "text", text: term, k: 10 });
  return res.records || [];
}
```

**按用户隔离（私有存储）。** 来自渠道的轮次只读写自己的用户范围和 `service` 行（由没有自身租户的上下文写入：引擎触发的工作、未关联的账号，以及用 `inherit_user: false` 退出的智能体）和 `legacy` 行（此功能上线前写入的 —— 升级前的历史对该智能体的每个用户仍可读，且不会再写入）。引擎触发的上下文（`system`/`scheduler` 来源 —— 像蒸馏器这样的夜间维护）用作用域可见的键读取所有范围，并在写入时显式指定范围；维护会话可以通过 `store.scopes` 枚举某个绑定的用户范围（仅限维护：渠道和智能体跳转会话会被拒绝）。这是引擎强制的，不靠循环代码过滤。绑定池的存储（`pool: <name>`）改由租户授权治理，私有存储也可以通过 `scope: agent` 让该智能体的所有用户共享同一份空间（而不是加入租户池）。

### `store.delete`

- **签名**：`store.delete(table: string, key: string): boolean`
- **能力要求**：`memory` · **执行方式**：阻塞

按 `key` 从 `table` 中删除一条记录。

```ts
// af-prelude-version: 2
function dropNote(id: string): boolean {
  return store.delete("notes", id);
}
```

### `store.scopes`

- **签名**：`store.scopes(table?: string): string[]`
- **能力要求**：`memory`（仅限维护来源） · **执行方式**：阻塞

枚举 `table` 中的租户作用域。仅允许在系统或调度器维护轮次中调用。

```ts
// af-prelude-version: 2
function listActiveScopes(): string[] {
  return store.scopes("notes");
}
```

## `tool` & `tools`

### `tool.def`

- **签名**：`tool.def(spec: ToolDefSpec): void` / `tool.def(factory: ToolDefFactory): void` — [ToolDefSpec](types-reference.md#tooldefspec)、[ToolDefFactory](types-reference.md#tooldeffactory)
- **能力要求**：`tools` · **执行方式**：VM 内纯注册

在 `loop()` 之前的脚本顶层声明一个由脚本实现的工具。可传入静态 `ToolDefSpec` 或 `ToolDefFactory` `(info: AgentInfo) => ToolDefSpec | ToolDefSpec[] | null | undefined`，后者会在每次 `tools.list()` 时仅调用一次 `agent.info()` 进行求值。注意：`tool.def` 使用 `params` 描述 JSON Schema，而 `ToolSpec` / `llm.chat(..., { tools })` 使用 `parameters`。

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

- **签名**：`tool.use(name: StandardToolName | StandardToolGroup, options?: StandardToolOptions): void` — [StandardToolName](types-reference.md#standardtoolname)、[StandardToolGroup](types-reference.md#standardtoolgroup)、[StandardToolOptions](types-reference.md#standardtooloptions)
- **能力要求**：`tools`（以及各工具对应的底层能力） · **执行方式**：纯 VM 内顶层注册

在顶层注册单个[标准工具、工具组或预设](standard-tools.md)。此处使用点号 ID，在 `skills` 和 `tools.run` 中使用模型名称。需要兼容的运行时、`tools` 及底层能力。

```ts
tool.use("files", { only: ["list", "read", "grep"] });
```

### `tool.builtin`

- **签名**：`tool.builtin(name: StandardToolName, options?: Omit<StandardToolOptions, "only" | "exclude">): StandardToolDefinition` — [StandardToolName](types-reference.md#standardtoolname)、[StandardToolOptions](types-reference.md#standardtooloptions)、[StandardToolDefinition](types-reference.md#standardtooldefinition)
- **能力要求**：`tools`（以及该工具对应的底层能力） · **执行方式**：纯 VM 内构建

为单个工具创建独立定义。[自定义后](standard-tools.md#customize-a-definition)用 `tool.def` 注册。固定参数对模型隐藏，并由处理器强制执行。

```ts
const read = tool.builtin("files.read", { fixed: { workspace: "app" } });
tool.def({ ...read, description: "Read an app source file." });
```

### `tool.set`

- **签名** — `tool.set(items: readonly (StandardToolName | StandardToolGroup | ToolDefSpec)[]): readonly string[]`
- **执行** — 在脚本顶层的虚拟机中注册。

一次注册多个工具，并在不同模型轮次中复用返回的工具名称。可传入标准工具 ID、分组、预设或静态工具定义。使用 `tool.builtin` 配置单个定义。只要有无效条目或重复静态名称，整组都不会注册。运行时仍会检查工具可见性、能力与策略。

```ts
const readTools = tool.set([
  "files.list",
  tool.builtin("files.read", { fixed: { workspace: "docs" } }),
]);
```

### `tools.list`

- **签名**：`tools.list(): ToolSpec[]` — [ToolSpec](types-reference.md#toolspec)
- **能力要求**：`tools` · **执行方式**：内联

返回经技能与策略过滤后，对当前智能体可见的所有原生、MCP 与 `tool.def` 工具声明。

```ts
// af-prelude-version: 2
function chatWithVisibleTools(userText: string): ChatResponse {
  return llm.chat([{ role: "user", content: userText }], { tools: tools.list() });
}
```

**可见性。** 在 `skills` 中使用模型看到的名称。非空列表只选择列出的名称，否则使用 `tools.policy.default`。分派前请检查 `tools.list()`。[标准工具](standard-tools.md)还会检查能力和禁用名单。请避免与原生工具重名，运行时会隐藏冲突的标准定义。

**策略。** `tools.policy.overrides` 可以在列出工具时替换工具描述或参数描述，也可引用提示词键。参数结构和必填字段保持不变。原生审批规则不会自动包裹任意 JavaScript 处理器。标准工具 `files_delete` 会请求审批。为其他标准工具设置 `needs_confirm: true` 会将其隐藏。

### `tools.run`

- **签名**：`tools.run(name: string, args?: Record<string, unknown>, opts?: ToolRunOpts): unknown` — [ToolRunOpts](types-reference.md#toolrunopts)
- **能力要求**：`tools` · **执行方式**：阻塞（原生/MCP）/ VM 内（`tool.def`）

按名称执行可见工具。原生与 MCP 工具会让出给 Go（需要人工审批时最多挂起 10 分钟；脚本不可传入 `confirmed: true`），失败时抛出 `Error`。`tool.def` 处理函数在 VM 内同步执行，抛出异常时返回 `{ ok: false, tool, error }`，返回 `null`/`undefined` 时返回 `{ ok: true, tool }`。有副作用的调用可传入 `idempotency_key`。

```ts
// af-prelude-version: 2
function runCalculator(a: number, b: number): unknown {
  return tools.run("script:add", { a, b }, { idempotency_key: "calc-1" });
}
```

如果工具声明了 `needs_confirm: true`，运行时会创建一条绑定会话、工作区、合资格审批人、动作修订版本、归一化参数和目标地址的单次审批记录，暂停等待已验证确认（授权渠道回复或 Studio 审批卡片），并在一次执行时原子认领该审批。脚本选项不能传入 `confirmed: true`；`opts.idempotency_key` 会在重试时持久化写入意图并在超时或取消后结果不确定时故障关闭。你的循环只看到最终结果。（等待是有界的：十分钟，超时即拒绝 —— 调度器轮次上的确认式工具没有渠道可应答，无界等待会把会话永久挂住。）

## `shell`

### `shell.run`

- **签名**：`shell.run(command: string, opts?: ShellJobOpts): ExecResult` — [ShellJobOpts](types-reference.md#shelljobopts)、[ExecResult](types-reference.md#execresult)
- **能力要求**：`shell.exec` · **执行方式**：阻塞

在挂载了项目工作树（`/workspace`）的隔离沙箱中执行一次性 Linux 命令，等待结束并写回符合条件的文件变更。非零 `exit_code` 与 `timed_out` 仍会返回 `ok: true` 的 `ExecResult`（`ok` 仅表示传输成功——务必检查 `exit_code`、`timed_out` 与 `conflicts`）；启动失败、未知环境、排队超时或 OOM 会抛出 `Error`。`opts.timeout` 单位为秒（默认 60s，上限 600s）。

```ts
// af-prelude-version: 2
function runTests(): ExecResult {
  return shell.run("go test ./...", { project: "backend", packages: ["go"], timeout: 120 });
}
```

### `shell.start`

- **签名**：`shell.start(command: string, opts?: ShellJobOpts): SandboxJob` — [ShellJobOpts](types-reference.md#shelljobopts)、[SandboxJob](types-reference.md#sandboxjob)
- **能力要求**：`shell.exec` · **执行方式**：阻塞

将沙箱任务放入后台队列（最长 2 小时）并立即返回 `SandboxJob` 句柄（`ok: true` 仅表示 RPC 成功，不代表命令成功——请检查 `state`、`exit_code`、`timed_out`、`error` 与 `conflicts`）。完成后会向 `session.inbox()` 投递 `{ type: "shell.result" }` 消息，`msg.payload` 为 `SandboxJob`（保留末尾 16 KiB `stdout`/`stderr`）。

```ts
// af-prelude-version: 2
function startBuild(): string {
  const job = shell.start("npm run build", { project: "web", timeout: 300 });
  return job.id;
}
```

### `shell.status`

- **签名**：`shell.status(job_id: string): SandboxJob` — [SandboxJob](types-reference.md#sandboxjob)
- **能力要求**：`shell.exec` · **执行方式**：阻塞

轮询由当前会话启动的后台沙箱任务状态及输出尾部内容。

```ts
// af-prelude-version: 2
function checkBuild(jobId: string): string {
  const job = shell.status(jobId);
  return job.state + " (exit " + job.exit_code + ")";
}
```

### `shell.cancel`

- **签名**：`shell.cancel(job_id: string): SandboxJob` — [SandboxJob](types-reference.md#sandboxjob)
- **能力要求**：`shell.exec` · **执行方式**：阻塞

请求取消当前会话所拥有的正在运行的后台沙箱任务。在远程执行模式下，取消会抑制工作区文件写回。

```ts
// af-prelude-version: 2
function abortBuild(jobId: string): boolean {
  const job = shell.cancel(jobId);
  return job.ok;
}
```

### `shell.packages`

- **签名**：`shell.packages(opts?: ShellPackagesOpts): ShellPackagesResult` — [ShellPackagesOpts](types-reference.md#shellpackagesopts)、[ShellPackagesResult](types-reference.md#shellpackagesresult)
- **能力要求**：`shell.exec` · **执行方式**：阻塞

查看或修改项目的 `.sandclave/shell.yaml` 软件包声明（`action` 默认为 `"list"`，支持 `add`、`remove`、`set`、`clear`、`install`、`uninstall`、`replace`），可选校验 Nix 可用性（`verify`）或转换 apt 包名（`translate_apt`）。返回 `ShellPackagesResult`（`ok`、`action`、`project`、`manifest_path`、`packages`、`profile_packages?`、`environment_packages?`、`effective_packages`、`added?`、`removed?`、`translated?`、`apt_hints?`、`verified`）。

```ts
// af-prelude-version: 2
function ensureJq(project: string): string[] {
  const res = shell.packages({ action: "add", project, packages: ["jq"], verify: true });
  return res.effective_packages;
}
```

## `ssh`

### `ssh.spawn`

- **签名**：`ssh.spawn(opts?: SSHSpawnOpts): SSHHandle` — [SSHSpawnOpts](types-reference.md#sshspawnopts)、[SSHHandle](types-reference.md#sshhandle)
- **能力要求**：`net.ssh` · **执行方式**：阻塞

打开持久 SSH 会话（继承 `agents.<name>.ssh` 默认值）。凭据始终保留在 Go 宿主中；脚本传入的 `opts.key_file` 会被拒绝，必须在宿主档案中配置。

```ts
// af-prelude-version: 2
function openRemoteHost(): SSHHandle {
  return ssh.spawn({ host: "buildbox:22", workdir: "/srv/app" });
}
```

**远程 SSH 句柄。** `ssh.spawn` 会连到真实远程机器（`host`、`user`、`password` 或 `key_file`、`workdir`、`env`、`shell_opts`），除非在 `opts` 中覆盖，否则默认继承绑定 `agents.<name>.ssh` 方案的设置（覆盖 `host` 需要绑定的 SSH 方案开启 `allow_host_override: true`）；`ssh.exec`、`ssh.read`、`ssh.write` 和 `ssh.close` 作用其上。连接活在建连的那个实例上，并在调用 `ssh.close` 或会话结束时关闭。`ssh.spawn` 也可以带 `project` + `ref` 和一项 `volumes: ["x:/dir"]`，在句柄报告就绪前把文件快照复制到远程的 `/dir`，或用 `scratch_mount` 复制会话的临时文件。

### `ssh.exec`

- **签名**：`ssh.exec(handle_id: string, command: string, opts?: SSHExecOpts): SSHExecResult` — [SSHExecOpts](types-reference.md#sshexecopts)、[SSHExecResult](types-reference.md#sshexecresult)
- **能力要求**：`net.ssh` · **执行方式**：阻塞

在已打开的 SSH 句柄上执行命令（`opts.timeout` 单位为秒）。返回 `SSHExecResult`（`stdout`、`stderr`、`exit_code`、`duration_ms`；注意无 `ok` 字段）。

```ts
// af-prelude-version: 2
function checkDisk(handleId: string): string {
  const res = ssh.exec(handleId, "df -h /srv/app", { timeout: 15 });
  return res.stdout;
}
```

### `ssh.read`

- **签名**：`ssh.read(handle_id: string, filepath: string): SSHReadResult` — [SSHReadResult](types-reference.md#sshreadresult)
- **能力要求**：`net.ssh` · **执行方式**：阻塞

通过已打开的 SSH 句柄读取 UTF-8 文本文件。

```ts
// af-prelude-version: 2
function readRemoteVersion(handleId: string): string {
  const res = ssh.read(handleId, "/srv/app/VERSION");
  return res.content.trim();
}
```

### `ssh.write`

- **签名**：`ssh.write(handle_id: string, filepath: string, content: string): boolean`
- **能力要求**：`net.ssh` · **执行方式**：阻塞

通过已打开的 SSH 句柄将 UTF-8 文本写入 `filepath`。

```ts
// af-prelude-version: 2
function writeRemoteMarker(handleId: string, stamp: string): boolean {
  return ssh.write(handleId, "/srv/app/.deployed", stamp);
}
```

### `ssh.close`

- **签名**：`ssh.close(handle_id: string): boolean`
- **能力要求**：`net.ssh` · **执行方式**：阻塞

关闭已打开的 SSH 句柄并释放远端连接。

```ts
// af-prelude-version: 2
function cleanupSSH(handleId: string): void {
  ssh.close(handleId);
}
```

## `http`

### `http.request`

- **签名**：`http.request(req: HTTPRequest): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest)、[HTTPResponse](types-reference.md#httpresponse)
- **能力要求**：`net.http` · **执行方式**：阻塞

发起受运行时网络 ACL 与私网地址拦截保护的出站 HTTP 请求。支持宿主注入凭据 `auth: { service }`、`json` 对象体、`save_to` 写入会话暂存文件以及 `idempotency_key`。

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

任何 HTTP 状态都是成功的请求结果（`ok` 说请求完成了，`status` 说服务端说了什么）。响应体上限 10 MiB（被截断时置 `truncated`）；`save_to` 还会把完整响应字节写入文件临时区（`saved: { name, handle, size, truncated? }`），同时仍返回不超过 10 MiB 上限的 `body`。私有、回环、链路本地和保留地址在拨号器里就被拒绝，除非通过 `net` ACL 放行。`http.*` 需要 `net.http`；`os.env` 需要 `os.env` 能力（未设置时返回 `""`，托管/cell 模式下会报错）。

声明式的 `tools.http` 条目也会以 `http:<name>` 注册为模型可见的工具，并受同一套 `net` ACL 策略约束。该由模型直接调用结构化 HTTP 工具时使用它们；循环自己要发请求时用 `http.request`。

### `http.get`

- **签名**：`http.get(url: string, opts?: Omit<HTTPRequest, "method" | "url">): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest)、[HTTPResponse](types-reference.md#httpresponse)
- **能力要求**：`net.http` · **执行方式**：阻塞

`http.request` 的 HTTP `GET` 便捷封装。

```ts
// af-prelude-version: 2
function fetchStatus(): number {
  const res = http.get("https://api.example.com/health", { timeout: 10 });
  return res.status;
}
```

### `http.post`

- **签名**：`http.post(url: string, body?: string, opts?: Omit<HTTPRequest, "method" | "url" | "body">): HTTPResponse` — [HTTPRequest](types-reference.md#httprequest)、[HTTPResponse](types-reference.md#httpresponse)
- **能力要求**：`net.http` · **执行方式**：阻塞

`http.request` 的 HTTP `POST` 便捷封装（若传入 `opts.json` 会覆盖 `body`）。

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

- **签名**：`os.env(name: string): string`
- **能力要求**：`os.env`（托管/虚拟单元模式下禁用） · **执行方式**：内联

读取白名单内的宿主环境变量（未设置时返回 `""`；在托管/虚拟单元模式下会报错）。

```ts
// af-prelude-version: 2
function readAllowedEnv(): string {
  return os.env("SANDCLAVE_ENV");
}
```

### `os.time`

- **签名**：`os.time(): number`
- **能力要求**：无 · **执行方式**：纯原生调用

返回当前 UTC Unix 整秒时间戳（不接受参数）。

```ts
// af-prelude-version: 2
function isExpired(expiresAt: number): boolean {
  return os.time() >= expiresAt;
}
```

### `os.date`

- **签名**：`os.date(format?: string | number, ts?: number): OSDateFields | string` — [OSDateFields](types-reference.md#osdatefields)
- **能力要求**：无 · **执行方式**：纯 JS 辅助函数

按 `strftime` 风格格式化 UTC Unix 时间戳（如 `"%Y-%m-%d"`）；当不传格式、仅传时间戳或传入 `""`、`"*t"`、`"!*t"` 时返回 `OSDateFields` 结构。

```ts
// af-prelude-version: 2
function todayISO(): string {
  return os.date("%Y-%m-%d", os.time());
}
```

`os.date` 默认返回对象：`{ year, month, day, hour, min, sec, wday, yday, isdst }`，`wday` 1 = 周日，全部 UTC。传 strftime 字符串则返回文本：`os.date("%Y-%m-%d %H:%M:%S", t)`。支持的指令：`%Y %y %m %d %e %H %I %M %S %p %A %a %B %b %j %w %u %Z %%`。没有本地时区；前导 `!` 当作无操作接受。相比之下，cron 触发器按 `runtime.timezone_offset_hours` 匹配。

## `mail`

### `mail.imap_fetch`

- **签名**：`mail.imap_fetch(opts: MailImapFetchOpts): MailImapFetchResult` — [MailImapFetchOpts](types-reference.md#mailimapfetchopts)、[MailImapFetchResult](types-reference.md#mailimapfetchresult)
- **能力要求**：`net.mail` · **执行方式**：阻塞

使用按用户存储的凭据（`auth: { service }`）从 IMAP 邮箱拉取邮件。邮件正文在 256 KiB 处截断。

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

- **签名**：`mail.smtp_send(opts: MailSmtpSendOpts): MailSmtpSendResult` — [MailSmtpSendOpts](types-reference.md#mailsmtpsendopts)、[MailSmtpSendResult](types-reference.md#mailsmtpsendresult)
- **能力要求**：`net.mail` · **执行方式**：阻塞

使用按用户存储的凭据（`auth: { service }`）通过 SMTP 发送电子邮件。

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

- **签名**：`search.engines(): SearchEnginesResult` — [SearchEnginesResult](types-reference.md#searchenginesresult)
- **能力要求**：`net.search` · **执行方式**：内联

列出已启用的原生搜索引擎名称及默认引擎。

```ts
// af-prelude-version: 2
function defaultSearchEngine(): string {
  return search.engines().default;
}
```

### `search.web`

- **签名**：`search.web(query: string, opts?: SearchWebOpts): SearchWebResponse` — [SearchWebOpts](types-reference.md#searchwebopts)、[SearchWebResponse](types-reference.md#searchwebresponse)
- **能力要求**：`net.search` · **执行方式**：阻塞

通过已配置的原生搜索后端执行网页搜索并返回结构化结果。

```ts
// af-prelude-version: 2
function findDocs(topic: string): SearchWebResult[] {
  const res = search.web(topic, { count: 5, time_range: "OneMonth" });
  return res.results;
}
```

## `browser`

### `browser.open`

- **签名**：`browser.open(opts?: BrowserOpenOpts): BrowserPageInfo` — [BrowserOpenOpts](types-reference.md#browseropenopts)、[BrowserPageInfo](types-reference.md#browserpageinfo)
- **能力要求**：`net.browser` · **执行方式**：阻塞

打开一个隔离的原生 Playwright 页面句柄（与 Linux `shell.run` 内运行 Playwright 不同），可选直接打开 `opts.url`。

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

- **签名**：`browser.goto(handle: string, url: string, opts?: BrowserGotoOpts): BrowserGotoResult` — [BrowserGotoOpts](types-reference.md#browsergotoopts)、[BrowserGotoResult](types-reference.md#browsergotoresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

将已打开的页面句柄导航到 `url` 并按 `wait_until` 等待加载条件。

```ts
// af-prelude-version: 2
function visitDocs(handle: string): string {
  const res = browser.goto(handle, "https://example.com/docs", { wait_until: "load" });
  return res.title || res.url;
}
```

### `browser.click`

- **签名**：`browser.click(handle: string, selector: string, opts?: BrowserClickOpts): BrowserOKResult` — [BrowserClickOpts](types-reference.md#browserclickopts)、[BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

点击当前页面句柄中匹配 `selector` 的元素。

```ts
// af-prelude-version: 2
function submitLogin(handle: string): boolean {
  return browser.click(handle, "button[type='submit']", { click_count: 1 }).ok;
}
```

### `browser.fill`

- **签名**：`browser.fill(handle: string, selector: string, value: string, opts?: BrowserActionOpts): BrowserOKResult` — [BrowserActionOpts](types-reference.md#browseractionopts)、[BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

清空匹配 `selector` 的输入框或文本域并填入 `value`。

```ts
// af-prelude-version: 2
function fillQuery(handle: string, q: string): boolean {
  return browser.fill(handle, "input[name='q']", q, { timeout_ms: 5000 }).ok;
}
```

### `browser.type`

- **签名**：`browser.type(handle: string, selector: string, text: string, opts?: BrowserTypeOpts): BrowserOKResult` — [BrowserTypeOpts](types-reference.md#browsertypeopts)、[BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

按字符向 `selector` 输入 `text`，可选配置按键间隔 `delay_ms`。

```ts
// af-prelude-version: 2
function typeCode(handle: string, code: string): boolean {
  return browser.type(handle, "#otp", code, { delay_ms: 25 }).ok;
}
```

### `browser.press`

- **签名**：`browser.press(handle: string, selector: string, key: string, opts?: BrowserActionOpts): BrowserOKResult` — [BrowserActionOpts](types-reference.md#browseractionopts)、[BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

向匹配 `selector` 的元素发送键盘按键（例如 `"Enter"` 或 `"Escape"`）。

```ts
// af-prelude-version: 2
function pressEnter(handle: string): boolean {
  return browser.press(handle, "input[name='q']", "Enter").ok;
}
```

### `browser.wait_for`

- **签名**：`browser.wait_for(handle: string, selector: string, opts?: BrowserWaitOpts): BrowserOKResult` — [BrowserWaitOpts](types-reference.md#browserwaitopts)、[BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

等待 `selector` 达到指定的 `opts.state` 状态（`"visible"`、`"hidden"`、`"attached"` 或 `"detached"`）。

```ts
// af-prelude-version: 2
function waitForResults(handle: string): boolean {
  return browser.wait_for(handle, ".results-list", { state: "visible", timeout_ms: 10000 }).ok;
}
```

### `browser.content`

- **签名**：`browser.content(handle: string, opts?: BrowserContentOpts): BrowserContentResult` — [BrowserContentOpts](types-reference.md#browsercontentopts)、[BrowserContentResult](types-reference.md#browsercontentresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

以 `"text"`、`"html"`、`"markdown"` 或 `"links"` 模式提取页面内容（非 `links` 模式可通过 `save_to` 存入会话暂存区）。

```ts
// af-prelude-version: 2
function extractMarkdown(handle: string): string {
  const res = browser.content(handle, { mode: "markdown", max_chars: 16000 });
  return res.markdown || "";
}
```

### `browser.screenshot`

- **签名**：`browser.screenshot(handle: string, opts?: BrowserScreenshotOpts): BrowserScreenshotResult` — [BrowserScreenshotOpts](types-reference.md#browserscreenshotopts)、[BrowserScreenshotResult](types-reference.md#browserscreenshotresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

截取 PNG 或 JPEG 截图（启用 `files` 时自动保存到会话暂存区，也可按需返回 `data_base64`）。

```ts
// af-prelude-version: 2
function capturePage(handle: string): string | undefined {
  const shot = browser.screenshot(handle, { full_page: true, format: "png", save_to: "page.png" });
  return shot.handle;
}
```

### `browser.eval`

- **签名**：`browser.eval<TResult = unknown>(handle: string, expression: string, arg?: unknown): { ok: boolean; value: TResult }`
- **能力要求**：`net.browser` · **执行方式**：阻塞

在浏览器页面上下文中执行 JS 表达式，并可传入可 JSON 序列化的 `arg` 参数，返回 `{ ok: boolean, value: TResult }`。

```ts
// af-prelude-version: 2
function readPageHeading(handle: string): string {
  const res = browser.eval<string>(handle, "document.querySelector('h1')?.textContent || ''");
  return res.value;
}
```

### `browser.close`

- **签名**：`browser.close(handle: string): BrowserOKResult` — [BrowserOKResult](types-reference.md#browserokresult)
- **能力要求**：`net.browser` · **执行方式**：阻塞

关闭已打开的浏览器页面句柄并释放上下文资源。

```ts
// af-prelude-version: 2
function closePage(handle: string): void {
  browser.close(handle);
}
```

## `files`

### `files.put`

- **签名**：`files.put(project: string, path: string, content: FilePutContent, opts?: FilePutOpts): FileEntryResult` — [FilePutContent](types-reference.md#fileputcontent)、[FilePutOpts](types-reference.md#fileputopts)、[FileEntryResult](types-reference.md#fileentryresult)
- **能力要求**：`files` · **执行方式**：阻塞

将非空 UTF-8 文本（空字符串 `""` 会被拒绝）、base64 `data` 或已有 blob `handle` 写入 `project` 工作树中的 `path`。

```ts
// af-prelude-version: 2
function saveConfig(project: string): FileEntry {
  const res = files.put(project, "config.json", json.encode({ env: "prod" }), { mime: "application/json" });
  return res.entry;
}
```

### `files.meta`

- **签名**：`files.meta(project: string, path: string): FileEntryResult` — [FileEntryResult](types-reference.md#fileentryresult)
- **能力要求**：`files` · **执行方式**：阻塞

读取文件元数据（`size`、`mime`、`handle`、`revision`、`ts`），而不把文件内容读入 VM。

```ts
// af-prelude-version: 2
function getRevision(project: string, path: string): number {
  return files.meta(project, path).entry.revision;
}
```

### `files.read`

- **签名**：`files.read(project: string, path: string, opts?: FileReadOpts): FileReadResult` — [FileReadOpts](types-reference.md#filereadopts)、[FileReadResult](types-reference.md#filereadresult)
- **能力要求**：`files` · **执行方式**：阻塞

按边界读取 UTF-8 文本及行元数据（`start_line`、`end_line`、`total_lines`、`truncated`）和 `entry`。

```ts
// af-prelude-version: 2
function readHead(project: string, path: string): string {
  const res = files.read(project, path, { start_line: 1, limit: 50 });
  return res.content;
}
```

### `files.grep`

- **签名**：`files.grep(project: string, pattern: string, opts?: FileGrepOpts): FileGrepResult` — [FileGrepOpts](types-reference.md#filegrepopts)、[FileGrepResult](types-reference.md#filegrepresult)
- **能力要求**：`files` · **执行方式**：阻塞

在项目文件中检索文本或正则表达式，返回匹配行及可选上下文行。

```ts
// af-prelude-version: 2
function findTodos(project: string): FileGrepMatch[] {
  const res = files.grep(project, "TODO", { prefix: "src/", max_matches: 20 });
  return res.matches;
}
```

### `files.patch`

- **签名**：`files.patch(project: string, path: string, patch: FilePatchInput, opts?: FilePatchOpts): FilePatchResult` — [FilePatchInput](types-reference.md#filepatchinput)、[FilePatchOpts](types-reference.md#filepatchopts)、[FilePatchResult](types-reference.md#filepatchresult)
- **能力要求**：`files` · **执行方式**：阻塞

对项目文件执行精确查找替换编辑，并可选通过 `expected_revision` 进行 CAS 并发校验。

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

- **签名**：`files.list(project: string, prefix?: string): FileListResult` — [FileListResult](types-reference.md#filelistresult)
- **能力要求**：`files` · **执行方式**：阻塞

列出 `project` 中匹配可选路径前缀 `prefix` 的文件条目。

```ts
// af-prelude-version: 2
function listSources(project: string): FileEntry[] {
  return files.list(project, "src/").entries;
}
```

### `files.projects`

- **签名**：`files.projects(): string[]`
- **能力要求**：`files` · **执行方式**：阻塞

返回当前调用方作用域内可见的项目名称列表。

```ts
// af-prelude-version: 2
function listMyProjects(): string[] {
  return files.projects();
}
```

### `files.delete`

- **签名**：`files.delete(project: string, path: string): { ok: boolean }`
- **能力要求**：`files` · **执行方式**：阻塞

从 `project` 的工作树中删除 `path`，并返回 `{ ok: boolean }`。

```ts
// af-prelude-version: 2
function removeTempFile(project: string): boolean {
  return files.delete(project, "tmp/scratch.txt").ok;
}
```

### `files.commit`

- **签名**：`files.commit(project: string, opts?: FileCommitOpts): FileCommitResult` — [FileCommitOpts](types-reference.md#filecommitopts)、[FileCommitResult](types-reference.md#filecommitresult)
- **能力要求**：`files` · **执行方式**：阻塞

为 `project` 当前工作树创建不可变的版本快照提交（区别于 `shell.run` 对工作树的自动写回）。

```ts
// af-prelude-version: 2
function snapshotRelease(project: string): string {
  const res = files.commit(project, { ref: "main", message: "release v1.0.1" });
  return res.commit.id;
}
```

### `files.checkout`

- **签名**：`files.checkout(project: string, ref: string): FileCheckoutResult` — [FileCheckoutResult](types-reference.md#filecheckoutresult)
- **能力要求**：`files` · **执行方式**：阻塞

只读解析指定引用或提交 ID 为 `FileManifest`（`{ commit, files }`），并授予对应的 blob 句柄，不会修改 `project` 的当前工作树。

```ts
// af-prelude-version: 2
function inspectMain(project: string): FileEntry[] {
  return files.checkout(project, "main").manifest.files;
}
```

## `files.scratch`

### `files.scratch.put`

- **签名**：`files.scratch.put(name: string, content: FilePutContent, opts?: FilePutOpts): FileEntryResult` — [FilePutContent](types-reference.md#fileputcontent)、[FilePutOpts](types-reference.md#fileputopts)、[FileEntryResult](types-reference.md#fileentryresult)
- **能力要求**：`files` · **执行方式**：阻塞

写入会话级暂存文件（仅限当前会话可见，不会提交到项目树；空字符串 `""` 文本会被拒绝）。

```ts
// af-prelude-version: 2
function writeScratchNote(text: string): string {
  return files.scratch.put("notes.md", text, { mime: "text/markdown" }).entry.handle;
}
```

### `files.scratch.meta`

- **签名**：`files.scratch.meta(name: string): FileEntryResult` — [FileEntryResult](types-reference.md#fileentryresult)
- **能力要求**：`files` · **执行方式**：阻塞

读取会话暂存文件的元数据与 blob 句柄，而不加载内容。

```ts
// af-prelude-version: 2
function scratchSize(name: string): number {
  return files.scratch.meta(name).entry.size;
}
```

### `files.scratch.read`

- **签名**：`files.scratch.read(name: string, opts?: FileReadOpts): FileReadResult` — [FileReadOpts](types-reference.md#filereadopts)、[FileReadResult](types-reference.md#filereadresult)
- **能力要求**：`files` · **执行方式**：阻塞

从会话暂存文件读取有界 UTF-8 文本与行元数据。

```ts
// af-prelude-version: 2
function readScratch(name: string): string {
  return files.scratch.read(name, { start_line: 1, limit: 100 }).content;
}
```

### `files.scratch.grep`

- **签名**：`files.scratch.grep(pattern: string, opts?: FileGrepOpts): FileGrepResult` — [FileGrepOpts](types-reference.md#filegrepopts)、[FileGrepResult](types-reference.md#filegrepresult)
- **能力要求**：`files` · **执行方式**：阻塞

在当前会话的所有暂存文件中检索文本或正则表达式。

```ts
// af-prelude-version: 2
function searchScratch(pattern: string): FileGrepMatch[] {
  return files.scratch.grep(pattern, { ignore_case: true }).matches;
}
```

### `files.scratch.patch`

- **签名**：`files.scratch.patch(name: string, patch: FilePatchInput, opts?: FilePatchOpts): FilePatchResult` — [FilePatchInput](types-reference.md#filepatchinput)、[FilePatchOpts](types-reference.md#filepatchopts)、[FilePatchResult](types-reference.md#filepatchresult)
- **能力要求**：`files` · **执行方式**：阻塞

对会话暂存文件执行精确查找替换，可选 `expected_revision` 校验。

```ts
// af-prelude-version: 2
function updateScratch(name: string): number {
  return files.scratch.patch(name, { old_text: "DRAFT", new_text: "FINAL" }).entry.revision;
}
```

### `files.scratch.list`

- **签名**：`files.scratch.list(): FileListResult` — [FileListResult](types-reference.md#filelistresult)
- **能力要求**：`files` · **执行方式**：阻塞

列出属于当前会话的所有暂存文件。

```ts
// af-prelude-version: 2
function listScratchNames(): string[] {
  return files.scratch.list().entries.map((e) => e.path);
}
```

## `user`

### `user.current`

- **签名**：`user.current(): UserCurrent` — [UserCurrent](types-reference.md#usercurrent)
- **能力要求**：`users` · **执行方式**：阻塞

返回当前轮次的用户资料（`{ registered: true, id, display_name, identities }`）或 `{ registered: false }`。

```ts
// af-prelude-version: 2
function greetingName(): string {
  const u = user.current();
  return u.registered && u.display_name ? u.display_name : "there";
}
```

### `user.usage`

- **签名**：`user.usage(): UserUsage` — [UserUsage](types-reference.md#userusage)
- **能力要求**：`users` · **执行方式**：阻塞

返回当前轮次用户的 token 用量、调用次数与配额余量，未注册时返回 `{ registered: false }`。

```ts
// af-prelude-version: 2
function remainingTokens(): number | undefined {
  const u = user.usage();
  return u.registered ? u.remaining : undefined;
}
```

### `user.has_credential`

- **签名**：`user.has_credential(service: string): UserHasCredentialResult` — [UserHasCredentialResult](types-reference.md#userhascredentialresult)
- **能力要求**：`users` · **执行方式**：阻塞

检查当前用户是否已为 `service` 保存用户级凭据，但绝不暴露凭据明文。

```ts
// af-prelude-version: 2
function hasGitHubToken(): boolean {
  return user.has_credential("github").present;
}
```

### `user.get`

- **签名**：`user.get(id: string): UserProfile` — [UserProfile](types-reference.md#userprofile)
- **能力要求**：`users`（仅限维护来源） · **执行方式**：阻塞

按 UUID 读取用户资料。仅允许在系统或调度器维护轮次中调用。

```ts
// af-prelude-version: 2
function lookupUserDisplay(uuid: string): string {
  const p = user.get(uuid);
  return p.display_name || p.id;
}
```

### `user.list`

- **签名**：`user.list(): UserProfile[] | null` — [UserProfile](types-reference.md#userprofile)
- **能力要求**：`users`（仅限维护来源） · **执行方式**：阻塞

列出已注册的用户资料。仅允许在系统或调度器维护轮次中调用。

```ts
// af-prelude-version: 2
function countRegisteredUsers(): number {
  return (user.list() || []).length;
}
```

## `runtime`

### `runtime.triggers`

- **签名**：`runtime.triggers(): RuntimeTriggersResult` — [RuntimeTriggersResult](types-reference.md#runtimetriggersresult)
- **能力要求**：无 · **执行方式**：内联

返回部署启动时快照的 `triggers` 声明（在智能体循环和 `gateway.route` 路由脚本中均可用）。

```ts
// af-prelude-version: 2
function listCronTriggers(): TriggerSpec[] {
  return runtime.triggers().triggers.filter((tr) => tr.kind === "cron");
}
```

## `credential`

### `credential.get`

- **签名**：`credential.get(name: string): CredentialResult` — [CredentialResult](types-reference.md#credentialresult)
- **能力要求**：智能体 `credentials` 白名单 · **执行方式**：阻塞

读取智能体 `credentials` 白名单中显式授权的引擎级凭据。只要脚本不需要明文密钥，优先使用 `http.request` 或 `mail.*` 上的宿主注入 `auth: { service }`。

```ts
// af-prelude-version: 2
function readApiKey(): string {
  return credential.get("external_api_key").value;
}
```

## `json`

### `json.encode`

- **签名**：`json.encode(value: unknown): string`
- **能力要求**：无 · **执行方式**：纯 JS

将 JS 值序列化为 JSON 字符串。当 `JSON.stringify` 会返回 `undefined`（例如函数或 `undefined`）时抛出 `TypeError`。

```ts
// af-prelude-version: 2
function formatPayload(data: Record<string, unknown>): string {
  return json.encode(data);
}
```

### `json.decode`

- **签名**：`json.decode<T = unknown>(text: string): T`
- **能力要求**：无 · **执行方式**：纯 JS

将 JSON 文本解析为 JS 值。非字符串输入抛出 `TypeError`，格式错误的 JSON 抛出 `SyntaxError`。

```ts
// af-prelude-version: 2
function parseConfig(raw: string): { enabled: boolean } {
  return json.decode<{ enabled: boolean }>(raw);
}
```

## `af`

### `af.version`

- **签名**：`af.version: 2`
- **能力要求**：无 · **执行方式**：常量

只读的 Prelude 版本号（`2`）。可用于共享支持块中的运行时断言。

```ts
// af-prelude-version: 2
function assertPreludeV2(): void {
  if (af.version !== 2) {
    throw new Error("Expected Prelude v2");
  }
}
```

### `af.op`

- **签名**：`af.op<T = unknown>(req: { type: string; [key: string]: unknown }): T`
- **能力要求**：随操作而定 · **执行方式**：底层宿主桥

高层 Prelude 命名空间之下的底层 Go 宿主操作桥（`req` 必须包含 `{ type: string, ... }`）。会让出给 Go，当响应 `ok` 为 false 时将宿主错误解包并抛出 `Error`。除调用自定义或内部操作外，优先使用带类型的命名空间方法。

```ts
// af-prelude-version: 2
function pingHostInfo(): AgentInfo {
  return af.op<AgentInfo>({ type: "agent.info" });
}
```

## 路由器全局接口

以下全局对象仅在 `gateway.route` 路由脚本中可用（[RouterGlobals](types-reference.md#routerglobals)），在智能体循环中不可用。

### `router.state.get`

- **签名**：`router.state.get<T = unknown>(key: string): T | null` — [RouterState](types-reference.md#routerstate)
- **能力要求**：无 · **执行方式**：仅限路由器

读取部署级持久路由状态键（不存在时返回 `null`）。

```ts
// af-prelude-version: 2
function lastRoutedAgent(chatKey: string): string | null {
  return router.state.get<string>("route:" + chatKey);
}
```

### `router.state.set`

- **签名**：`router.state.set(key: string, value: unknown, opts?: { ttl_seconds?: number }): boolean` — [RouterState](types-reference.md#routerstate)
- **能力要求**：无 · **执行方式**：仅限路由器

写入可 JSON 编码的路由状态值（键最多 128 字符，值上限 64 KiB；拒绝 `null` 与 `undefined`；`opts.ttl_seconds` 默认 30 天，`0` 表示永不过期，负数报错）。

```ts
// af-prelude-version: 2
function rememberRoute(chatKey: string, agentName: string): boolean {
  return router.state.set("route:" + chatKey, agentName, { ttl_seconds: 86400 });
}
```

### `router.state.delete`

- **签名**：`router.state.delete(key: string): boolean` — [RouterState](types-reference.md#routerstate)
- **能力要求**：无 · **执行方式**：仅限路由器

从持久路由状态存储中删除指定键。

```ts
// af-prelude-version: 2
function resetRoute(chatKey: string): boolean {
  return router.state.delete("route:" + chatKey);
}
```

### `router.state.list`

- **签名**：`router.state.list(prefix?: string): Record<string, unknown>` — [RouterState](types-reference.md#routerstate)
- **能力要求**：无 · **执行方式**：仅限路由器

列出匹配可选前缀 `prefix` 的所有路由状态键值。

```ts
// af-prelude-version: 2
function allChatRoutes(): Record<string, unknown> {
  return router.state.list("route:");
}
```

### `router: session.inbox & deliver`

- **签名**：`session.inbox(): RouterInboxItem` 与 `af.op({ type: "deliver", ... }: RouterDeliverOp)` — [RouterInboxItem](types-reference.md#routerinboxitem)、[RouterDeliverOp](types-reference.md#routerdeliverop)
- **能力要求**：无 · **执行方式**：仅限路由器

在 `gateway.route` 处理循环中，`session.inbox()` 返回 `{ agent, message }`，`af.op({ type: "deliver", agent, key, message, kind?, identity_group? })` 将消息投递到目标会话键（`kind: "ephemeral"` 创建单轮会话，且不能与 `identity_group` 同时使用）。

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

## 支持块钩子

支持块（`support:` / `plugin:`）运行在智能体 VM 内，可定义或覆写以下全局钩子函数。

### `token_budget`

- **签名**：`token_budget(messages: ChatMessage[], budget?: number): ChatMessage[]` — [ChatMessage](types-reference.md#chatmessage)
- **能力要求**：无 · **执行方式**：支持块辅助函数

内置支持块辅助函数（`plugin:token_budget`），将对话历史裁剪至 `budget` 个 token 以内（默认 `6000`）。

```ts
// af-prelude-version: 2
function trimHistory(history: ChatMessage[]): ChatMessage[] {
  const budget = agent.info().history_budget;
  return token_budget(history, budget);
}
```

### `memory_routing_table`

- **签名**：`memory_routing_table(record?: MemoryRecord | null): MemoryRouteTarget[]` — [MemoryRecord](types-reference.md#memoryrecord)、[MemoryRouteTarget](types-reference.md#memoryroutetarget)
- **能力要求**：无 · **执行方式**：支持块钩子（`plugin:routing_table`）

将传给 `memory.write()` 的 `MemoryRecord` 映射为一个或多个具体的 `{ store, key, value, ttl? }` 写入目标。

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

- **签名**：`memory_recall_handler(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery)、[MemoryRecallOpts](types-reference.md#memoryrecallopts)、[StoreRecord](types-reference.md#storerecord)
- **能力要求**：`memory` · **执行方式**：支持块钩子（`plugin:recency`）

使用近期/文本召回方案时由 `memory.recall()` 调用的默认召回处理函数。

```ts
// af-prelude-version: 2
function memory_recall_handler(query?: MemoryRecallQuery | null): StoreRecord[] {
  const q = query || {};
  return store.query(q.store, { kind: q.kind || "text", text: q.text || q.q || "", k: q.k || 8 }).records || [];
}
```

### `memory_semantic_recall_handler`

- **签名**：`memory_semantic_recall_handler(query?: MemoryRecallQuery | null, opts?: MemoryRecallOpts | null): StoreRecord[]` — [MemoryRecallQuery](types-reference.md#memoryrecallquery)、[MemoryRecallOpts](types-reference.md#memoryrecallopts)、[StoreRecord](types-reference.md#storerecord)
- **能力要求**：`memory` + `llm.chat` · **执行方式**：支持块钩子（`plugin:semantic`）

语义记忆方案中由 `memory.recall()` 调用的嵌入检索与可选重排序处理函数。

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
