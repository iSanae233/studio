# Built-in loops

A loop tells your assistant what to do when a message arrives. Start with the built-in chat loop. It waits for a message, asks the model for a reply, sends it and waits again.

## Try it without writing code

1. In **Overview**, choose **Start a draft**. Studio opens a Text assistant. You can leave the name and model alone for this test.
2. Click **Test draft**. Look for **Mocked** and **Passed**. Studio supplies both the messages and simulated model replies. Open **Mock scenario** to see the sample conversation.
3. Choose **Add a command**. Keep `/help`, enter `Send me a sentence to rewrite.` as the reply, then click **Review changes → Update draft**.
4. Click **Test draft** again. The selected `/help` test should show your exact reply. Choose **Starter scenario** to test ordinary messages again.

You now have two paths. An exact `/help` gets your fixed reply without asking the model. Other messages still go to chat. Use **Edit reply** to change the answer. You can stop here or [connect a live model](build-an-assistant.md).

**Want to change the code?** Choose **Edit source** to edit the generated TypeScript. Choose **Show workspace** when you need another file, diagnostics or test history. **Focus** brings you back. Switching views keeps your edits and mock results without saving or running the agent.

**Pick up where you left off.** In **Config**, choose an unused name and a model, then click **Apply & save**. To reopen the assistant, choose **Edit** beside its name in **Overview**. You’ll return to **Compose**, where you can change a reply or choose **Edit source**. **Test draft** checks your changes without replacing the saved agent.

**Missing Start a draft?** Connect Studio to a compatible runtime. If you see **Browse templates**, check which assistants that runtime offers. [Setup and connections](getting-started.md) covers connecting Studio.

## What changed in the code?

Choose **Edit source** to explore the draft. Each example below is a complete alternative for the loop file. Keep one `loop()` per entry file.

### `loops.chat`

Use this when instructions are enough. Each request includes the agent’s instructions and the latest user text. Earlier messages displayed in chat are not included automatically.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.chat();
}
```

### `loops.onText`

This is what adding a command does. The handler runs once for each nonblank user text. Return a string to reply directly or return a model turn. The wrapper sends the reply for you.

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

A turn handles one model request and any follow-up tool calls. It returns the result to your code. You can decide which messages get tools. In this example, only messages starting with `/docs ` can use the file reader.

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

`tool.set` registers the reader once and returns the names the model uses. For live file access, configure a workspace, enable `llm.chat`, `tools` and `files`, and allow `files_read` if you restrict skills. See [Standard tools](standard-tools.md).

In **Compose**, choose a call by file and line. Changing the first call’s limit leaves the second one alone. **Set in code** means you edit that expression in the source. Here, changing `reader` affects every call that uses it.

## When to write your own inbox

Both chat and text handlers skip blank messages and other events. For timers, background job results or direct control over sending, [write your own inbox](loops.md#14-composing-loops-with-sandclaveloopsv1). You can keep calling `loops.turn` for just the model work.

For conversation history, pass a complete message array to `loops.turn`, including instructions and the current message. See [memory](memory.md) and the [loop API](loops-reference.md#standard-loops-sandclaveloopsv1) for limits and failure handling.
