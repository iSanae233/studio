# 多区域部署

在每个区域分别建立一个[区域部署](architecture.md#regional--several-instances-in-one-region)。同一用户的每次请求都要路由到同一区域。Sandclave 的会话、数据库和向量索引都留在各自区域。跨区域路由、统一计费和共享聊天入口由应用负责。

1. [配置一个区域单元](#the-cell)，确认共享存储和密钥可用。
2. [为每个用户分配区域](#pinning-users-to-a-region)，再启用[共享聊天入口](#a-shared-chat-front-door)。
3. 分别规划[用户迁移](#moving-a-user-between-regions)和[灾难恢复](#disaster-recovery)。其他区域即使运行正常，也不会自动拥有原会话的副本。

## 单元

每个区域一个单元：

```yaml
runtime:
  topology: regional
  region: eu-west
  zone: eu-west-1a
  persistence: postgres://sandclave:${PG_PASSWORD}@db.eu-west.internal:5432/sandclave?sslmode=require
  admin:
    operators: { alice: "${ALICE_ADMIN_TOKEN}" }
  shutdown_grace: 5s
media: { backend: s3, s3: { bucket: sandclave-eu-media, region: eu-west-1 } }
files: { backend: s3, s3: { bucket: sandclave-eu-files, region: eu-west-1 } }
memory:
  backends:
    hot: { provider: redis, config: { url: redis://redis.eu-west.internal:6379 } }
    vec: { provider: qdrant, config: { url: http://qdrant.eu-west.internal:6333 } }
```

单元里的每个实例都跑这份配置，`runtime.region` 相同（或通过 `runtime.config_store: database` 共享配置，并在 L7 负载均衡器后配置 `gateway.trusted_proxies`），只有监听地址和可用区标签不同。校验器会拒绝：本地 blob 目录（省略 `files:` 时可继承 `media` 的 S3 存储）、SQLite 记忆后端或 SQLite `runtime.cells.persistence`、日志平面目录、既没有共享管理令牌也没有具名操作员的单元、启用 `remote` 沙箱却缺少 `runtime.sandbox.signing_key`、启用 `media.temp_url` 却缺少 `secret`，以及处于 webhook 模式却缺少 secret 的 Telegram 渠道或 `runtime.cells.telegram_manager`。

单元的 Redis 是一个覆盖整个区域的集群：会话会在单元内的可用区之间迁移，所以 Redis 的 locality 取 `region`。持久化的对话存储不能放在 `volatile`（`instance`）上；除非存储设了 `locality_ok: true`，否则校验会拒绝。

## 把用户固定到区域

用户到区域的映射由入口服务掌管。它应当：

- 在用户的归属单元创建资料（向该单元发 `POST /v1/users/register`），并把映射存在自己的数据库里；
- 之后的每个请求——`/v1/users/me`、渠道流量、Studio 管理调用——都发往同一个单元；
- 把注册、邀请、凭据设置以及密码／身份变更都路由到归属单元，绝不发给负载均衡器背后的随机某个单元。

`GET /v1/users/config` 会返回 `"region"`，`/admin/api/state` 会返回 `topology`、`region`、`zone`、`storage`、`config_epoch_differs`、可选的 `cell` 以及每个活跃实例，入口服务（以及操作员）因此能分辨响应来自哪个单元。在单个 `regional` 单元内部，`replyrelay` 与共享的 `chat_requests` 表（`chatreq`）会把跨实例的同步 HTTP、OpenAI 与 Studio 调试台回复中继回持有客户端连接的入口实例。如果负载均衡器把同一用户的请求分散到多个单元，它的资料、记忆和文件就会被拆开；在边缘固定路由，别靠运气。

## 共享聊天入口

一个 Telegram 机器人的 webhook 只有一个接收方——或只有一个长轮询消费者。两个单元配同一个机器人令牌就会争抢更新，谁抢到，谁就处理了本属于另一个单元的用户。多数聊天平台都是这样。

做法是架一个前端入口或为每个单元配置独立机器人凭据：

1. 由一个服务持有机器人令牌并接收所有更新（或每个区域运行各自独立的机器人令牌）。
2. 它把发送者解析到某个区域（映射与上文相同）。
3. 它把消息转发到该单元的 `webhook` 渠道（若各单元各自持有令牌，则直接路由）。

按请求无状态的渠道（`webhook`、`github`）可以直接负载均衡到用户所在单元；只有一个外部接收方的渠道（Telegram、多数聊天 SDK）则走前端入口或使用按区域划分的机器人凭据：

```bash
# Front door forwards an update to the user's home cell webhook:
curl -X POST https://eu-west.internal/webhook/telegram-proxy/ \
  -H 'Content-Type: application/json' \
  -d '{"from":"tg:12345","text":"hello"}'
```

## 管理与计费

管理 API 按单元划分。Studio 每次只连一个单元；Studio 的连接配置为每个单元留一条记录，所以切区域就是用顶部命令栏里的连接切换器，不必重新输入令牌。

计费靠扇出：对每个单元调 `GET /admin/api/usage`，再把结果加起来（包含 `tokens_input`、`tokens_output`、`tokens_cached`、`tokens_reasoning`、`calls`、`failed`、`billable_tokens`、`shell_cpu_ms`、`shell_memory_mb_s`、`shell_bandwidth_bytes`、`storage_bytes` 与 `estimated_cost_micros`）。用量有意不在单元之间复制——跨区域汇总就得对两本台账，而台账正是配额决策的依据。

## 在区域之间迁移用户

`GET /admin/api/users/{id}/bundle?public_key=<base64 X25519 public key>` 返回一个 zip，内含用户资料、关联账号、该用户范围内的记忆记录、文件树与 blob 字节、群组成员关系，以及用该公钥加密封装的凭据。目标单元上的 `POST /admin/api/users/import` 接收这个 zip 和对应私钥，用相同的用户 uuid 重建资料，用该单元的主密钥重新加密凭据，并报告哪些内容没能带过去（目标单元没有的群组、未提供的存储绑定）。

命令行封装了两端：

```
sandclave user keygen eu-move
sandclave user export u_abc -url https://eu-west.internal -pubkey eu-move.pub -out u_abc.zip
sandclave user import u_abc.zip -url https://us-east.internal -key eu-move.key
```

请在用户空闲时迁移：数据包导入前，它的会话仍属于旧单元，此前发往新单元的流量会另开一个空白对话。入口服务应当先停止向旧单元路由，等排空（旧单元的 `shutdown_grace` 在这里帮不上忙——这是路由变更），再导入，然后把流量发往新单元。

## 灾难恢复

每个单元都有自己的 PostgreSQL 主库。区域故障的恢复方式是另起一个替代单元，而不是提升某个全局主库：

1. 为单元的 PostgreSQL 保留一份跨区域备库（流复制或定期快照——引擎不负责管理）。
2. 让 S3 存储桶持续复制到替代区域。
3. 区域失守时，提升备库，启动一个单元，把 `runtime.region` 设为替代区域的标签，指向已提升的数据库和已复制的存储桶。
4. 把入口服务的区域映射重新指向新单元。会话会从共享存储恢复；`shutdown_grace` 排空对已崩溃的单元不适用，因此旧单元里的对等实例（如果还有存活的）会在会话租约 TTL 到期时接管。
5. 在新单元重建身份提供商、机器人凭据与加密密钥（`CREDENTIALS_MASTER_KEY` 以解密用户凭据、`runtime.sandbox.signing_key` 供远程 worker 使用，以及 `ADMIN_TOKEN` / 操作员令牌），将 `sandclave worker` 节点重新指向新单元 URL，并在切入流量前运行 `sandclave doctor -online` 验证连通性。

单元之间迁移一个用户，就是同一套数据包机制的小规模版本。整个区域迁移则是一次数据库提升，再为每个必须更换归属单元的用户导出、导入数据包。

## 不要这样做

- 不要让两个单元指向同一个 PostgreSQL 来「共享」状态：租约表会跨区域仲裁会话，而这正是本设计刻意不设的全局层，每次续约还要吃跨区域延迟。
- 不要在两个单元前面放跨区域的 Redis 或 Qdrant。每个区域的 Redis 归自己；共享一个就把跨区域依赖又引回来了。
- 不要在两个单元里用同一个 Telegram 机器人令牌。
- 不要复制用量台账再对副本求和；改成扇出读取。
