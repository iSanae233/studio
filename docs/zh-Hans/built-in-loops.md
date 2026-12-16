# 内置循环

循环决定助手收到消息后要做什么。内置对话循环会等待消息、向模型提问、发送回复，然后继续等待。

## 不写代码，先试一次

1. 在**概览**选择**新建草稿**，打开文本助手。这次测试可以先不填名称，也不必配置模型。
2. 点击**测试草稿**，查看模拟执行结果是否通过。Studio 提供示例消息和模拟模型回复。打开**模拟场景**即可查看示例对话。
3. 选择**添加命令**。保留 `/help`，填写回复 `Send me a sentence to rewrite.`，然后点击**预览修改 → 更新草稿**。
4. 再次点击**测试草稿**。当前选中的 `/help` 测试应显示你填写的原文。切回初始场景即可再次测试普通消息。

现在有两条路径。消息完全匹配 `/help` 时，助手直接返回固定回复，无需调用模型。其他消息继续交给模型。用**编辑回复**修改答案。你可以先停在这里，或[连接真实模型](build-an-assistant.md)。

**想自己改代码？** 打开**循环**，直接修改**组合**旁的 TypeScript。两处修改都会更新同一份草稿。点击**组合**可以收起或显示引导面板，点击**文件**可浏览其他文件，在**结果面板**中查看诊断和测试记录。

**下次继续编辑**。在**配置**中选择未使用的名称和模型，然后点击**应用并保存**。在**概览**中点击智能体旁的**编辑**，即可回到**循环**。可以在**组合**中修改回复，也可以直接编辑代码再测试。测试不会覆盖已保存的智能体。

**找不到新建草稿？** 请先连接兼容的运行时。如果看到**浏览模板**，请查看此运行时提供的助手模板。连接步骤见[安装和连接](getting-started.md)。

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

对话循环和文本处理函数都会跳过空白消息和其他事件。若需处理定时器、后台任务结果或自行控制发送，请[编写自己的收件循环](loops.md#14-composing-loops-with-sandclaveloopsv1)。模型部分仍可使用 `loops.turn`。

如需对话历史，请向 `loops.turn` 传入完整消息数组，包括指令和当前消息。记忆、限制与错误处理详见[记忆](memory.md)和[循环 API](loops-reference.md#standard-loops-sandclaveloopsv1)。
