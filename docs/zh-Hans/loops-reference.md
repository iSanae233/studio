# 循环 API

在这里查找 `sandclave:loops/v1` 的选项、返回值和失败原因。可运行的示例见[编写循环](loops.md)。`llm.chat` 和 `session.send` 等宿主调用见[操作](ops-reference.md)。

## 标准循环包（`sandclave:loops/v1`）

从 `"sandclave:loops/v1"` 导入 `{ loops }`。[标准循环](standard-loops.md)持续等待消息，直到会话结束。[辅助函数](composable-helpers.md)处理一次输入后返回。所有回调同步执行。完整参数和字段见[类型声明](../ts/standard_loops.d.ts)。

### 对话和轮次选项

`chat` 和 `turn`、`assistant` 和 `respond`、`agent` 和 `execute` 都接受 `LoopOptions`。只有 `assistant` 和 `respond` 还接受 `history`。规划阶段不调用工具。

| `LoopOptions` 字段 | 类型 | 默认值 | 范围 / 说明 |
| --- | --- | --- | --- |
| `tools` | 名称或 `ToolSpec`，可以混用 | `[]` | 在 `tools.list()` 中每项须精确匹配 `1` 个工具 |
| `maxToolRounds` | `number` | `3` | `1..8` |
| `maxToolCalls` | `number` | `8` | `1..32` |

