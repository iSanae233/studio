# 会话生命周期

每段对话都有自己的会话，循环一次处理一条消息。决定要保存什么时，想想如果运行时重新调用 `loop()`，处理下一条消息还需要哪些数据。想先运行一个示例，请看[编写循环](loops.md)。

## 执行模型

Sandclave 去除 TypeScript 类型标注，通过 wazero 在 QuickJS-NG 中运行代码。每个活跃会话都有独立的虚拟机。对脚本来说，`llm.chat` 这样的宿主调用是同步的。Go 处理操作时，虚拟机可以挂起等待，不占用操作系统线程。其他会话可以继续工作。

### 挂起点与重启

`session.inbox()` 会等待下一条消息。标准循环已经做了这一步，无需轮询或定时休眠。运行时可以卸载空闲的虚拟机，等新消息到达时再启动一个。

| 事件 | 对代码的影响 |
| --- | --- |
| `loop()` 返回 | 运行时再次启动循环。要结束会话请用 `session.exit()`。 |
| `session.skip(reason)` | 本轮结束且不回复。追踪中会出现 `turn.skip`。 |
| 未捕获的错误 | 循环按 1 到 60 秒的退避时间重启。60 秒内崩溃五次后暂停 60 秒，热重载可以提前恢复。 |
| 空闲卸载、重载或故障转移 | 局部变量和调用栈可能丢失。请主动保存进度。 |

