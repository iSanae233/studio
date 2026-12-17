# Built-in loops

A loop tells your assistant what to do when a message arrives. Start with the built-in chat loop. It waits for a message, asks the model for a reply, sends it and waits again.

For TypeScript, use [Standard loops](standard-loops.md) to choose what receives messages and [Composable helpers](composable-helpers.md) to combine steps inside a handler.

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

Open **Projects → New agent** and search for a task or capability such as `net.search`. To switch an existing standard draft, open **Loop → Compose → Behavior**. If the panel is hidden, choose **Compose** beside **Files**. Review the TypeScript and any proposed capability changes before choosing **Update draft**.

| Behavior | What you can change | What the mock checks |
| --- | --- | --- |
| Text assistant | Commands, tools and limits | Two independent greetings |
| Assistant with history | Recent turns, tools and limits | A follow-up answer uses the first exchange |
| Task agent | Tools and limits | A plan precedes execution |
| Researcher | Number of web results | The model sees the supplied source and returns a link |
| Reviewer | Criteria and revision count | One draft plus the selected number of revisions |
| Workflow | Ordered prompts, one per line | One model call per step |
| Router | Command, worker address, timeout and fallback | A local reply and a forwarded request |
| Worker | Prompt for incoming requests | A correlated agent reply |
| Supervisor | Worker addresses and per-worker timeout | Requests in sequence followed by synthesis |
| Scheduled agent | Interval or cron expression and prompt | A timer causes a model call and a state write |
| Monitor | Schedule, query and optional destination | Two identical results produce at most one notification |
| Text handler | Reply prefix | A direct text reply without a model |
| Event handler | Fallback reply | A shell result changes the next status reply |

**File reader assistant** is Text assistant with a read-only file tool. **Workflow** uses `loops.onText` to receive text and `loops.workflow` to run the steps. The [Loop API](loops-reference.md#standard-loops-sandclaveloopsv1) describes each function.

### Read a file with a built-in tool

Start a **File reader assistant** draft. Its starter already registers `files.read`. Replace the whole entry file with this version to pin the workspace to `app` and allow one read per question. On a blank Text assistant, **Compose → Add tool** can also add the registration and the name to the selected call.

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

`tool.builtin` creates a handler with fixed arguments. `tool.set` registers it once and returns `["files_read"]`. The model sees `files_read` and supplies a path. The handler adds the workspace and byte limit. The model can also answer without calling any tool.

Paste this into **Mock scenario** and click **Test draft**. This test needs no file or model key.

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

Follow the four operations in **Results**.

1. `tools.list` finds the visible definition for `files_read`.
2. The first `llm.chat` requests `files_read({ path: "README.md" })` with call ID `read1`.
3. The loop validates the request and calls `tools.run`. The built-in handler invokes `files.read`, which is what appears in the trace.
4. The second `llm.chat` receives the result tagged `read1`. Only the file result contains `Juniper`, so the matching mock reply proves the result reached the model. The loop sends that reply once.

For a live run, choose a model that supports tool calls, grant `llm.chat`, `tools` and `files`, and give the agent access to `README.md` in workspace `app`. Include `files_read` in any explicit `skills` allowlist. A mock verifies the conversation flow. Check permissions and the actual file separately.

See [which loops accept tools](standard-loops.md#choose-tools-for-a-loop) and [how to select ToolSpec entries per message](composable-helpers.md#filter-tools-per-message).

### Try a change

1. Choose **Reviewer** and enter `Keep the answer under 40 words.` as the review criteria.
2. Set **Revision passes** to `2`. Choose **Review changes → Update draft** and inspect the call in TypeScript.
3. Open **Mock scenario**, then **Test draft**. Look for three `llm.chat` calls in **Results**. The mock checks the number of passes. Use a live model to judge the writing.

Studio updates generated mock expectations as you edit a recognized preset. Hand-edited or saved scenarios keep their own assertions. After custom edits, check which scenario is selected. If Studio cannot safely recognize the entire call, edit it in TypeScript. **Undo compose edit** restores the last reviewed change while the draft still matches it.

### Before running live

- **Models and history** — Select a model in **Config** for generation. History also needs `memory` and a dialogue store. The default is 20 recent turns, scoped by sender and session. Switching behaviors leaves saved history, registered tools and grants in place. Review the new call and remove unused permissions.
- **Search** — Configure a search provider and grant `net.search`. Researcher works from returned snippets. Follow the links to check the evidence.
- **Delegation** — For Router, create a **Worker** named `worker`. Allow `worker` in the caller’s **Config → Can contact** and grant `agent.request`. Send `/ask status`. Supervisor starts with `agent:writer` and `agent:editor`. Create both workers or change the list. Each must return a text payload.
- **Timers** — Grant `scheduler` and `session.state`. Enter seconds, `*/15 * * * *` for every 15 minutes, or `0 9 * * *` for 09:00 in the scheduler’s local time. Choose **Daemon (persistent)** for unattended runs. Scheduled agent writes its last successful reply to `report`.
- **Notifications** — Monitor records the top search result. Leave both destination fields blank for state only. Supply both a channel and recipient, then review `channel.push` to send the first result and later changes.

**Test draft** simulates services and delivers timer events immediately. A passing mock cannot verify provider access, contacts, real clock timing or channel delivery. Check these in your deployment before relying on a live run.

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

Use a preset to adjust settings in Compose. For a worked TypeScript example, open **Loop → Recipes** and search by task. Review the source, scenario and required grants. Inserting a recipe replaces the entry file in the draft and adds a mock scenario. Check **Config** before running live.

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
