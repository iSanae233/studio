# Test and debug

Give the [starter agent](quick-start.md) a `/help` command. Check both branches before changing the live agent, then use a trace to diagnose a real turn.

## Test both paths of a text assistant

If you added `/help` in [Build a text assistant](build-an-assistant.md), open **Mock scenario** to inspect the generated check. To exercise the fallback too, replace the scenario with this one. Once you edit the YAML, your expected replies take precedence over generated defaults. Review them when you change a command.

```yaml
messages:
  - text: /help
  - text: Rewrite this sentence.
llm:
  - text: A shorter sentence.
expect:
  - "Send a sentence to rewrite."
  - "A shorter sentence."
expect_ops: [llm.chat]
```

Choose **Test draft**. The command supplies the first reply and the mocked model supplies the second. Rerun after changing the source. The separate `echo` exercise below shows how to handle the inbox and delivery yourself.

## Edit the draft

In **Projects → Agents**, open the loop file for `echo`. In the editor, replace the starter loop with this draft. Leave it unsaved.

```ts
// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    if (msg.text === "/help") {
      session.send("Send text to echo it.");
      continue;
    }
    session.send("echo: " + msg.text);
  }
}
```

The second `continue` returns to the inbox after the help reply. Without it, the same turn would also reach the echo branch.

## Check two turns

Open a scenario under **Scenarios** for this agent. Replace its YAML and choose **Test draft**.

```yaml
timeout: 3s
messages:
  - text: /help
  - text: hello
expect:
  - "Send text to echo it."
  - "echo: hello"
```

Check the captured replies in order. A mismatch on the second reply can point to an extra send in the first turn. **Unasserted** means no assertions ran. **Stale** means the draft or scenario has changed since the run.

Keep `loop:` out of draft scenarios. The editor supplies the source. Check the source label and any warnings about unsaved YAML or shared packages. Draft testing requires a compatible runtime and leaves the live definition unchanged.

## Choose the right run

| Question | Where to look |
| --- | --- |
| Does an unsaved edit handle this input? | **Projects → Test draft** with the scenario above |
| Does the saved loop still behave as expected? | **Playground → Replay & Eval** with the intended agent selected. An explicit `agent:` in YAML takes precedence. |
| Did a provider or tool actually respond? | **Playground → Chat** and **Trace** on a live turn |
| What changed between two runs? | **Compare** after running two scenarios or pinning a live thread |

If you want `/help` live on your local starter, review the pending files before **Save all**. Otherwise discard only this exercise's edits. A hot reload lets an in-flight turn finish on the old loop and restarts at a [safe park point](loops.md#park-points-and-restarts). Use a new thread for a clean check.

## Read a trace

1. In **Flow**, identify the branch that ran. In **Trace**, find the first failed operation or safety decision. Check its duration and errors before investigating later events.
2. Scrub through captured events to inspect their order. Moving the cursor does not reissue requests. Payload capture is optional, so a blank message in the trace alone cannot tell you what the model saw.
3. Use **From thread** in **Replay & Eval** as a starting point. Review missing payloads, redact sensitive values and supply mock responses. Add `expect` for replies and `expect_ops` for operation order.
4. Run the scenario twice with one controlled change. Compare replies and operation order first. Mocked token counts and timings cannot establish live performance.

For channel delivery problems, check **Event Center** for a skipped or dropped message. See [Studio trace settings](configuration.md#studio--agent-builder-playground-and-trace) before enabling payload capture. Captured text can include sensitive data.
