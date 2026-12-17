# 内置循环

循环决定助手收到消息后要做什么。内置对话循环会等待消息、向模型提问、发送回复，然后继续等待。

编写 TypeScript 时，可在[标准循环](standard-loops.md)中选择收件方式，再用[可组合辅助函数](composable-helpers.md)在处理函数内串联多个步骤。

## 不写代码，先试一次

1. 在**概览**选择**新建草稿**，打开文本助手。这次测试可以先不填名称，也不必配置模型。
2. 点击**测试草稿**，查看模拟执行结果是否通过。Studio 提供示例消息和模拟模型回复。打开**模拟场景**即可查看示例对话。
3. 选择**添加命令**。保留 `/help`，填写回复 `Send me a sentence to rewrite.`，然后点击**预览修改 → 更新草稿**。
4. 再次点击**测试草稿**。当前选中的 `/help` 测试应显示你填写的原文。切回初始场景即可再次测试普通消息。

现在有两条路径。消息完全匹配 `/help` 时，助手直接返回固定回复，无需调用模型。其他消息继续交给模型。用**编辑回复**修改答案。你可以先停在这里，或[连接真实模型](build-an-assistant.md)。

**想自己改代码？** 打开**循环**，直接修改**组合**旁的 TypeScript。两处修改都会更新同一份草稿。点击顶部工具栏中**文件**旁的**组合**，即可收起或重新打开引导面板。在**结果面板**中查看诊断和测试记录。

**下次继续编辑**。在**配置**中选择未使用的名称和模型，然后点击**应用并保存**。在**概览**中点击智能体旁的**编辑**，即可回到**循环**。可以在**组合**中修改回复，也可以直接编辑代码再测试。测试不会覆盖已保存的智能体。

**找不到新建草稿？** 请先连接兼容的运行时。如果看到**浏览模板**，请查看此运行时提供的助手模板。连接步骤见[安装和连接](getting-started.md)。

## 选择行为

打开**项目 → 新建智能体**，按任务或权限（如 `net.search`）搜索。对于标准草稿，可在**循环 → 组合 → 行为**中切换。如果面板已收起，点击**文件**旁的**组合**。先检查 TypeScript 差异和新增权限，再选择**更新草稿**。

| 行为 | 可调整的设置 | 模拟场景验证的内容 |
| --- | --- | --- |
| 文本助手 | 命令、工具和限制 | 两次问候分别处理 |
| 记忆助手 | 历史轮数、工具和限制 | 第二轮用到第一轮的回复 |
| 任务智能体 | 工具和限制 | 先规划再执行 |
| 研究助手 | 搜索结果数 | 模型收到来源并返回链接 |
| 审阅助手 | 审阅标准和修改次数 | 初稿和指定次数的修改 |
| 工作流 | 按顺序填写提示词，每行一个 | 每一步调用一次模型 |
| 路由助手 | 命令、工作智能体地址、超时和默认回复 | 本地回复和转发请求 |
| 工作智能体 | 处理请求的提示词 | 根据请求 ID 回复 |
| 协调智能体 | 工作智能体地址列表与单次超时 | 依次请求并汇总回复 |
| 定时智能体 | 秒数或 cron 表达式、提示词 | 定时事件触发模型调用和状态写入 |
| 监控助手 | 时间、关键词和可选通知目标 | 两次相同的结果最多通知一次 |
| 文本处理器 | 回复前缀 | 无需模型即可回复 |
| 事件处理器 | 默认回复 | Shell 任务的结果改变下一次状态回复 |

