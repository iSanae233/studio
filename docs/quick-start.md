# Quick start

Run a local agent, send `hello` and check for `echo: hello`. Then turn the exchange into a test you can run again. You need Studio and the runtime. No model key is required.

## Start the runtime

**Desktop** · Under **Local workspaces**, choose **Start locally**. Studio starts the included server and connects automatically. [Send a message](#send-a-message). For a separate server or the browser client, continue below.

Studio is where you edit and test agents. The **runtime** runs their code. With the [runtime binary](getting-started.md#install-guide) in your current folder, open a terminal and run these commands once.

```bash
./sandclave init first-agent
./sandclave run -config first-agent
```

Leave the terminal open. The starter creates an agent named `echo` and listens on `127.0.0.1:8080`. On subsequent starts, run only the second command.

> **Already connected?** If your development runtime has the starter `echo`, [send a message](#send-a-message). If it has a model instead, [build a text assistant](build-an-assistant.md).

## Connect Studio

1. If you're reading offline, choose **Back to connect**.
2. Set **Instance URL** to `http://127.0.0.1:8080` and enter the **Admin token** printed at startup. If you configured an operator token or `ADMIN_TOKEN`, use that instead.
3. Choose **Connect**. Open **Projects → Agents** and look for `echo`. If you can't connect, [check the address and token](getting-started.md#troubleshooting).

## Send a message

Open **Playground**, select `echo` and send `hello`. You should receive **echo: hello**. Open **Trace** (under **Inspect** in a narrow window) to see the turn.

Here is the loop in `first-agent/loops/echo.ts`. Each trip around the loop handles one message.

```ts
// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    session.send("echo: " + (msg.text || ""));
  }
}
```

[`session.inbox()`](ops-reference.md#sessioninbox) waits for a message. [`session.send()`](ops-reference.md#sessionsend) replies to its sender. The loop then waits again. It needs neither a model call nor a running shell.

## Test the reply

In **Playground → Replay & Eval**, replace the sample YAML with this scenario and choose **Run scenario**.

```yaml
agent: echo
messages:
  - text: hello
expect:
  - "echo: hello"
```

Check that the assertion passes. Change only the expected reply to `"hello"` and run it again. The failure shows exactly what the prefix changed. Restore the original expectation before continuing.

## Where to go next

- [Add a command in Studio](built-in-loops.md) and check the reply without saving.
- [Write a loop in TypeScript](loops.md) and let the assistant read a file.
- [Follow a message](concepts.md) to see what a session remembers and when a shell runs.
