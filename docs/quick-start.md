# Quick start

> **Already in Studio?** [Try built-in loops](built-in-loops.md) to test a text assistant and add a command without code or a model key.

Send a message to a local agent, inspect its reply in Studio and turn that exchange into a repeatable test. You can do all three without a model key.

## Start the runtime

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

- [Follow a message](concepts.md) through the router, session and loop.
- [Build a text assistant](build-an-assistant.md) to let a model write the reply.
- [Test and debug](testing.md) to change a draft without touching the live agent.
- [Write a loop](loops.md) to control routing, state and retries in TypeScript.
- [Look up an operation](ops-reference.md) or [open the TypeScript declarations](ts/af.d.ts).