文件读取助手是带只读文件工具的文本助手。工作流使用 `loops.onText` 收取用户文本，再用 `loops.workflow` 执行步骤。各函数的用法见[循环 API](loops-reference.md#standard-loops-sandclaveloopsv1)。

### 用内置工具读取文件

新建**文件读取助手**草稿。模板已注册 `files.read`。用下方代码替换整个入口文件，将工作区固定为 `app`，每个问题最多允许读取一次文件。从空白文本助手开始时，也可以通过**组合 → 添加工具**注册工具，并将工具名加入选中的调用。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const reader = tool.set([
  tool.builtin("files.read", { fixed: { workspace: "app", max_bytes: 2048 } }),
]);

function loop() {
  loops.chat({ tools: reader, maxToolCalls: 1 });
}
```

`tool.builtin` 创建带固定参数的处理函数。`tool.set` 注册一次并返回 `["files_read"]`。模型看到的名称是 `files_read`，只需提供路径。处理函数会补上工作区和字节上限。模型也可以直接回答，不调用工具。

将下方内容粘贴到**模拟场景**，点击**测试草稿**。测试无需真实文件或模型密钥。

```yaml
messages:
  - text: What is the release name in README.md?
llm:
  - match: Juniper
    text: The release is Juniper.
  - tool_calls:
      - id: read1
        name: files_read
        args: { path: README.md }
ops:
  files.read: '{"ok":true,"content":"Release name = Juniper","truncated":false}'
expect: ["The release is Juniper."]
expect_ops_exact: [tools.list, llm.chat, files.read, llm.chat]
```

在**结果**中依次查看四个操作。

1. `tools.list` 查找当前可见的 `files_read` 定义。
2. 第一次 `llm.chat` 请求执行 `files_read({ path: "README.md" })`，调用 ID 为 `read1`。
3. 循环校验请求并调用 `tools.run`。内置处理函数执行 `files.read`，因此轨迹中显示的是宿主操作 `files.read`。
4. 第二次 `llm.chat` 收到带有 `read1` 的工具结果。只有文件结果中包含 `Juniper`，因此命中这条模拟回复说明工具结果已传给模型。循环只发送一次最终回复。

真实运行时，请选择支持工具调用的模型，授予 `llm.chat`、`tools` 和 `files` 权限，并确保智能体能读取 `app` 工作区中的 `README.md`。如果设置了 `skills` 允许列表，需包含 `files_read`。模拟场景验证对话流程，实际权限与文件访问需单独检查。

参见[哪些循环支持工具](standard-loops.md#choose-tools-for-a-loop)和[按消息筛选 ToolSpec](composable-helpers.md#filter-tools-per-message)。

### 试着修改一次

1. 选择**审阅助手**，把审阅标准改为“回答不超过 40 字”。
2. 将修改次数设为 `2`，选择**预览修改 → 更新草稿**，查看 TypeScript 中的调用。
3. 打开**模拟场景**，点击**测试草稿**。在结果中查看三次 `llm.chat` 调用，分别对应初稿和两次修改。模拟测试可验证调用次数，评估文案质量还需连接真实模型。

修改可识别的预设后，Studio 会更新自动生成的预期结果。手动编辑或保存的场景保留原有断言。自定义代码后请检查当前选择的场景。Studio 无法安全识别整个调用时，请在 TypeScript 中编辑。草稿未继续变化时可以撤销上次组合修改。

### 上线前的设置

- **模型与历史** — 在配置中选择生成模型。记忆助手还需 `memory` 权限和对话存储，默认按会话和发送者读取最近 20 轮。切换行为会保留历史、工具注册和权限，请检查并移除不再需要的权限。
- **搜索** — 配置搜索服务并授予 `net.search`。研究助手读取搜索摘要，请打开链接核实依据。
- **委派** — 新建名为 `worker` 的工作智能体。在路由助手的**配置 → 可联系**中允许 `worker`，授予 `agent.request`，然后发送 `/ask status`。协调智能体默认请求 `agent:writer` 和 `agent:editor`。创建这两个智能体或修改列表，每个都要返回含有文本的对象。
- **定时** — 授予 `scheduler` 和 `session.state`。可直接填秒数，或用 `*/15 * * * *` 表示每 15 分钟一次，用 `0 9 * * *` 表示调度器所在时区的每天 09:00。无人值守时启用**常驻运行（persistent）**。定时智能体把最近一次成功的回复写入 `report`。
- **通知** — 监控助手记录首条搜索结果。两个目标字段留空时只记录状态。填写频道和接收方并确认 `channel.push` 权限后，首次获取结果或结果变化时发送通知。

**测试草稿**使用模拟服务并立即投递定时事件。真实服务、联系人权限、触发时间和频道投递都需要在部署环境中验证。

### 在添加代码时保留历史

先选择记忆助手，再添加 `/help`。固定命令直接回复，不调用模型或读写历史。普通消息继续调用 `respond`。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Ask about this project.";
    return loops.respond(msg, { history: 6 });
  });
}
```

任务智能体的普通消息会调用 `loops.execute(msg.text)`。在更多代码选项中可展开收件循环。如果选项来自变量，请在源码中修改。

### 从示例开始

打开循环示例，搜索路由、协作、定时、检索或审阅，预览代码和模拟场景。插入示例会替换草稿入口文件，请先检查差异和权限。

- 路由命令示例在本地处理 `/help`，将 `/ask` 发送给工作智能体。运行前请配置获准联系的地址。
- 多事件示例同时处理聊天和后台任务。定时报表和变化监测使用会话定时器。无人值守时请配置常驻智能体。
- 撰写与审阅可组合提示词和函数。协调工作智能体示例会汇总两次回复。网页研究需要搜索引擎，检索历史对话需要可搜索的存储。

## 从内置对话开始写代码

如果已经添加了 `/help`，打开**循环**。草稿里已经有 `loops.onText`。在 `return loops.turn(...)` 之前添加 `if (msg.text === "/ping") return "pong";`，然后跳到第 3 步。

1. 如果还是内置文本助手，选择**用代码自定义回复**。预览差异后选择**更新草稿**。Studio 会保留工具设置和限制，并打开回复处理函数。
2. 找到光标所在的 `/ping` 示例行，删除行首的 `//`。保存前即可测试。
3. 点击 `/ping` 旁的**测试**。确认回复为 `pong`。再选择**起步场景 → 测试草稿**，检查普通消息是否仍然交给模型。
4. 可以继续用**编辑回复**修改开头的固定命令。如果后面添加了自定义逻辑，请在源码中添加新分支。Studio 只识别自定义逻辑之前的连续固定命令。

`loops.onText` 负责接收消息和发送回复。仅在需要自己处理收件箱和发送逻辑时，才从内置对话的**更多代码选项**中选择**将对话展开为可编辑的 TypeScript**。

## 代码有哪些变化？

打开**循环**查看草稿。以下每个示例都可单独作为完整的循环文件。每个入口文件只需一个 `loop()`。

### `loops.chat`

如果只需设置助手的指令，就用这个循环。每次请求包含助手指令和最新的用户文本。对话中显示的历史消息不会自动传给模型。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

### `loops.onText`

添加命令后，助手会对每条非空用户文本运行一次处理函数。返回字符串就能直接回复，也可以返回模型轮次的结果。内置循环负责发送。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Send me a sentence to rewrite.";
    return loops.turn(msg.text);
  });
}
```

### `loops.turn`

一个轮次处理一次模型请求和后续工具调用，把结果交给你的代码。你可以决定哪些消息能使用工具。以下示例仅向以 `/docs ` 开头的消息提供文件读取工具。

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const reader = tool.set(["files.read"]);

function loop() {
  loops.onText(msg => {
    if (msg.text.startsWith("/docs ")) {
      return loops.turn(msg.text, { tools: reader, maxToolCalls: 2 });
    }
    return loops.turn(msg.text);
  });
}
```

`tool.set` 注册一次工具并返回模型使用的名称。真实读取文件前，请配置工作区，启用 `llm.chat`、`tools` 和 `files` 能力。如果限制了技能，还要允许 `files_read`。详见[标准工具](standard-tools.md)。

在**组合**面板中按文件和行号选择调用。修改第一个调用的限制不会影响第二个。**由代码设置**表示该表达式需要在源码里修改。在这个例子中，修改 `reader` 会影响所有引用它的调用。

## 什么时候需要自行接收消息

处理多种事件可使用 `loops.events`。如果要[自行接收消息](loops.md#14-composing-loops-with-sandclaveloopsv1)，可在收件循环中调用 `loops.dispatch` 或单独的辅助函数。详见[循环 API](loops-reference.md#standard-loops-sandclaveloopsv1)。
