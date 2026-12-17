# 架构与部署

等待消息的智能体无需一直运行 Shell。沿着[一轮消息](#functional-flow-one-user-turn)查看请求如何从渠道进入会话并返回。如果循环请求 Linux 执行环境，[工作节点](#remote-shell-workers)会执行任务并返回结果。

| 部署目标 | 从哪里开始 |
| --- | --- |
| 运行一个实例 | [单实例](#single--one-instance) |
| 同一区域内多实例协作 | [区域部署](#regional--several-instances-in-one-region) · [故障转移保证](#what-multi-active-guarantees) |
| 将用户分配到独立区域 | [多区域路由](multi-region.md) |

## 架构

渠道先将消息转换成统一格式。完成身份解析后，路由器选定会话键。监督器查找或创建对应的会话 actor，由它的循环决定下一步操作。驱动访问外部系统前，运行时会检查能力和安全策略。

```
┌─ Channels (bytes in / replies out) ─────────────────────────────────────────┐
│  webhook (sync | async)   github (GitHub HMAC)                               │
│  telegram: polling|webhook|auto  qq / onebot11 / onebot12 / feishu / wecom   │
│  discord / slack / email (IMAP/SMTP)  openai (/v1/chat)  studio (playground) │
│  media: per-channel allow-list → blob store (fs | s3)   ── one shared httpd ─ │
└───────────┬──────────────────────────────────────────────────────────────────┘
            │ session.Message{id, from, text, channel, reply_to, attachments}
            ▼
┌─ Identity sink (runtime.identity.enabled; optional) ────────────────────────┐
│  handle → user:<uuid> · /link codes consumed here · unregistered allow|reject │
└───────────┬──────────────────────────────────────────────────────────────────┘
            ▼
┌─ Router (sharded QuickJS-NG VMs: gateway.router_workers, default 4) ───────┐
│  audit journal (inbound) ──► gateway.route handler (default plugin:per_chat)  │
│  computes the session key, may propose a group; router.state.* is durable     │
└───────────┬──────────────────────────────────────────────────────────────────┘
            │ deliver{agent, key, message, identity_group?, kind?}
            ▼
┌─ Supervisor (session authority) ────────────────────────────────────────────┐
│  one actor per (agent, key), spawned on first message · provenance stamped    │
│  group membership validated · per-tenant session cap · can_contact on hops    │
│  sessionhub: lease + shared inbox route to the owning instance in a fleet     │
└───────────┬──────────────────────────────────────────────────────────────────┘
            │ one mailbox per session
            ▼
┌─ Actor (1 goroutine + 1 QuickJS-NG VM per session) ─────────────────────────┐
│  session.inbox() ──► safety ingress ──► loop() continues                      │
│  llm.* / memory.* / search.* / browser.* / shell.* / http.* / files.* / …   │
│  __af_op(json) yields ── inline op, or worker pool (fair-share per tenant)    │
└───────────┬──────────────────────────────────────────────────────────────────┘
            │ op handlers, gated per agent by `capabilities`
            ▼
┌─ Capabilities & Drivers ────────────────────────────────────────────────────┐
│  llm:    sandclave · anthropic · openai · responses · gemini · rerank · decide│
│  memory: sqlite · redis · postgres · volatile · pgvector · qdrant · redisvector│
│  tools:  tool.def (script) · tools.http · MCP (sandboxed stdio | HTTP)      │
│  shell:  sandbox (gVisor · microsandbox · remote worker+Nix/nova-nix) · ssh │
└───────────┬──────────────────────────────────────────────────────────────────┘
            │ session.send / session.push / session.push_user
            ▼
┌─ Egress (actor-side, core-owned) ───────────────────────────────────────────┐
│  safety egress ──► audit journal (outbound) ──► gateway.Send ──► channel      │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

### 功能流程：一轮用户请求

```
user ─► [channel driver]
          │ normalize → session.Message{from, text, attachments}
          ▼
       identity sink (optional) ─► router: journal "routed" ─► gateway.route (script)
          │                                          (per_chat → session key)
          ▼
       supervisor.Deliver ◄──────────────────────────┘
          │ stamp provenance (kind, principal, user_uuid), enqueue mailbox
          ▼
       actor mailbox ◄──── scheduler.every / after / cron ── (session timers)
                     ◄──── triggers: every: / cron: ──────── (engine-fired messages)
          ▼
       session.inbox() returns ◄── safety ingress ran here (drop | skip | rewrite)
          │  ├─ memory.recall(...)            ── async bridge ──► store backend
          │  ├─ llm.chat(messages, {tools})   ── async bridge ──► llm driver
          │  ├─ tools.run(name, args)         ── async bridge ──► script / http / mcp
          │  └─ memory.write(record)          ── async bridge ──► store backend
          ▼
       session.send(reply)
          ▼
       safety egress ─► journal "delivered" ─► gateway.Send ─► channel ─► user
```

[`loops.turn`](composable-helpers.md#loopsturn) 会自动完成工具调用流程。直接调用 `llm.chat` 时，需要[逐个处理工具请求](loop-recipes.md#multi-round-tool-loop)，再把结果交回模型。工具要求确认时，运行时会等待批准再执行。

---

### 多智能体编排

静态智能体（各自带模型和指令）通过 `agent.send`/`agent.request` 在 `can_contact` ACL 下协作；临时子智能体从 `profiles.agent` 模板派生，能力逐层收窄。多角色编排器（主控 + 专家 + 项目经理 + 工人）就是建在这些原语上的常见形态：

```
chit-chat:      user ──telegram/webhook──► main ──llm──► user

expert consult: user ──► main ──[directive: consult]──► expert_code (agent.request)
                                    ◄── opinion ── (agent.reply)
                          main ──llm (fold opinion)──► user

project launch: user ──► main ──[directive: start_project]──► agent.spawn("project_manager")
                          main ─► PM: brief{goal, channel, reply_to, chat_key}
                          PM ── decompose → store tasks ── spawn N workers
                          PM ──► worker: task      worker ──► PM: report
                          PM ──► main: {kind: milestone|decision|notify, ...}
                          main ──session.push(channel, reply_to, text)──► user  (idle-time push)
                          PM ── shutdown workers ── session.exit()
```

---

`session.push`（能力 `channel.push`）是主动出站 —— 后台智能体无需有正在等待的入站消息也能触达用户。`session.exit` 干净地结束一个派生会话（父会话会收到 `agent.died`）。

### 各层职责

| 层 | 负责 | 说明 |
| --- | --- | --- |
| channels | 传输 | 把平台原始字节转成共享的 `session.Message`，再把回复送回去。`studio` 是为调试台注册的合成渠道。 |
| identity | 身份 | 可选。把渠道账号解析成 `user:<uuid>`，消费 `/link` 码；当 `runtime.identity.unregistered: reject` 时拒绝未注册的发送者。 |
| router | 路由 | 先记录入站，再在分片并行的 QuickJS-NG VM（`gateway.router_workers` 默认 4，`router_mailbox_size` 2048，`route_state_cache_ttl` 5s）中运行 `gateway.route` 脚本处理器，算出会话键（可选地提议群组身份）。可热重载。 |
| supervisor | 权威 | 会话查找与派生、来源标记、群组成员校验、按租户的会话上限、智能体跳转时的 `can_contact`、派生/请求/回复，以及通过会话中枢与跨节点 `replyrelay` / `chatreq` 完成的集群交接。 |
| actor | 执行 | 每个会话一个 goroutine 加一个 QuickJS-NG VM。驱动循环，在 `__af_op` 上挂起、拿到结果后恢复，在 `session.inbox()` 处跑安全入站，在每次发送时跑安全出站。 |
| capabilities | 操作 | 面向脚本的 API（`llm` 含 `llm.decide`、`openai.request`、`memory`、`store`、`tools`、`search`、`browser`、`shell`、`ssh`、`http`、`mail`、`files`、`agent`、`scheduler`、`session.state`、`session.reply`/`send_delta`、`user`、`credential`、`runtime`），都架在同一个异步桥原语上。每个智能体只拿到 `capabilities` 授予的处理器。 |
| drivers | I/O | 够到真实系统：LLM 提供商、存储与向量后端、Shell 提供方、MCP 服务器、搜索引擎、浏览器、邮件、S3。 |
| safety | 防护 | 由核心掌管的过滤链（`profiles.safety`、基于模型的 `safety.classifiers`、`safety.script_filters`），在 actor 内部的入站和出站处运行，与循环怎么写无关。循环脚本卸不掉它。 |
| admin plane | 运维 | `/healthz`、`/readyz`、`/metrics`，以及供 Studio 使用的 `/admin/api/*` JSON API，走 TCP 和/或本地套接字、命名管道。 |

### 远程 Shell Worker

当 `runtime.sandbox.provider: remote` 时，Shell 执行与会话 actor 解耦：

1. `shell.run` / `shell.start` 将项目清单、基础修订版本、资源策略、标签和截止时间持久化到工作队列（`shell_jobs`）。
2. `sandclave worker` 节点按标签、内存与租户公平性轮询认领租约，并在执行期间发送心跳。
3. 缺失的项目 blob 从内容寻址缓存按需拉取，若启用声明式 Nix 包（`shell.packages()`）则先解析包环境，然后在配置的沙箱（`runsc` / `msb` / 浏览器 worker）中运行命令。
4. 符合条件的文件变更与用量指标回传给核心，由核心执行基于基础修订版本的 CAS 检查并写回；租约过期可重新入队，远程取消则会抑制写回。

Worker 节点可通过 `-net-interface`、`-net-local-addr`、`-net-proxy` / `$SANDCLAVE_WORKER_NET_PROXY`、`-net-proxy-dns`、`-net-bypass-hosts` 与 `-net-allow-opt-out`（默认 `false`）强制约束沙箱出网传输。

### 虚拟单元与 `runtime.config_store: database`

在多租户或集群部署中，`runtime.config_store: database` 将可变的智能体、记忆方案与渠道配置存入共享存储，使 Studio 的修改无需滚动 YAML 文件即可同步到所有区域实例。`runtime.cells` 在此基础上进一步隔离逻辑租户（“虚拟单元”），为每个单元提供独立的智能体、模型、渠道和单元级上限。

## 部署：两个层级

引擎要么作为单进程运行，要么作为一个区域单元。层级是显式的 —— `runtime.topology` —— 由它决定哪些后端合法。启动时会拒绝该层级无法兑现的设置，而不是先接受、再悄悄留一份实例本地的数据副本。未设置时按 `single` 处理，所以在这个设置出现之前写的配置都能原样启动。

### `single` —— 单实例

本地部署可设置 `runtime.persistence: sqlite://./data/sandclave.db`，并将数据库和相关文件放在持久存储中，一起备份。确认智能体使用的存储类型后，再判断重启后哪些数据可以保留。

- **单库模式** —— 全部用 SQLite（向量也在里面，来自 SQLite 的向量支持），或用 PostgreSQL 加 pgvector。
- **拆分模式** —— 对话状态用 SQLite 或 PostgreSQL，向量另用 Qdrant 或 redisvector。

blob 可以是本地目录或 S3。Redis 和易失记忆后端按定义就是实例本地的（实例就是部署）。允许用日志平面目录，它恰好只属于一个进程。配上自托管模型（Ollama、vLLM、llama.cpp 挂 OpenAI 兼容端点），这个层级完全不需要第三方服务。

`single` 部署会拒绝同一个存储上的第二个活跃进程。引擎维护一份实例注册表 —— 运行时存储里每个进程一行心跳 —— 第二个进程启动时就会带着对端的 id、主机和最后活跃时间停下。对端崩溃的情况也一样：等过 30 秒的存活窗口，或者用 `-force-single` 启动一次。

### `regional` —— 一个区域内的多个实例

把 `runtime.persistence` 指向 PostgreSQL DSN，并设置层级：

```
runtime:
  topology: regional
  region: eu-west
  zone: eu-west-1a
  persistence: postgres://sandclave:${PG_PASSWORD}@db.internal:5432/sandclave?sslmode=require

media: { backend: s3, s3: { bucket: sandclave-media, region: eu-west-1 } }
files: { backend: s3, s3: { bucket: sandclave-files, region: eu-west-1 } }
```

这一层级的硬性要求由 `sandclave validate` 强制执行，所以每个实例都会在同一点拒绝同样的错误配置：

| 设置 | 区域部署的要求 | 原因 |
| --- | --- | --- |
| `runtime.persistence` | PostgreSQL | 需要一个所有实例都看得见的存储。 |
| `runtime.identity.persistence`、`runtime.credentials.persistence`、`runtime.cells.persistence` | 不设置（跟随运行时存储），或使用 PostgreSQL。SQLite 会被拒绝 | 共享的身份注册表、凭据存储和虚拟单元状态；所有实例必须给出一致的解析结果。 |
| `memory.backends` | 不能用 `sqlite` 提供商 | 否则每个实例都会留一份自己的对话历史。请用 `postgres`、`pgvector`、`qdrant`、`redis` 或 `redisvector`。 |
| `media.backend`、`files.backend` | `media.backend: s3`；`files` 设为 `s3` 或省略以继承 `media` 的 S3 存储 | 否则每个实例都会在本地目录留一份自己的 blob。 |
| `runtime.log_plane.persistence` | 不设置 | 日志平面目录只属于一个进程，单元的审计日志必须共享。 |
| `ADMIN_TOKEN` 或 `runtime.admin.operators` | 至少设置一个 | 每次启动生成的令牌对等实例一无所知，所以启动会拒绝生成。具名操作员可以完全取代共享令牌。 |

每个实例都注册到同一个运行时存储，每 10 秒一次心跳，最后心跳在 30 秒内就算存活。`/admin/api/state` 会报告 `topology`、`zone` 和每个活跃的 `instances` 行，并对 `config_epoch` 不一致的对端打上标记；Studio 的概览页显示同样的列表。心跳只是存活标记，不是锁 —— 谁拥有工作仍然由租约表说了算。

### 多区域

没有全局层。多区域部署就是每个区域一个独立的 `regional` 单元，单元之间运行时什么都不共享。前面的应用把每个用户固定到一个归属区域，注册、邀请、凭据设置和流量都发往那里；每个区域是独立的故障域，热路径上没有跨区域延迟，数据也留在本区域。共享的聊天集成（例如一个 Telegram 机器人只有一个接收方）要么由入口服务持有，要么为各单元配置独立机器人凭据；按请求无状态的 HTTP 渠道则在边缘按区域路由。管理和计费按区域扇出，灾难恢复则是提升一个备用 PostgreSQL 来起一个替代单元。完整做法 —— 包括按区域计费和灾备手册 —— 见[多区域](multi-region.md)。

目标是「协议 + 地址」：服务器用 `postgres://…` 或 `postgresql://…`，本地文件用 `sqlite://<path>` 或裸路径，日志平面则用目录 —— `./data/log` 或 `file://./data/log`。所有目标都在启动时于同一处解析，所以引擎没有后端的协议会直接报启动错误，并列出它支持的协议：拼错也不会悄悄变成一个同名的目录。

### 日志平面

引擎的状态有两种形态，形态决定它该放哪儿：

- **热路径上需要读来做决策** —— 配额检查和预算刷新在每次调用前都要读的 Token 汇总、文件存储元数据、会话状态、路由状态、Shell 句柄。这些留在事务存储里，求和精确，并且对所有实例立即可见。
- **写得勤、读得少、按时间过期** —— 消息日志和逐次调用的用量明细。这就是日志平面，也是部署可以换个地方放的部分：`runtime.log_plane.persistence: ./data/log` 把两者都写成换行分隔的 JSON，每个 UTC 日一个文件，并按整天删除来清理。

存储之上的东西一律不变：操作员查看的审计链和资料页上的逐次明细，都来自平面所指的位置；而 `usage_daily` —— 这份不能挪走的汇总 —— 让每一次配额和预算决策都保持精确。在把它指向目录之前，有三条限制值得知道。机器崩溃可能丢掉最后写入的记录，因为它们没有 fsync（消息日志在两个调用点本来就是尽力而为，所以这并没有削弱任何已承诺的东西）。这个目录只属于一个进程。而放在本地文件上的消息日志是*按实例*的，这恰好把审计链本该汇总的东西拆散了 —— 区域单元把消息日志留在共享存储里，校验器也会拒绝在那里用日志平面目录。保留期仍按平面分别设置：`audit.retention_days` 清理消息日志（无论它在哪儿），`usage.retention_days` 清理用量明细，各自报告删了什么。

### 多活保证了什么

| 保证 | 机制 | 值得知道的限制 |
| --- | --- | --- |
| 一个对话只在一处运行 | 一个 `session:<agent\|key>` 租约；拿不到租约的实例会把消息排队，而不是投递。对等实例拿到租约后，旧所有者的 actor 会停止，定时器触发也像其他消息一样经会话中枢路由 | 被硬杀的持有者，其租约在 TTL（默认 30s）内存活；正常关闭则立即释放。会话空闲时，租约丢失最多在 TTL 三分之一内被发现；有消息在等则立即发现 |
| 每条消息都能到达它的会话 | 共享收件箱，由所有者排空，按入队时间排序 | 至少一次：投递与确认之间崩溃会重投。同一实例重发同一条消息 ID 只算一行 |
| 接管会带走积压 | 未投递的行仍可认领，新所有者会排空它们。已投递的行一小时后清扫，收件箱不会无限增长 | 跑到一半的轮次会丢失并重新投递，所以循环可能看到同一条消息两次 |
| 常驻智能体能熬过实例故障 | 每半个会话 TTL 跑一次故障转移检查，向租约表询问每个常驻智能体的 `boot` 会话归谁所有；无人拥有时，由某个实例认领并拉起 | 启动轮只在新所有者上跑一次。常驻智能体的对话存在共享记忆后端里，所以是接着聊而不是从空白开始 |
| 会话在故障转移后仍保有它的 Shell | 没什么要保的：Shell 命令是共享文件存储里某个项目上的一次性沙箱作业，下一条命令在哪台实例上跑都行 | 在故障实例上运行的作业会丢，连同尚未写回的内容；后台作业随后会报为失败而不是重跑。SSH 句柄不会迁移：循环需要重新派生一个 |
| 定时触发器只触发一次 | 一个 `trigger:<name>` 租约，按触发器自身的间隔认领 | 被杀的持有者会让触发器卡住，直到认领过期（一个间隔再加点余量） |
| 清理任务每个单元只跑一次 | `files-gc`、`files-scratch`、`media-gc`、`journal-prune`、`usage-prune`、`rows-sweep`、`worker-queue-sweep` 各自的租约，持有时间为作业自身间隔加余量 | 跑超时的清扫仍可能和另一个实例重叠 |
| 正常关机会排空 | 就绪探针先转 false，再过 `runtime.shutdown_grace`（区域 5s，单实例 0）才关闭监听器；会话中枢退出时释放会话 | 崩溃不排空；对等实例改在租约 TTL 时接管 |
| 预算在总体上成立 | 每日智能体预算读台账而不是自己的计数器（最多每 15s 刷新一次） | 超支幅度取决于整个集群在一个刷新间隔内的花费，与实例数无关。滚动窗口预算仍是按实例的 |
| 按用户配额成立 | 共享台账，加上在途预占 —— 区域单元中共享，`single` 中进程本地 | 区域部署里每次模型调用要一次事务做预占；真正让两个实例的预留变成同一个决策的，是按用户建议锁 |

### 部署必须守住的几条不变量

- **路由处理器的状态放存储里，别放脚本全局。** 路由器在每个进程中运行分片并行的 QuickJS-NG 服务 VM（`gateway.router_workers`，默认 4），哪个实例收到入站就由它运行 —— 所以在模块全局里记东西的处理器，会让每个分片或实例给出各自的答案，重启还会忘光。该放 `router.state.*`：持久、全部署一致、每个实例同一个值，而且熬得过故障转移。
- **要么显式设置 `ADMIN_TOKEN`，要么给每个实例都取操作员名。** 区域单元里会拒绝生成每次启动的令牌，因为各对等实例会拒绝彼此的令牌。
- **消息 ID 按实例唯一，不是按集群唯一。** 渠道驱动常给自己的消息编号（`wh-1`）。收件箱会用接收它的实例来限定，所以不会丢东西 —— 但只按 ID 在消息日志里做审计查询，可能匹配到两个实例的行。查询时把 ID 当作按实例的键。
- **比一比配置世代。** `/admin/api/state` 会报告 `config_epoch` —— 按写入原样算出的配置片段短哈希 —— 并标记世代不一致的活跃实例。两个实例不一致，说明有一个跑的是别的部署；轮换密钥不会改变它（哈希的是写下的内容，不是解析后的值）。
- **使用 `runtime.config_store: database` 或跨集群滚动配置文件。** 在 `runtime.config_store: file` 下，Studio 的配置修改只会热应用到所连接的单个实例（或持久化到其本地文件）；在 `runtime.config_store: database` 下，配置变更会通过共享 PostgreSQL 存储同步到区域内所有实例。
- **租约和收件箱都在运行时存储里。** 它们必须共用一个目标：租约在一处、收件箱在另一处，会把会话路由给一个永远看不到消息的所有者，因此不再单独提供集群存储配置项。
- **Shell 执行可选本地沙箱或远程 Worker。** 使用本地 `gvisor`/`microsandbox` 时，每个实例使用配置好的沙箱运行时（`runsc` 或 `msb`）及其环境镜像来运行命令；使用 `runtime.sandbox.provider: remote` 时，核心节点将作业入队到 PostgreSQL，外部 `sandclave worker` 节点通过内容寻址 blob 缓存、声明式 Nix/`nova-nix` 包（`shell.packages()`）、Linux `netns` + 用户态 netstack 或 macOS/Windows `msb --net-rule` 来执行它们。项目和后台作业记录在共享存储里；实例上的工作目录只是它们的缓存。
- **本地与远程执行的项目串行化不同。** 本地执行时，同一用户的两个会话落在不同实例上可能同时在同一项目上跑命令（冲突检测保留先存版本）。使用 `runtime.sandbox.provider: remote` 时，`Store.Poll` 会在共享 `shell_jobs` 表上按 `(scope, project)` 尽力串行化活跃作业。
