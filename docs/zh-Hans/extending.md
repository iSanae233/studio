# 扩展

先看要接入的功能属于哪一类。如果 Sandclave 已有对应操作，可以先查[标准工具目录](standard-tools.md)，再决定是否编写处理函数。

| 现有资源 | 从哪里开始 |
| --- | --- |
| HTTP 接口 | [声明参数和凭据](#1-declarative-http-tools) |
| 支持 MCP 的服务 | [连接 MCP 服务器](#2-mcp-servers) |
| 多个循环共用的代码 | [创建脚本包](#3-script-packages) |
| 新的宿主能力或驱动 | [查看 Go 扩展位置](#4-what-still-needs-go) |

启用扩展前，请检查[租户权限](#5-tenant-controls)并[测试行为](#6-test-before-deploying)。

## 1. 声明式 HTTP 工具

把外部 API 变成模型可见的工具，不用写脚本，也不用碰 Go：

```yaml
tools:
  http:
    - name: crm_lookup
      description: Look up a customer by email address.
      method: GET
      url: https://api.example.com/v1/customers
      query:
        email: "{email}"
      auth:
        service: crm
      params:
        type: object
        properties:
          email: {type: string}
        required: [email]
      response: customer
      timeout: 15s
      hosts: [api.example.com]
```

这个工具注册为 `http:crm_lookup`。以下这些由运行时负责：

- 模型看到的 JSON Schema；
- URL、query 和 JSON 请求体里的 `{arg}` 模板替换；
- 按租户解析凭据（`auth.service`，凭据值永远不会到模型或日志里）；
- 统一的 `net:` / `profiles.net` 访问控制（默认拒绝私有/回环地址）和可选的主机白名单；
- 响应大小上限，以及可选的点路径取值（`customer.id`、`items[0].name`）。

非 GET 工具默认 `needs_confirm: true`；要改就显式设置。当某个值正好是 `{arg}` 时，请求体模板会保留它的 JSON 类型。

也可以直接导入 OpenAPI 3 文档，不必手写每个操作：

```bash
sandclave tools import-openapi openapi.yaml -out tools.yaml \
  -base-url https://api.example.com -auth crm -prefix crm
```

导入器会生成一个 `tools:` 块供你审阅，运行时并不会去拉取这份规范。加 `-read-only` 则只导入 GET/HEAD。

## 2. MCP 服务器

任意外部工具的边界仍然交给 MCP。stdio 子进程或 Streamable HTTP 端点在 `mcp.servers` 下声明，其工具显示为 `<server>/<tool>`。在 `self_hosted` 模式下，stdio（`command:`）服务器必须配置 `sandbox:`（`env`、`image` 或 `rootfs`）或显式设置 `unsafe_host: true`，否则校验会拒绝；在 `runtime.mode: hosted` 下 stdio MCP 完全禁用，仅允许 Streamable HTTP（`url:`）。HTTP 服务器接受 `token:`，可以是字面值、`${VAR}` 或 `cred:<service>`，要求智能体拥有 `net.http` 能力，并与 `http.request`、`tools.http` 受同一套 `net` ACL 约束。

## 3. 脚本包

包是一个目录，里面是带版本门禁的 TypeScript/JS 源码。声明它，然后在循环里导入：

```yaml
packages:
  greeting: ./packages/greeting
```

```ts
// af-prelude-version: 2
// af-import: greeting

function loop() {
  while (true) {
    const msg = session.inbox();
    session.send(Greeting.hello(msg.text));
  }
}
```

包里可以带 `manifest.yaml`（或 `manifest.yml`）：

```yaml
name: greeting
version: "1"
prelude_api: 2
entry: index.ts
files: [greeting.ts, index.ts]
```

没有 manifest 时，`*.ts` 和 `*.js` 会递归按字典序加载（跳过点文件和 `node_modules`）。包和多文件循环目录（`agents.<name>.loop: ./loops/my-agent`，省略 `entry:` 时自动推断入口）共用同一套加载器，支持相对导入（`// af-import: ./helper`）和 ES import 语法（`import { a } from './helper'`、`import type { ... } from './types'`；不支持 `* as ns`）。它们是源码组合，共用会话的 QuickJS-NG VM 状态和能力集。`package:<name>` 也可以直接作为智能体的 `loop:` 引用。改动包或多文件包中的任意文件，都会重启使用它的会话。

运行时还内置了两个标准包：`sandclave:loops/v1`（通过 `import { loops } from "sandclave:loops/v1"` 引入，参见[编写脚本循环](standard-loops.md)）与 `standard_tools`（由 `tool.use(...)` / `tool.set(...)` / `tool.builtin(...)` 自动加载，或通过 `// af-import: standard_tools` 引入，参见[标准工具](standard-tools.md)）。

## 4. 哪些还得靠 Go

编译进去的驱动还是得编译：新的 LLM 线路协议、新的记忆/向量后端、新的搜索引擎或 Shell 提供方、新的原生聊天渠道驱动，以及新的一类 Go 原生安全过滤器。基于模型的审核用 `safety.classifiers`（`classifier:<name>`），脚本过滤器用 `safety.script_filters`（`script:<name>`）。其余的绕法有：

- 新模型厂商走 OpenAI 兼容端点（`provider: openai` + `base_url`）；
- 新的搜索/API 提供方，用 MCP 或声明式 HTTP 工具；
- 自定义 HTTP 集成走 `webhook` 渠道（同步或异步）；
- 共享策略写成 TypeScript/JS 包；
- 不想重新编译又要做审核，就用分类器提示词加标签策略，或挂一个 `safety.script_filters` 钩子。

`safety.script_filters` 钩子运行在**没有**会话 prelude 的裸 QuickJS-NG ES VM 中（`session.*`、`llm.*`、`http.*`、`files.*`、`log.*` 和 `json.*` 均不可用），导出 `ingress(input: SafetyIngressInput): SafetyIngressResult` 与/或 `egress(input: SafetyEgressInput): SafetyEgressResult`（见[类型定义](types-reference.md#safetyingressinput)）：

```ts
function ingress(input: SafetyIngressInput): SafetyIngressResult {
  if (/secret-token/i.test(input.message)) {
    return { drop: true, skip: true, refusal: "Blocked by policy.", reason: "token leak" };
  }
  return { text: input.message };
}

function egress(input: SafetyEgressInput): SafetyEgressResult {
  if (/secret-token/i.test(input.text)) {
    return { drop: true, fallback: "Response redacted.", reason: "token leak" };
  }
  return { text: input.text };
}
```

## 5. 租户管控

四个部署级开关就能补上产品层的缺口，完全不动推理路径：

```yaml
runtime:
  identity:
    unregistered: reject        # 丢弃未关联的账号，而不是归入服务层级
  users:
    push_same_tenant: true      # session.push_user 只能发给当前租户
  credentials:
    engine_wide: maintenance    # credential.get() 仅在引擎触发的轮次中可用
  admin:
    operators:                  # 具名管理令牌；X-Operator 标明操作归属
      alice: "${ALICE_ADMIN_TOKEN}"
```

租户生命周期端点有 `GET /admin/api/usage`、`GET /admin/api/users/{id}/export`、`GET /admin/api/users/{id}/bundle`、`POST /admin/api/users/import` 和 `DELETE /admin/api/users/{id}?confirm=<id>`（或 `?confirm=true`）。删除会清掉资料、账号、令牌、凭据、媒体授权、用量、日志和文件元数据；记忆记录按各自存储的保留期处理，内容寻址的 blob 由文件 GC 回收。管理 API 仍然只有一个权限层级：操作员名字用于归属操作，但读和写并不分级。

## 6. 部署前先测

```bash
sandclave validate -config sandclave.yaml
sandclave loop check loops/support.ts
sandclave loop test scenarios/refund.yaml
```

场景 YAML 声明了待测循环、模拟操作（`llm`、`tools`、`shell`、`http`）、入站 `messages` 以及断言（`expect_contains`、`expect_not_contains`、`expect_tools`）：

```yaml
agent: support
loop: ../loops/support.ts
llm:
  - match: refund
    text: "I can help with that."
tools:
  - name: http:crm_lookup
    result: { tier: "pro" }
messages:
  - from: alice
    text: "I need a refund"
expect_contains: ["help"]
expect_not_contains: ["error"]
```

`loop test` 用假的 LLM/工具/渠道依赖跑真实的 actor，所以不需要凭据也不需要网络。你也可以在 Studio 的**调试台 → 回放与评估**标签页中交互式运行和对比场景，或在**项目工作台**编辑器中直接运行零写入的**测试草稿**。完整的场景结构与示例见 `internal/looptest` 和 `examples/ts-loop-starter`（`chat`、`file_reader`、`file_reader_expanded`、`bundle`）。

## 钩子与扩展点

Sandclave 没有钩子注册表。引擎自己分发三个点，其余全靠 **脚本按约定命名全局函数**：插件提供一个全局，调用方按名字去找，这就是全部约定。两种机制决定了插件代码该放哪儿，所以这里都列出来。

### 由核心分发

无论循环怎么写，这些每轮都会跑。替换循环处理函数也卸不掉它们 —— 前两个存在的意义正是如此。

| 位置 | 类型 | 实现方 | 说明 |
| --- | --- | --- | --- |
| `safety.ingress` | 过滤器 | Go，核心掌管 | 在循环看到消息之前运行；可以丢弃消息、跳过本轮，或改写文本。基线过滤器在入站均不丢弃（`affect-guard` 仅作用于出站），而 `classifier:<name>` 与 `script:<name>` 过滤器可以拦截、跳过或重定向。 |
| `safety.egress` | 过滤器 | Go，核心掌管 | 在回复送达渠道之前运行；可以丢弃回复（可附带由核心撰写的兜底文案）。 |
| `gateway.route` | 处理器 | 由 `gateway.route` 指定的脚本文档块，默认 `plugin:per_chat` | 分片并行的 QuickJS-NG VM（`gateway.router_workers`，默认 4）。读取 `session.inbox(): RouterInboxItem` 并通过 `af.op({ type: "deliver", agent, key, message, kind?, identity_group? })` 投递。可用全局对象为 `router.state`、`session.inbox`、`af`、`log`、`runtime` 与 `json`（见 [RouterGlobals](types-reference.md#routerglobals)），其他一律按名称拒绝。 |

### 脚本按约定调用的名字

这些是普通的全局函数，不是引擎调用的入口。部署配置启用了对应行为时，prelude 或循环会按名字调用它们；要覆写内置实现，就在 `plugins/<name>.ts` 里定义同名全局。

| 配置写法 | 脚本需定义的全局 | 调用方 |
| --- | --- | --- |
| 记忆方案 `write: [plugin:routing_table]` | `memory_routing_table(record: MemoryRecord \| null): MemoryRouteTarget[]` | prelude 的 `memory.write` |
| 记忆方案 `recall: plugin:recency` | `memory_recall_handler(query: MemoryRecallQuery \| null, opts?: MemoryRecallOpts \| null): StoreRecord[]` | prelude 的 `memory.recall` |
| 记忆方案 `recall: plugin:semantic` | `memory_semantic_recall_handler(query: MemoryRecallQuery \| null, opts?: MemoryRecallOpts \| null): StoreRecord[]` | prelude 的 `memory.recall` |
| 支持片段 `plugin:token_budget` | `token_budget(messages: ChatMessage[], budget?: number): ChatMessage[]`（默认 `6000`） | 循环，需要裁剪提示词时 |
| `gateway.route` `plugin:per_chat` | `loop()` | 路由器（`gateway.route` 处理器，而非智能体会话循环） |

> **说明**：只有 `safety.ingress`、`safety.egress` 和 `gateway.route` 由核心直接分发。本地 Shell 命令受 `shell.exec` 能力约束，远程 SSH 受 `net.ssh` 约束（不存在命令策略钩子）；需要在崩溃或热重载后保留的状态，请使用 `session.state.*`。
