# Test and debug

Check an unsaved reply with **Test draft**. Once the draft passes, verify the live turn in [Trace](#read-a-trace). To compare two versions, [choose the right run](#choose-the-right-run) before changing anything.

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

Choose **Test draft**. The command supplies the first reply and the mocked model supplies the second. Rerun after changing the source.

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

The rest of this exercise uses the [Quick start](quick-start.md) assistant. It runs entirely without a model. To keep working on your text assistant instead, [inspect its trace](#read-a-trace).

In **Projects → Agents**, open the loop file for `assistant`. In the editor, replace the starter loop with this draft. Leave it unsaved.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Send text to echo it.";
    return "echo: " + msg.text;
  });
}
```

`onText` sends the string you return. The early return keeps `/help` out of the echo path. Check both messages together to catch a missing reply or an extra send.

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

In a project created by `sandclave init`, **Edit mock** opens the managed starter at `scenarios/assistant.yaml`. **Test draft** uses your editor contents. **Apply & save** updates the agent. Review any captured messages or tool results before choosing **Save scenario** to write the test separately. Run `sandclave loop test scenarios/assistant.yaml` from the project directory. The test follows the configured agent even if its loop becomes a directory.

Additional saved checks live under `scenarios/<agent>/<id>.yaml`. Studio reads only marked files and refuses stale revisions. Download your edits before reloading a conflict. On connections without project scenario storage, use **Download YAML** and run `sandclave loop test -config . -agent assistant downloaded.yaml` against the saved agent.

In **Replay & Eval**, choose **Export for CLI** and supply a loop path relative to the downloaded file. Check captured data, mocked tools, and missing inputs before sharing it. Restore local package references if needed. Run `sandclave loop test scenario.yaml` or `sandclave loop test -json scenario.yaml`.

## Choose an assertion

| Check | YAML field |
| --- | --- |
| Exact replies, in order | `expect` or `expect: []` for silence |
| Ordered fragments | `expect_contains` |
| Important operations in order | `expect_ops` |
| Every recorded operation | `expect_ops_exact` |
| A local reply avoids the model | `forbid_ops: [llm.chat]` |
| An uncaught error contains a string | `expect_error` |

Use one YAML document per scenario. Check delivery through replies. Omitting `expect` allows any reply. Unknown fields, unexpected exceptions and per-message timeouts fail a test. Verify live credentials, grants and worker availability separately.

## Choose the right run

**Send** targets the live version of an existing agent. **Apply, save and send** confirms the active draft before writing. Creating an agent requires that first apply. **Test draft** uses mock services and leaves deployment state alone.

| Question | Where to look |
| --- | --- |
| Does an unsaved edit handle this input? | **Projects → Test draft** with the scenario above |
| Does the saved loop still behave as expected? | **Playground → Replay & Eval** with the intended agent selected. An explicit `agent:` in YAML takes precedence. |
| Did a provider or tool actually respond? | **Playground → Chat** and **Trace** on a live turn |
| What changed between two runs? | **Compare** after running two scenarios or pinning a live thread |

If you want `/help` live on your local starter, review the pending files before **Save all**. Otherwise discard only this exercise's edits. A hot reload lets an in-flight turn finish on the old loop and restarts at a [safe park point](session-lifecycle.md#park-points-and-restarts). Use a new thread for a clean check.

## Read a trace

Open an operation in **Playground → Trace** or **Event Center**. For `shell.run`, check the exit code and timeout first. The host can return `ok: true` when a command exits with code 1. The **Errors only** filter includes these commands and HTTP responses with status 400 or higher.

Bundled desktop workspaces record operation details automatically for Playground, channel and background activity. Open a shell row to copy the command, check packages, and read stdout and stderr. Model calls show the tools and stop reason when available. This mode omits chat messages, model prompts, HTTP headers and request bodies.

In **Playground → Trace**, click **Operation details on** to disable capture for the open thread. **Capture details** lets you resume for one message or for this thread. Leaving the thread restores the workspace default. To start with capture off throughout the workspace, set `runtime.studio.local_trace_details` to `false` and restart. Standalone servers default to metadata only.

Long output previews show the beginning and end. Expand a stream to see all recorded text. A **Truncated** badge means the runtime discarded some data. **Raw JSON** reveals the original event pair.

Details stay in the session’s trace buffer until evicted or cleared. Anyone who can read that trace may see sensitive data, even with masking. Review it before sharing. An earlier trace cannot recover an unrecorded command.

1. In **Flow**, identify the branch that ran. In **Trace**, find the first failed operation or safety decision. Check its duration and errors before investigating later events.
2. Scrub through captured events to inspect their order. Moving the cursor does not reissue requests. Payload capture is optional, so a blank message in the trace alone cannot tell you what the model saw.
3. Use **From thread** in **Replay & Eval** as a starting point. Review missing payloads, redact sensitive values and supply mock responses. Add `expect` for replies and `expect_ops` for operation order.
4. Run the scenario twice with one controlled change. Compare replies and operation order first. Mocked token counts and timings cannot establish live performance.

For channel delivery problems, check **Event Center** for a skipped or dropped message. See [Studio trace settings](configuration.md#studio--agent-builder-playground-and-trace) before enabling payload capture. Captured text can include sensitive data.
