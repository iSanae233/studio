# Built-in loops

A loop tells your assistant what to do when a message arrives. Start with the built-in chat loop. It waits for a message, asks the model for a reply, sends it and waits again.

## Try it without writing code

1. In **Overview**, choose **Start a draft**. Studio opens a Text assistant. You can leave the name and model alone for this test.
2. Click **Test draft**. Look for **Mocked** and **Passed**. Studio supplies both the messages and simulated model replies. Open **Mock scenario** to see the sample conversation.
3. Choose **Add a command**. Keep `/help`, enter `Send me a sentence to rewrite.` as the reply, then click **Review changes → Update draft**.
4. Click **Test draft** again. The selected `/help` test should show your exact reply. Choose **Starter scenario** to test ordinary messages again.

You now have two paths. An exact `/help` gets your fixed reply without asking the model. Other messages still go to chat. Use **Edit reply** to change the answer. You can stop here or [connect a live model](build-an-assistant.md).

**Want to change the code?** Open **Loop**. The TypeScript beside **Compose** is already editable. Changes you make in either place update the same draft. Use **Compose** beside **Files** in the top toolbar to hide or reopen the panel. Open **Results** to inspect diagnostics and test history.

**Pick up where you left off.** In **Config**, choose an unused name and a model, then click **Apply & save**. To reopen the assistant, choose **Edit** beside its name in **Overview**. On **Loop**, change a reply in **Compose** or edit the code directly. **Test draft** checks your changes without replacing the saved agent.

**Missing Start a draft?** Connect Studio to a compatible runtime. If you see **Browse templates**, check which assistants that runtime offers. [Setup and connections](getting-started.md) covers connecting Studio.

## Choose a behavior

Start with **Projects → New agent**. You can also use **Compose → Behavior** on a simple text draft. Review the change before updating your draft. Keep **Text assistant** if every question stands on its own.

| Pick | What happens | Try it |
| --- | --- | --- |
| Text assistant | `loops.chat()` replies independently to each message. | Test two greetings. |
| Assistant with history | `loops.assistant()` recalls recent replies for this sender and saves successful exchanges. | Click **Test draft**. The second question needs the project name from the first reply. Change **Recent turns** under **Limits**. |
| Task agent | `loops.agent()` first asks the model for a plan, then uses a bounded turn to work on the goal. | Try the welcome message scenario. Inspect the two model calls in **Results**. |

Switching to history can propose the `memory` capability. Check the dialogue store in **Config** before live use. Switching away stops automatic history for new messages. Previously saved records and grants remain. A task agent uses at least two model calls on success. Use **Add tool** to offer specific tools. Existing access rules still apply.

### Keep history when adding code

Select **Assistant with history** and click **Add a command**. Enter `/help` and a reply, review the change, then update the draft. Studio keeps the history option and moves the everyday reply into `respond`. Your command bypasses both the model and memory.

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

For a task agent the fallback is `loops.execute(msg.text)`. To control the inbox and delivery yourself, choose **More code options → Expand loop into TypeScript** on a simple draft. If your options come from a variable, edit them in code. Studio leaves custom expressions intact.

### Start from a recipe

Open **Loop → Recipes** and search by task. Review the source, scenario and required grants. Inserting a recipe replaces the entry file in the draft and adds a mock scenario. Check **Config** before running live.

- **Route a command** handles local commands and forwards a request to a fixed worker. **Answer agent requests** shows the receiving end. Configure authorized contacts before connecting them.
- **Handle multiple events** mixes chat with background job results. **Scheduled report** and **Monitor changes** use session timers. For unattended runs configure a persistent agent.
- **Write and review** chains prompts and functions. **Coordinate workers** combines two replies. **Research with sources** uses web search. **Search past conversations** needs a searchable dialogue store.

## Write your first custom reply

Already added `/help`? Look in **Loop**. You already have a `loops.onText` handler. Insert `if (msg.text === "/ping") return "pong";` just before `return loops.turn(...)` and skip to step 3.

1. On an unchanged Text assistant, choose **Customize replies in code**. Review the diff and choose **Update draft**. Studio opens the reply handler and keeps the existing tools and limits.
2. Remove the leading `//` from the highlighted `/ping` example. You can test the change immediately.
3. Click **Test** beside `/ping` and check for `pong`. Then choose **Starter scenario → Test draft** to check that ordinary messages still reach the model.
4. Try **Edit reply** on a fixed command. You can keep editing consecutive fixed replies at the start of the handler after adding custom logic below them. Add further branches in the source once the handler mixes both.

`loops.onText` receives messages and sends the reply you return. If you also want to control the inbox and delivery, start from built-in chat and choose **More code options → Expand chat into editable TypeScript**.

## What changed in the code?

Open **Loop** to explore the draft. Each example below is a complete alternative for the loop file. Keep one `loop()` per entry file.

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

Start with `loops.events` for timers, agent requests and background job results. If you need to control when to receive messages, [write your own inbox](loops.md#14-composing-loops-with-sandclaveloopsv1) and call `loops.dispatch` or individual helpers. See the [loop reference](loops-reference.md#standard-loops-sandclaveloopsv1) for context, delivery and failure handling.