空闲超时设置见 `runtime.sessions.idle_unload`。各调用的执行方式见[操作](ops-reference.md)，异常处理示例见[循环示例](loop-recipes.md#catch-failures-per-turn)。

### 热重载

循环、包内文件或指令的有效修改会在安全挂起点生效。当前轮次仍用旧定义完成。编译失败时继续使用原版本。重载后虚拟机会从头执行，请从[会话状态](#sessionstate)或已配置的存储恢复待处理任务。

### 一次一个操作

每个会话跑一个单线程的 QuickJS-NG 运行时，由会话 actor 一次驱动一个操作（没有 `setTimeout` / `setInterval` 事件循环）。辅助函数和 `tool.def` 的处理器被调用时就在同一个 VM goroutine 上同步执行，可以依次调用宿主操作，做完后正常交回控制权。

## 消息

`session.inbox()` 返回这样的对象：

```ts
{
  id: "msg-...",                 // 稳定的消息 ID（审计记录以它关联）
  type: "user",                  // user | agent | timer | shell.result | cron | confirm.decision | boot | system
  from: "webhook:alice",         // 由核心标记的发送者
  to?: "agent:planner",          // 可选目标地址
  text: "hello",                 // 渠道文本；可能为空
  channel: "webhook",            // 来源渠道（timer/cron/boot 消息没有）
  reply_to: "...",               // 回复时使用的渠道特定接收方
  origin_owner?: "...",          // 中继轮次的发起会话键
  ts: 1730000000,                // Unix 秒
  payload: { ... },              // op 特定的数据（见下文）
  attachments: [ ... ],          // MediaPart 描述符（{ type, text?, mime?, handle?, url?, data?, name?, size? }）
  provenance: {                  // 由核心标记；循环永远无法控制
    kind: "channel",             // channel | agent | timer | shell | scheduler | system | studio
                                 // timer = 一次 session.scheduler.* 触发，范围限于
                                 // 设置它的租户；scheduler = 引擎触发器，
                                 // 也是唯一的维护类定时器来源
    principal: "webhook:alice",
    parent: "...",               // 父会话 ID（agent 消息）
    request_id: "...",           // 关联 ID（agent.request / agent.reply）
    user_uuid: "u_...",          // 本轮次代表的租户（string；未关联时省略或为 ""）
    membership_uuid: "...",      // 群组上下文（经过校验时才有）
  },
}
```

### 消息类型

| `type` | 来自哪里 | `payload` |
|---|---|---|
| `user` | 某个渠道，或 Studio 调试台 | 渠道相关（`chat_id`、`chat_type`、`chat_title`、`mentioned`、`is_reply_to_bot`、`reply_to_text`、`message_thread_id`、`text`、`openai.chat` 字段等） |
| `agent` | `agent.send` / `agent.request` / `agent.spawn` 流量 | 发送方的 payload 对象 |
| `timer` | `scheduler.every/after/cron` | `{ timer_id: "..." }` |
| `shell.result` | 一个 `shell.start` 作业结束 | 完整 `SandboxJob`：`{ ok, id, state, project, command, started_at, ended_at?, stdout, stderr, exit_code, timed_out, truncated, duration_ms, error?, changed?, deleted?, conflicts?, skipped? }` |
| `cron` | 引擎的 `every:` / `cron:` 触发器 | 触发器的 `payload:` 原样复制 |
| `boot` | supervisor 为 `persistent: true` 的智能体发出 | 无 |
| `system` | 引擎生命周期消息（例如 `agent.died`） | 事件相关 |

`timer`、`shell.result`、`cron` 和 `boot` 轮次**没有渠道**。`session.send` 只回复活跃的入站消息，否则会以 `no active message to reply to` 失败；有真实接收方时用 `session.push(channel, reply_to, text)`（能力 `channel.push`）或 `session.push_user(uuid, text)`，否则就把状态留到下一个用户轮次。

### 身份来自来源信息

身份从 `msg.provenance` 读，绝不从 `msg.payload` 读：

- `user_uuid` 是本轮所服务的一方。没有任何东西给消息盖章时**不存在**，消息不属于任何租户时**为空**。
- `membership_uuid` 在路由器提议了群组、且引擎校验了发送者成员关系时设置。
- 委派跳转会带上发送方的租户；由引擎盖章，`payload.user_uuid` 无论谁写的都被忽略。

循环没法靠往 payload 里塞 UUID 来扩大租户范围。

### 附件

渠道吃进媒体时，消息会带一些小的描述符：

```ts
{
  type: "image", mime: "image/png",
  handle: "media:<sha256>", name: "photo.png",
}
```

把它们原样转进 `llm.chat`（`parts: msg.attachments`）或 `session.send`（`{ attachments: msg.attachments }`）。原始字节永远不进 JS VM；运行时在提供商/渠道边界解析句柄。

### 发送

```ts
session.send(text);                              // 回复当前活跃的消息
session.send(text, { attachments: parts });      // 附带媒体
session.push(channel, reply_to, text);           // 主动出站；能力 channel.push
session.push_user(uuid, text);                   // 按身份 uuid 发送；能力 channel.push
```

`session.send` 和 `session.push` 都会经过由核心掌管的出站安全链和审计日志；循环绕不过其中任何一个。`session.push_user` 需要身份层和一个裸 UUID（prelude 会补上 `user:`）。

## 状态与持久化

根据作用域和保存期限选择存储方式。热重载会替换虚拟机。重启后能否恢复数据取决于所配置的后端。区域部署还需要共享存储和会话所有权管理。

| 机制 | 作用域 | 适用场景 |
| --- | --- | --- |
| JS 变量 | 当前虚拟机 | 本轮临时值 |
| `session.state` | 单个会话 | 游标、计数器、计时器 ID |
| [记忆](memory.md) | 配置的方案和用户范围 | 对话历史和事实 |
| `store.*` | 带作用域的表 | 按键查找的记录和向量数据 |
| [项目文件](shell-jobs.md) | 项目工作树 | 文档与快照 |
| `files.scratch.*` | 单个会话，有过期时间 | 临时文件 |

### `session.state`

一个会话专属的小型持久键值存储。需要 `session.state` 能力（不在默认集合里）。

```ts
session.state.set(key, value);   // value 可以是任何可 JSON 编码的 JS 值
session.state.get(key);          // 从未设置时为 null/undefined
session.state.delete(key);
session.state.list();            // { [key]: value }
```

限制：键最长 128 个字符，可含字母、数字和 `. _ - :`；值上限 64 KiB；每会话 256 个键。它适合放计时器 ID、游标或步数 —— 不适合放对话历史。

### 记忆

`memory.write` 把记录按方案的写入链（默认 `plugin:routing_table`）送进已声明的存储区。`memory.recall` 分派到方案的召回处理器（默认 `plugin:recency`，或 `plugin:semantic`）。

```ts
// 一条标准轮次记录：默认链会把它路由到 "dialogue" 存储区。
memory.turns.save({
  id: msg.id,
  messages: [
    { role: "user", content: msg.text },
    { role: "assistant", content: reply.text },
  ],
});

// 一条事实：路由到 "facts" 存储区（顶层 `text` 会触发自动嵌入）。
memory.write({ type: "fact", key: "name:" + msg.from, text: "..." });

// 显式指定目标时会绕过路由表。
memory.write({ targets: [{ store: "dialogue", key: "custom:" + msg.id, value: "..." }] });
```

`memory.recall` 返回记录的**列表**，每条是 `{ key, value, meta }` —— 不是 `{ records }` 包装。查询形状取决于处理器：

| 处理器 | 查询 |
|---|---|
| `plugin:recency`（默认） | `{ store?, kind: "all" \| "prefix" \| "text" \| "time", prefix?, text?, k?, from?, to? }` |
| `plugin:semantic` | `{ text, store?, k? }`（方案上需要有 `embed_model`） |

不带 `store` 时，按时间召回读 `dialogue`，所以要在 `facts` 上做全文检索就得指明存储区（`{ kind: "text", store: "facts", text: "...", k: 5 }`）。时间窗是 `kind: "time"` 加 RFC3339 的 `from` 和 `to`。召回返回处理器给什么就是什么；按时间和语义都返回记录列表。方案、存储区和隔离详见[记忆](memory.md)指南。

### 原始存储

`store.*` 是更底层的表 API，受 `memory` 能力门控，作用域由引擎决定（私有存储按用户给行分键，外加 service 行和升级前的行；绑定池的存储由租户授权治理）。

```ts
store.put("table", "key", value, { ttl: 3600, vector: [...] });
store.get("table", "key");                 // { value, found }
store.query("table", { kind: "all" });     // { records: [{ key, value, meta }, ...] }
store.delete("table", "key");
```

查询种类：`all`、`prefix`（`prefix: "..."`）、`text`（`text: "...", k: n`）、`vector`（`vector: [...], k: n`）、`time_range`（`from`、`to` 为 RFC3339）。后端必须支持该种类：声明了 `requires: ["vector"]`（或 `["text_search"]`）的存储区，后端不支持时启动就失败。给不支持 `vector` 特性的后端传向量是明确报错，绝不静默返回空结果。

### 文件

用户范围的文件存储（`files` 能力）存放项目树，带引擎原生的快照版本管理。字节留在引擎侧；`put` 接受文本或 base64，`meta` 返回元数据和句柄，`read` 返回有界 UTF-8 文本（另可通过 `grep` 与 `patch` 搜索及精确修改）。

```ts
files.put("notes", "inbox/1.md", msg.text);
files.list("notes", "inbox/");
files.commit("notes", { ref: "main", message: "note " + msg.id });
files.checkout("notes", "main");
```

临时文件按会话隔离并带 TTL：

```ts
files.scratch.put("page.html", body);
files.scratch.read("page.html");
files.scratch.list();
```

## 能力

能力在运行时门控脚本面。被拒绝的操作会抛出一个明确的 `Error`，点名操作、智能体和缺失的能力 —— 不会变成莫名其妙的 undefined 属性错误。

| 能力 | 门控 |
|---|---|
| `llm.chat` | `llm.chat`、`llm.stream`、`llm.forward`、`llm.decide`、`llm.embed`、`llm.rerank`、`openai.request` |
| `memory` | `memory.*`、`store.*` |
| `tools` | `tools.list`、`tools.run`（声明的工具遵循可见性规则） |
| `agent.send` | `agent.send`（`agent.reply` 由请求归属授权，`agent.list` 按联系范围且不受门控） |
| `agent.request` | `agent.request` |
| `agent.spawn` | `agent.spawn` |
| `net.http` | `http.request`、`http.get`、`http.post` |
| `os.env` | `os.env`（托管/虚拟单元模式下禁用） |
| `net.search` | `search.engines`、`search.web` |
| `net.browser` | `browser.*` |
| `net.mail` | `mail.*` |
| `shell.exec` | `shell.*` |
| `net.ssh` | `ssh.*` |
| `files` | `files.*` |
| `scheduler` | `scheduler.*` |
| `session.state` | `session.state.*` |
| `users` | `user.current`、`user.usage`、`user.has_credential`、`user.get`、`user.list` |
| `channel.push` | `session.push`、`session.push_user` |

智能体不写 `capabilities` 时的默认值：`llm.chat`、`memory`、`tools`、`agent.send`、`net.http`、`users`。`net.search`、`net.browser`、`net.mail`、`shell.exec`、`net.ssh`、`files`、`session.state`、`scheduler`、`channel.push`、`os.env`、`agent.request` 和 `agent.spawn` 必须显式声明。

不受此表门控的：

- `runtime.triggers()` —— 只读的部署数据；
- `credential.get(name)` —— 不受门控，但按智能体白名单（`credentials: [...]`）；每次访问都记日志并计数。

`plugins.allow_capabilities` 是部署上限：智能体不能声明超出它的能力，派生出的子会话拿到父会话与模板的交集，`plugins.enforce_capabilities: false` 则为旧配置恢复「只声明」的行为。别依赖它。

## 校验入口文件

每个循环、支持片段和路由处理器都要在开头的注释里声明 `// af-prelude-version: 2`。通过 `af.version` 或 `GET /admin/api/studio/catalog` 查看当前版本。缺少声明或版本不匹配都会导致加载失败。

`POST /admin/api/studio/agents/validate` 会检查版本并编译脚本，不会应用更改。Go 代码可用 `vm.CompileCheck` 检查编译。接着[测试草稿](testing.md)来覆盖各分支，并在开发运行时上验证实际权限。

## 支持片段、覆写与路由处理器

### 支持片段

四个内置实现在循环**之前**求值进每个会话状态：`token_budget`、`routing_table`、`recency`、`semantic`。它们定义循环可以调用的全局：

| 片段 | 全局 | 使用方 |
|---|---|---|
| `plugin:token_budget` | `token_budget(messages, budget)` | 你的循环 |
| `plugin:routing_table` | `memory_routing_table(record)` | `memory.write` |
| `plugin:recency` | `memory_recall_handler(query, opts)` | `memory.recall` |
| `plugin:semantic` | `memory_semantic_recall_handler(query, opts)` | `memory.recall` |

要替换其中一个，就在 `plugins.dir` 里放一个同名文件（例如 `plugins/recency.ts`）。它会在整个部署范围内覆写内置实现；覆写文件受监听，且每次会话启动时加载，所以编辑后无需重启进程即可生效。覆写同样受版本门禁。

### 路由处理器

`gateway.route`（默认 `plugin:per_chat`）是另一个面：一组分片的 QuickJS-NG 路由工作器 VM 池（`gateway.router_workers`，默认 4），位于任何会话之外。它的 `loop()` 接收 `{ message: Message, agent: "..." }` 项，决定消息去哪：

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

`deliver` 接受 `{ type: "deliver", agent, key, message, identity_group?, kind? }`。不给 `kind` 时，消息进入 `key` 对应的对话会话，首次消息时创建并一直保留。`kind: "ephemeral"` 给消息一个属于自己的会话，只服务一轮就消失：不占租约、不写收件箱行、ID 永不回收，所以它是无状态流量的正确选择。给它一个每次请求都唯一的键；内置处理器为 [OpenAI 兼容渠道](openai-api.md)就是这么做的：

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

未知的 `kind` 会被拒绝，消息不会投递；ephemeral 投递也不能携带 `identity_group`。像上面示例给聊天渠道那样用 `msg.from` 给这类请求分键，在共享密钥的渠道上是个错误：所有调用方都是同一个发送者，于是会共用一个会话。拿了消息却在取下一条之前没投递的处理器，等于把它丢了；正在等这个请求的渠道（OpenAI 兼容渠道）会立刻回 503。

路由处理器只能调 `inbox`、`deliver`、`router.state.*`、`runtime.triggers`、`json`、`af` 和 `log`；其他一律按名称拒绝。它不能发渠道回复，也不能调模型 —— 它负责路由，干活的是会话循环。`router.state` 是持久的、部署范围的状态（每个键默认 30 天 TTL），用于放聊天的路由模式这类东西。默认的 `per_chat` 处理器还实现了 `/group <uuid>` / `/personal` 切换，由引擎校验提议的成员关系；产品想要不同策略就整体替换处理器，但引擎侧的校验不是可选项。
