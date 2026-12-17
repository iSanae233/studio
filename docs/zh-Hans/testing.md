# 测试与调试

先用**测试草稿**检查未保存的回复。通过后，在[追踪](#read-a-trace)中验证实际运行结果。要比较两个版本，请先[选择运行方式](#choose-the-right-run)。

## 测试文本助手的两个分支

如果已按[创建文本助手](build-an-assistant.md)添加 `/help`，选择**模拟场景**即可查看自动生成的检查。若要同时测试普通消息，可将场景改为以下内容。手动编辑后，场景会保留你写的预期值。修改命令回复时请一并检查断言。

```yaml
messages:
  - text: /help
  - text: Rewrite this sentence.
llm:
  - text: A shorter sentence.
expect:
  - "Send a sentence to rewrite."
  - "A shorter sentence."
expect_ops: [llm.chat]
```

选择**测试草稿**。第一条回复来自命令，第二条来自模拟模型。修改源码后请重新测试。

## 测试行为预设

选择[内置行为](built-in-loops.md)并打开**模拟场景**。Studio 根据所选行为生成输入和断言。更改设置后预览差异，再次测试草稿。手动编辑或保存的场景独立保留，后续调整设置不会改写它。

| 行为 | 输入和验证方式 |
| --- | --- |
| 工作智能体 | 使用带文本的 `type: request`，查看 `agent.reply`。 |
| 路由和协调智能体 | 在 `ops` 中将 `agent.request` 设为含 `payload.text` 的 JSON 消息。每次请求使用同一条模拟回复。 |
| 定时智能体和监控助手 | `type: timer` 立即触发。检查状态写入。填写通知目标后，两次相同搜索结果应只记录一次模拟通知。 |
| 事件处理器 | `shell.result` 事件改变下一次文本回复，测试过程无需启动 Shell。 |

使用 `expect_ops_exact` 检查额外调用，例如多余的模型调用。只关心相对顺序时用 `expect_ops`。

## 编辑草稿

接下来的练习使用[快速入门](quick-start.md)中的回显智能体，全程无需模型。如果想继续调试文本助手，可直接[查看追踪](#read-a-trace)。

在**项目工作台 → 智能体**中打开 `echo` 的循环文件。在编辑器中用以下草稿替换初始循环，暂时不要保存。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Send text to echo it.";
    return "echo: " + msg.text;
  });
}
```

`onText` 负责发送返回的字符串。提前返回让 `/help` 跳过回显分支。把两条消息放在一起测试，就能发现漏发或重复发送的问题。

## 验证两轮对话

在该智能体的**测试场景**下打开一个场景，替换其中的 YAML，然后选择**测试草稿**。

```yaml
timeout: 3s
messages:
  - text: /help
  - text: hello
expect:
  - "Send text to echo it."
  - "echo: hello"
```

按顺序检查捕获的回复。第二条回复不匹配，可能是第一轮多发了一条。**未断言**表示没有运行任何断言。**已过期**表示草稿或场景在运行后有改动。

草稿场景不应填写 `loop:` 或 `loop_source:`，源码由编辑器提供。检查源码标签以及未保存 YAML 或共享包的提示。草稿测试需要连接兼容的运行时，不会修改正在运行的定义。

## 在本地运行同一场景

在 `sandclave init` 创建的项目中，打开模拟场景即可编辑 `scenarios/echo.yaml`。测试草稿使用当前编辑内容，应用并保存只更新智能体。检查消息和工具结果后，选择**保存场景**单独写入测试。在项目目录运行 `sandclave loop test scenarios/echo.yaml`。即使循环改为目录，也会使用智能体配置中的路径。

其他场景保存在 `scenarios/<agent>/<id>.yaml`。Studio 仅读取带标记的文件，拒绝覆盖已更改的版本。遇到冲突，请在重新加载前下载修改。连接不支持场景存储时，可**下载 YAML** 并运行 `sandclave loop test -config . -agent echo downloaded.yaml` 测试已保存的智能体。

在“回放和评估”中选择“导出到命令行”，输入相对于下载文件的循环路径。分享前检查捕获的数据、模拟工具和缺失的输入。按需恢复本地包引用。运行 `sandclave loop test scenario.yaml` 或 `sandclave loop test -json scenario.yaml`。

## 选择断言

| 检查内容 | YAML 字段 |
| --- | --- |
| 按顺序精确匹配回复 | `expect`，应保持沉默时用 `expect: []` |
| 按顺序匹配片段 | `expect_contains` |
| 关键操作的先后顺序 | `expect_ops` |
| 全部操作及顺序 | `expect_ops_exact` |
| 本地回复不调用模型 | `forbid_ops: [llm.chat]` |
| 未捕获的错误包含指定文本 | `expect_error` |

每个场景使用一个 YAML 文档。通过回复检查消息投递。省略 `expect` 会允许任意回复。未知字段、意外异常和单条消息超时会导致测试失败。真实凭据、权限和工作节点可用性需要单独验证。

## 选择运行方式

“发送”使用已有智能体的生效版本。“应用、保存并发送”会在写入前确认当前草稿。新建智能体需要首次应用。“测试草稿”使用模拟服务，不会改变部署状态。

| 要验证的问题 | 在哪里查看 |
| --- | --- |
| 未保存的修改能否处理这个输入？ | 在**项目工作台 → 测试草稿**中使用上面的场景 |
| 已保存的循环是否仍符合预期？ | 在**调试台 → 回放与评测**中选择目标智能体。YAML 里显式指定的 `agent:` 优先。 |
| 提供商或工具是否真的响应了？ | 在**调试台 → 对话**中发送消息并查看真实轮次的**追踪** |
| 两次运行有什么差别？ | 运行两个场景或固定实时对话后，打开**对比** |

如果要在本地示例中启用 `/help`，请先检查待保存的文件，再选择**全部保存**。否则只丢弃本次练习的修改。热重载会让当前轮次用旧循环执行完毕，再在[安全挂起点](session-lifecycle.md#park-points-and-restarts)重启循环。新建对话可以单独验证修改。

## 阅读追踪

1. 在**流程图**中定位实际执行的分支。在**追踪**中找到第一个失败的操作或安全决策，先查看其耗时和错误，再分析后续事件。
2. 拖动游标查看记录的事件顺序。移动游标不会重新发出请求。消息内容是否记录取决于配置，因此无法仅凭追踪中的空白消息判断模型收到了什么。
3. 在**回放与评测**中使用**从当前对话生成**。检查缺失的内容，移除敏感信息并补充模拟响应。用 `expect` 检查回复，用 `expect_ops` 检查操作顺序。
4. 只修改一个条件，分别运行场景。先对比回复和操作顺序。模拟的 Token 数量和耗时不能用于评估线上性能。

如果渠道消息没有送达，请在**事件中心**检查消息是否被跳过或丢弃。启用内容记录前先阅读 [Studio 追踪设置](configuration.md#studio--agent-builder-playground-and-trace)。记录的文本可能含有敏感信息。
