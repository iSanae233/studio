# Shell jobs and files

An agent can wait for messages across many turns. A shell runs one command in a sandbox when the loop asks for it. Keep the data you need for the next job in project files.

Using Studio Desktop? [Enable the built-in shell](getting-started.md#local-workspaces) and test a command in Playground.

## Run a bounded check

Send `/check` to look for `README.md` in project `app`. You need `shell.exec`, a shell profile and a configured execution backend. The command is fixed so user input stays out of the shell. For a simple file lookup without starting a job, use [`files.meta`](ops-reference.md#filesmeta).

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    if (msg.text !== "/check") return "Send /check to check README.md.";
    try {
      const result = shell.run("test -f README.md", { project: "app", timeout: 10 });
      if (result.timed_out) return "Check timed out.";
      return result.exit_code === 0 ? "README.md found." : "README.md check failed.";
    } catch {
      return "Could not run the check.";
    }
  });
}
```

[`shell.run`](ops-reference.md#shellrun) waits for a result. `timeout` is in seconds and `duration_ms` is in milliseconds. A successful call can still return a nonzero exit code. Check `timed_out` and `truncated` before interpreting output. See [`ExecResult`](types-reference.md#execresult).

## Continue the conversation

Use [`loops.events`](standard-loops.md#loopsevents) when replies and background jobs share an inbox. `onText` skips job completions, so a text-only handler will miss the result.

For longer work, use [`shell.start`](ops-reference.md#shellstart). Save the returned job ID with the pending task in [session state](session-lifecycle.md#sessionstate) if it must survive a reload. Return to the inbox. Match `shell.result` events by ID because jobs may finish out of order.

Use [`shell.status`](ops-reference.md#shellstatus) to reconcile an outstanding ID or [`shell.cancel`](ops-reference.md#shellcancel) to request cancellation. Check the returned [job state](types-reference.md#sandboxjob) before reporting completion. Design retries so an external action can safely be attempted again.

## Review file changes

1. A remote worker receives a snapshot of the project's working tree. Processes, system changes and files outside the project are temporary.
2. The runtime checks returned changes against base revisions. Inspect `changed`, `deleted`, `conflicts` and `skipped`. A failed command or timeout can still produce file changes. Remote cancellation suppresses write-back.
3. If a revision has changed, [read the current file](ops-reference.md#filesread) again. Check `entry.revision` and `truncated` before preparing a [revision-checked patch](ops-reference.md#filespatch).
4. [`files.commit`](ops-reference.md#filescommit) saves a snapshot. [`files.checkout`](ops-reference.md#filescheckout) returns its manifest and leaves the working tree unchanged. To restore a file, use the [snapshot handle](loop-recipes.md#files-and-snapshots).

## Check dependencies

Use [`shell.packages`](ops-reference.md#shellpackages) to inspect project packages, and [`ShellJobOpts.packages`](types-reference.md#shelljobopts) for a single job. Worker tooling and policy determine availability. For jobs waiting in the queue, check **Workers**, required labels and resource limits. See [remote shell workers](architecture.md#remote-shell-workers).

## Set project defaults

Set defaults in `.sandclave/shell.yaml` in the project’s working tree. A call can override these defaults, which take precedence over the shell profile. The deployment must allow the selected environment. `runtime.sandbox.max_timeout` caps the timeout.

```yaml
# .sandclave/shell.yaml, in the project's working tree
environment: node
packages: ["jq"]
env: { NODE_ENV: test }
workdir: app
timeout: 120s
ignore: ["node_modules/", "dist/"]
```

Keep required inputs outside the ignored paths. Another worker may start with an empty cache.