- **输入** — 传入字符串会自动带上智能体指令。传 `ChatMessage[]` 时，请自行提供完整上下文和当前问题，按 ID 配对过去的工具调用和结果。`turn` 不修改数组，也不会重新执行历史调用。
- **选择工具** — `tools` 接受 `readonly (string | ToolSpec)[]`。传入规格时，按 `function.name` 选择工具。运行时使用当前可见的定义和处理函数。请单独[注册处理函数](standard-tools.md#start-with-one-tool)。空名称、无效条目或重复名称会触发异常。
- **查找工具** — 省略 `tools` 或传 `[]` 会跳过查找。非空列表每轮会额外查找一次，即使[代码已调用 `tools.list()`](composable-helpers.md#filter-tools-per-message)。旧版编辑器或运行时如果只接受字符串，可用 `selected.map(spec => spec.function.name)`，也可以同时更新两者。
- **上限** — 一轮可包含多个按顺序执行的调用。`maxToolCalls` 限制所有轮次合计的调用次数。模型仍可在不使用工具的情况下生成最后的答案。单个工具结果序列化为 UTF-8 后最多 16 KiB，合计最多 64 KiB。

### 问答失败

`TurnResult` 始终包含 `rounds` 和 `calls`。`ok` 为真时读取 `text`，否则查看 `reason`。在 `onText` 中返回失败结果会发送一次通用提示，发送失败不会重试。无效参数和处理函数异常仍可能抛出错误。

| `TurnFailure` 原因 | 含义 |
| --- | --- |
| `"tool_unavailable"` | 请求的工具在 `tools.list()` 中缺失或重复 |
| `"invalid_call"` | 模型发起了未请求的工具调用或参数格式无效 |
| `"tool_failed"` | `tools.run` 失败、抛出异常或结果不可用，包括单条超过 `16 KiB` 或累计超过 `64 KiB` |
| `"limit_reached"` | 模型请求的调用超出 `maxToolRounds` 或 `maxToolCalls` |
| `"model_failed"` | `llm.chat` 调用失败 |
| `"empty_response"` | 模型既未返回文本也未发起工具调用 |

### 内置行为与单次操作

| 收件循环 | 单次操作 | 约定 |
| --- | --- | --- |
| [`chat(options?)`](standard-loops.md#loopschat) | [`turn(input, options?)`](composable-helpers.md#loopsturn) | 每条非空用户消息独立调用模型。 |
| [`onText(handler)`](standard-loops.md#loopsontext) | 返回文本或 `TurnResult` | 内置循环负责发送。处理函数中可调用 `workflow` 等辅助函数。 |
| [`assistant(options?)`](standard-loops.md#loopsassistant) | [`respond(msg, options?)`](composable-helpers.md#loopsrespond) | 支持对话工具选项和 history（1–100 轮，默认 20）。需要 memory 权限和对话存储。 |
| [`agent(options?)`](standard-loops.md#loopsagent) | [`execute(goal, options?)`](composable-helpers.md#loopsexecute) | 先通过 plan 无工具规划，再执行一次有界工具对话。规划失败则停止。 |
| [`events(handlers)`](standard-loops.md#loopsevents) | [`dispatch(msg, handlers)`](composable-helpers.md#loopsdispatch) | 支持 text、request、timer、cron、boot、shellResult 和 fallback。文本返回回复，请求返回对象，其他事件自行处理，未匹配事件跳过。 |
| [`worker(handler)`](standard-loops.md#loopsworker) | [`delegate(address, payload, timeoutSeconds?)`](composable-helpers.md#loopsdelegate) | 按请求 ID 回复。委派需要 agent.request 权限和已授权联系人，默认超时 30 秒。超时或联系人错误会抛出异常。 |
| [`router(options)`](standard-loops.md#loopsrouter) | [`route(msg, options)`](composable-helpers.md#loopsroute) | 按首词或 select 函数选择 routes 中的处理函数或固定地址，未命中时使用 fallback。 |
| [`schedule(when, handler)`](standard-loops.md#loopsschedule) | [`events({ timer: handler })`](standard-loops.md#loopsevents) | 支持秒数（至少 0.1）或调度器支持的 cron 表达式。需要调度器和 session.state。每个会话使用一个定时器，保留键 sandclave.loops.v1.timer 以便重启时替换。 |

### 研究、审阅、协调与监控

以下四个方法均负责收取消息。每个方法接收一个选项对象。在组合面板中的配置方法见[行为指南](built-in-loops.md)。

| 方法 | 选项 | 真实运行时的行为 |
| --- | --- | --- |
| [`loops.researcher()`](standard-loops.md#loopsresearcher) | 可选 `count` 为 1–10，默认 5 | 需要 `net.search` 和 `llm.chat`。发送标题、HTTP(S) 链接和每条最多 1,200 个字符的摘要。无可用来源时跳过模型调用，在回复末尾补充未列出的结果链接。 |
| [`loops.reviewer({ criteria })`](standard-loops.md#loopsreviewer) | 非空审阅标准，可选 `iterations` 为 1–3，默认 1 | 生成初稿后通过 `review` 逐次修改。失败即停止，每次成功处理调用模型 2–4 次。 |
| [`loops.supervisor({ workers })`](standard-loops.md#loopssupervisor) | 1–8 个不同的 `agent:name` 地址，每项超时 `timeoutSeconds` 为 1–60 秒，默认 10 秒 | 需要 `agent.request`、联系人授权和 `llm.chat`。依次请求。发生错误、返回 `ok: false` 或缺少文本时停止。每条回复最多取 4,000 个字符参与汇总。 |
| [`loops.monitor({ query, every })`](standard-loops.md#loopsmonitor) | 非空查询、秒数或 cron 表达式。可选通知参数 `channel` 和 `replyTo` 需成对填写 | 需要 `scheduler`、`session.state` 和 `net.search`。把查询、标题和 URL 保存在 `sandclave.loops.v1.monitor`，跳过空结果和未变化的结果。通知另需 `channel.push`。 |

监控助手与 `schedule` 使用同一个定时器位置。启用通知时，首次获取结果和结果变化时先发送再写状态。发送成功后若状态写入失败，可能重复通知。搜索摘要和工作智能体回复均为外部数据，重要信息需核实来源。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.supervisor({ workers: ["agent:writer", "agent:editor"], timeoutSeconds: 10 });
}
```

调用方需设置 `can_contact: [writer, editor]`。每个工作智能体接收 `{ text }`，并返回包含非空 `text` 的对象。模拟场景在 `ops.agent.request` 中提供回复。

### 对话历史

`history` 按会话、发送者、渠道和租户身份分区。`context` 组合指令、历史和当前消息，按预算裁剪。`respond` 成功后在发送前使用 `remember` 保存文本对。若发送失败，记录仍可能存在。`recall` 在同一分区检索，默认 6 条，最多 20 条。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.events({
    text: msg => {
      const messages = loops.context(msg, 8);
      const result = loops.turn(messages);
      if (result.ok) loops.remember(msg, result.text);
      return result;
    },
    request: req => ({ text: String(req.payload.text ?? "").trim() }),
  });
}
```

### 组合步骤

- `workflow` 顺序执行 1–16 步，失败即停止。`evaluate` 修改一次，`review` 可修改 1–3 次。`retry` 仅重试无工具的模型失败，总计最多 3 次。`batch` 顺序处理最多 32 项。
- 模拟场景支持 type 为 timer 或 request。可在 ops 中为 agent.request 配置包含 payload 的 JSON 回复。模拟对话记录最多 100 条，仅在单次测试中保留。
