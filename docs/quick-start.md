# Quick start

Test a personal assistant without a model key. Connect a tool-capable model when you want it to edit files, run sandboxed commands, fetch web pages or remember preferences.

## Start the runtime

**Desktop** · Under **Local workspaces**, choose **Start locally**. Studio starts the included server and connects automatically. [Send a message](#send-a-message). For a separate server or the browser client, continue below.

Studio is where you edit and test agents. The **runtime** runs their code. With the [runtime binary](getting-started.md#install-guide) in your current folder, open a terminal and run these commands once.

```bash
./sandclave init first-agent
./sandclave run -config first-agent
```

Leave the terminal open. The starter creates an agent named `assistant` and listens on `127.0.0.1:8080`. On subsequent starts, run only the second command.

> **Already connected?** If your development runtime has the starter `assistant`, [send a message](#send-a-message). If it has a model instead, [build a text assistant](build-an-assistant.md).

## Connect Studio

1. If you're reading offline, choose **Back to connect**.
2. Set **Instance URL** to `http://127.0.0.1:8080` and enter the **Admin token** printed at startup. If you configured an operator token or `ADMIN_TOKEN`, use that instead.
3. Choose **Connect**. Open **Projects → Agents** and look for `assistant`. If you can't connect, [check the address and token](getting-started.md#troubleshooting).

## Send a message

In **Playground**, select `assistant` and send `/help`. The command runs locally. For live chat, add a tool-capable model under **Configuration → Models**, select it in the agent’s **Config** tab and apply the change.

Try “Remember that I prefer short replies.” In a new thread ask “How do I like my replies?” Inspect the trace for `memory_write` and `memory_recall`.

`loops.respond` includes up to 12 recent turns from this conversation within the token budget and saves successful exchanges. The model can also save long-term facts by key and search them by keyword within the same memory scope. Both layers use SQLite without embeddings. Inspect the editable `default` profile in [Configuration → Memory](memory.md#starter-profile).

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

const toolsForAssistant = tool.set([
  "preset.coding", "files.meta", "http.get", "memory.write",
  tool.builtin("memory.recall", { fixed: { store: "facts", k: 6 } }),
]);

function loop() {
  loops.onText(msg => {
    if (msg.text.trim() === "/help") return "I can remember preferences, edit files, run commands and fetch web pages.";
    if (!agent.info().model) return "Choose a chat model for this agent to get started. Send /help to see what I can do.";
    return loops.respond(msg, { history: 12, tools: toolsForAssistant, maxToolRounds: 6, maxToolCalls: 12 });
  });
}
```

## Test the reply

Open `assistant` in **Projects → Agents** and choose **Test draft**. The starter scenario calls `/help`, simulates a read of README.md and asks a follow-up. Look for `Juniper` in both model replies. The test uses a mock model and file, leaving the live project untouched.

## Where to go next

- [Add a command in Studio](built-in-loops.md) and check the reply without saving.
- [Write a loop in TypeScript](loops.md) and let the assistant read a file.
- [Follow a message](concepts.md) to see what a session remembers and when a shell runs.
