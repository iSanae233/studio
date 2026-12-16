# Build a text assistant

Give a new agent a model, test its loop with a mock, then send a live request. Use a development runtime where you can create agents. Keep the [Quick start](quick-start.md) agent intact for comparison.

## Choose a model

Open **Configuration → Models**. If a chat model is already available, use its name. Otherwise choose **New model**.

- Give the connection a local name such as `writing`. This is the name you select in the agent.
- Set **Provider** to the protocol your endpoint speaks and **Model** to the identifier the endpoint accepts. For a compatible gateway, set its **Base URL**.
- Supply credentials through the model configuration. Keep provider keys out of loop source, instructions and test fixtures.

A live test contacts the provider and may incur charges. Check the result before debugging agent code. Live model changes apply to this instance. Review pending changes before **Save to config** to keep them across restarts. See [model configuration](configuration.md#models--named-llm-providers) for provider-specific options.

## Create a separate agent

1. In **Projects → Agents**, choose **New agent** (or **Create your first agent**) and select **Text assistant**.
2. Use an unused name such as `editor-demo`. Select your chat model and check that the agent can use `llm.chat`.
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

## Try a live turn

On a local runtime, **Apply** updates the running definition. **Apply & save** also writes the deployment configuration. Check the target and persistence choice before applying.

In **Playground**, select `editor-demo` and send “Rewrite this in five words or fewer: The nightly build completed successfully.” Look for `llm.chat` in **Trace**. If the turn fails, check the model name, capability and provider test first.

## Decide how much code to own

- **Offer a tool.** In **Compose**, select a [standard tool](standard-tools.md), inspect its arguments and review the proposed capabilities and skills. **Review changes → Update draft** lets you inspect the code before applying. Grant only what the task needs.
- **Handle a command yourself.** Choose **Add a command**, enter a reply for `/help`, review the change and click **Test draft**. Edit the reply in Compose or open the generated [`loops.onText` handler](loops.md#14-composing-loops-with-sandclaveloopsv1) to write custom routing. Other messages still go to `loops.turn`.
- **Check a change.** [Test a draft](testing.md) before applying. If Compose is unavailable, check the connected runtime's standard loop catalogue against your Studio build.
