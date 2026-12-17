# Build a text assistant

> **Already in Studio?** [Try built-in loops](built-in-loops.md) to test a text assistant and add a command without code or a model key.

Give a new agent a model, test its loop with a mock, then send a live request. Use a development runtime where you can create agents. Keep the [Quick start](quick-start.md) agent intact for comparison.

## Choose a model

Open **Configuration → Models**. If a chat model is already available, use its name. Otherwise choose **New model**.

- Give the connection a local name such as `writing`. This is the name you select in the agent.
- Set **Provider** to the protocol your endpoint speaks and **Model** to the identifier the endpoint accepts. For a compatible gateway, set its **Base URL**.
- Supply credentials through the model configuration. Keep provider keys out of loop source, instructions and test fixtures.

A live test contacts the provider and may incur charges. Check the result before debugging agent code. Live model changes apply to this instance. Review pending changes before **Save to config** to keep them across restarts. See [model configuration](configuration.md#models--named-llm-providers) for provider-specific options.

## Create a separate agent

1. In **Projects → Agents**, choose **New agent** (or **Create your first agent**) and select **Text assistant**.
2. Open **Config** and enter an unused name such as `editor-demo`. Select your chat model and check that the agent can use `llm.chat`.
3. Choose **Test draft**. Look for **Mocked** and inspect the assertions. This runs the draft without applying it. A passing mock checks the loop's behavior with scripted responses. Your provider credentials still need a live test.

The starter delegates the conversation loop to the bundled [standard loops package](loops-reference.md#standard-loops-sandclaveloopsv1).

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop(): void {
  loops.chat();
}
```

Each message gets a fresh model request. The thread can display earlier messages even when the model receives only the latest one. For a follow-up like “make it shorter”, [include prior turns](loops.md#72-conversational-agent-with-memory) explicitly.

## Add a command before going live

Prefer to start in TypeScript? Choose **Customize replies in code** on built-in chat and follow the [`/ping` walkthrough](built-in-loops.md). The steps below create the same handler using the form.

1. Return to **Loop**. In **Compose**, choose **Add a command**. Keep `/help` and enter `Send a sentence to rewrite.` as the reply.
2. Choose **Review changes → Update draft**. Run **Test draft** to check the selected `/help` scenario. Switch to **Starter scenario** and test again to exercise the model path.
3. Use **Edit reply** to change the text or remove the command. **Undo compose edit** is available while the draft still matches the last change.

In **Loop**, look beside **Compose** to see the generated `loops.onText` handler. The command returns text directly. Other messages go to `loops.turn`. The wrapper sends the returned reply, so leave `session.send` out of the handler.

## Customize one part at a time

- Add a [standard tool](standard-tools.md) in **Compose**. Review the capabilities and skills it needs. **Update code only** keeps your current grants.
- Use **Files** to open another file. Toggle **Compose** to hide or show the guided controls without leaving the editor. When there are several calls, use **Configure a call** to select one by file and line. Fields marked **Set in code** keep their expressions. You can still edit independent literal settings.
- For recurring tasks, choose [Scheduled agent or Monitor](built-in-loops.md) in a standard draft. For custom delivery, see [how to take over the inbox](loops.md#14-composing-loops-with-sandclaveloopsv1). If composition actions are unavailable, check that Studio and the connected Runtime have matching standard libraries.

## Try a live turn

On a local runtime, **Apply** updates the running definition. **Apply & save** also writes the deployment configuration. Check the target and persistence choice before applying.

In **Playground**, select `editor-demo` and send “Rewrite this in five words or fewer: The nightly build completed successfully.” Look for `llm.chat` in **Trace**. If the turn fails, check the model name, capability and provider test first.
