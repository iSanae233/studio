# 快速入门

在本地启动智能体，发送 `hello`，确认收到 `echo: hello`。接着把这次对话变成可以重复运行的测试。你需要 Studio 和运行时，无需模型密钥。

## 启动运行时

**桌面版** · 在**本地工作区**中选择**在本机启动**。Studio 会启动内置的运行时并自动连接。接下来就可以[发送消息](#send-a-message)。如需单独运行服务器或使用浏览器客户端，请继续阅读下文。

在 Studio 里编写和测试智能体，代码由**运行时**执行。打开终端，进入[运行时可执行文件](getting-started.md#install-guide)所在的目录，首次启动时执行以下命令。

```bash
./sandclave init first-agent
./sandclave run -config first-agent
```

保持终端开启。初始化命令会创建名为 `echo` 的智能体，运行时启动后监听 `127.0.0.1:8080`。下次启动只需执行第二条命令。

> **已经连接？** 如果开发环境里有初始的 `echo` 智能体，可以直接[发送消息](#send-a-message)。如果已有可用的模型，也可以从[创建文本助手](build-an-assistant.md)开始。

## 连接 Studio

1. 如果正在离线阅读，请选择**返回连接**。
2. 将**实例 URL** 设为 `http://127.0.0.1:8080`，在**管理令牌**栏填入启动时打印的令牌。如果已配置操作员令牌或 `ADMIN_TOKEN`，请使用相应的令牌。
3. 选择**连接**。进入**项目工作台 → 智能体**，确认列表中有 `echo`。如果连接失败，请[检查地址和令牌](getting-started.md#troubleshooting)。

## 发送消息

进入**调试台**，选择 `echo`，发送 `hello`。你应该会收到 **echo: hello**。打开**追踪**查看这一轮的执行过程。窗口较窄时，先选择**检查**。

下面是 `first-agent/loops/echo.ts` 中的循环。循环每执行一次，就处理一条消息。

```ts
// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    session.send("echo: " + (msg.text || ""));
  }
}
```

[`session.inbox()`](ops-reference.md#sessioninbox) 等待消息，[`session.send()`](ops-reference.md#sessionsend) 回复发送者，随后循环继续等待。期间无需调用模型，也无需启动 Shell。

## 测试回复

进入**调试台 → 回放与评测**，用以下场景替换示例 YAML，选择**运行场景**。

```yaml
agent: echo
messages:
  - text: hello
expect:
  - "echo: hello"
```

确认断言通过。只把预期回复改成 `"hello"`，再运行一次。失败结果会显示前缀造成的差异。继续之前，记得恢复原来的预期值。

## 下一步

- [在 Studio 中添加命令](built-in-loops.md)，无需保存就能检查回复。
- [用 TypeScript 编写循环](loops.md)，让助手读取文件。
- [跟踪一条消息](concepts.md)，了解会话保存什么，以及何时会启动 Shell。
