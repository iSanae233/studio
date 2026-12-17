# 智能体如何工作

假设有一个能检查项目 README 的助手。两个人可以同时向它提问。他们使用同一份智能体定义，各自的会话则独立等待消息、记录工作进度。

可以打开[文件读取示例](loops.md#let-one-branch-read-a-file)，比较 `/help` 和 `/docs What is the release name in README.md?` 的处理过程。

## 跟踪一条消息

1. **渠道**接收消息。开发时可以在调试台发送消息。对外提供服务时，可以使用 Webhook 或 [OpenAI 兼容 API](openai-api.md) 作为渠道。
2. **路由器**选择会话键。智能体和会话键共同标识一个**会话**。在调试台新建对话就会开启独立会话。
3. **循环**通过 [`session.inbox()`](ops-reference.md#sessioninbox) 收到消息。这个 TypeScript 函数决定直接回复、调用模型、使用工具，还是跳过本轮。
4. **运行时**检查权限并执行请求的操作。[`session.send()`](ops-reference.md#sessionsend) 通过当前渠道回复。随后循环可以继续等待下一条消息。

模型提供商处理循环发出的请求。配置提供商不会自动开放接收消息的端点。你也可以对外提供完全由代码生成回复的智能体，例如[回显示例](quick-start.md)。

## 选择要保留的数据

会话的生命周期可以比 JavaScript 虚拟机更长。空闲会话可能被卸载，后续消息可以让循环从头开始执行。[Shell 作业](shell-jobs.md)按需启动，有独立的生命周期。

| 助手需要的数据 | 保存位置 |
| --- | --- |
| 正在处理的一行文本 | 本轮的局部变量 |
| 待完成的检查任务 ID | 本次对话的[会话状态](session-lifecycle.md#sessionstate) |
| 可检索的偏好 | 具有合适用户范围的[记忆方案](memory.md#profiles) |
| 按键查找的结构化记录 | 带作用域的[存储表](session-lifecycle.md#raw-stores) |
| README 和修订记录 | [项目文件](session-lifecycle.md#files) |

如果重启后仍需访问数据，请先检查[存储后端](memory.md#backends)。进程退出时，易失性存储中的数据会丢失。

## 选择最小权限

如果要检查指定的 README，循环可凭 `files` 能力直接调用 [`files.read`](ops-reference.md#filesread)。如果希望由模型决定何时读取，请注册[标准工具](standard-tools.md#filesread)，并检查工具策略和技能。这两种方式都无需启动 Shell。添加操作前请检查[能力](session-lifecycle.md#capabilities)。
