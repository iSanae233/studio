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

## Test a behavior preset

Choose a [built-in behavior](built-in-loops.md) and open **Mock scenario**. Studio generates inputs and assertions for the selected behavior. Change the settings, review the diff and rerun **Test draft**. Editing or saving a scenario keeps that copy independent of future settings changes.

| Behavior | Input and expected evidence |
| --- | --- |
| Worker | `type: request` includes text. Look for `agent.reply`. |
| Router and Supervisor | Set `agent.request` under `ops` to a JSON message with `payload.text`. One canned message serves every request. |
| Scheduled agent and Monitor | `type: timer` fires immediately. Check the state writes. With a destination set, Monitor should record one mock notification across two identical results. |
| Event handler | A `shell.result` event changes the next text reply without starting a shell. |

Use `expect_ops_exact` to catch unexpected calls, including extra model passes. Use `expect_ops` when only the relative order matters.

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

Keep `loop:` and `loop_source:` out of draft scenarios. The editor supplies the source. Check the source label and any warnings about unsaved YAML or shared packages. Draft testing requires a compatible runtime and leaves the live definition unchanged.

## Run the same scenario locally

In a project created by `sandclave init`, **Edit mock** opens the managed starter at `scenarios/echo.yaml`. **Test draft** uses your editor contents. **Apply & save** updates the agent. Review any captured messages or tool results before choosing **Save scenario** to write the test separately. Run `sandclave loop test scenarios/echo.yaml` from the project directory. The test follows the configured agent even if its loop becomes a directory.

Additional saved checks live under `scenarios/<agent>/<id>.yaml`. Studio reads only marked files and refuses stale revisions. Download your edits before reloading a conflict. On connections without project scenario storage, use **Download YAML** and run `sandclave loop test -config . -agent echo downloaded.yaml` against the saved agent.

In **Replay & Eval**, choose **Export for CLI** and supply a loop path relative to the downloaded file. Check captured data, mocked tools, and missing inputs before sharing it. Restore local package references if needed. Run `sandclave loop test scenario.yaml` or `sandclave loop test -json scenario.yaml`.

Each file contains one YAML document. Unknown fields, uncaught errors and per-message timeouts fail the test. An explicit `expect: []` checks for silence. Omit it to allow any replies. Use `expect_contains` for ordered substrings, `expect_ops` for an ordered subsequence or `expect_ops_exact` for the entire recorded operation list. Use `forbid_ops: [llm.chat]` to verify a local command avoids model calls. Use `expect_error` to require an uncaught error containing a particular string. Send operations are checked through replies. Mocked scenarios cannot verify live provider access, grants or sandbox availability.

## Choose the right run

**Send** targets the live version of an existing agent. **Apply, save and send** confirms the active draft before writing. Creating an agent requires that first apply. **Test draft** uses mock services and leaves deployment state alone.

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
