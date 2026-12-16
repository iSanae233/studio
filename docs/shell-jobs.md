# Shell jobs and files

An agent can wait for messages across many turns. A shell runs one command in a sandbox when the loop asks for it. Keep the data you need for the next job in project files.

## Run a bounded check

This loop checks for a known file in the `app` project. It needs `shell.exec`, an allowed shell profile and an execution backend. The command is fixed so user text never becomes shell code.

```ts
// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || msg.text !== "/check") {
      session.skip("expected_check");
      continue;
    }
    try {
      const result = shell.run("test -f README.md", {
        project: "app",
        timeout: 10
      });
      if (result.timed_out) session.send("Check timed out.");
      else if (result.exit_code === 0) session.send("README.md found.");
      else session.send("README.md check failed.");
    } catch {
      session.send("Could not run the check.");
    }
  }
}
```

[`shell.run`](ops-reference.md#shellrun) waits for a result. `timeout` is in seconds and `duration_ms` is in milliseconds. A successful call can still return a nonzero exit code. Check `timed_out` and `truncated` before interpreting output. See [`ExecResult`](types-reference.md#execresult).

## Continue the conversation

For longer work, use [`shell.start`](ops-reference.md#shellstart). Save the returned job ID with the pending task in [session state](loops.md#sessionstate) if it must survive a reload. Return to the inbox. Match `shell.result` events by ID because jobs may finish out of order.

Use [`shell.status`](ops-reference.md#shellstatus) to reconcile an outstanding ID or [`shell.cancel`](ops-reference.md#shellcancel) to request cancellation. Check the returned [job state](types-reference.md#sandboxjob) before reporting completion. Design retries so an external action can safely be attempted again.

## Review file changes

1. A remote worker receives a snapshot of the project's working tree. Processes, system changes and files outside the project are temporary.
2. The runtime checks returned changes against base revisions. Inspect `changed`, `deleted`, `conflicts` and `skipped`. A failed command or timeout can still produce file changes. Remote cancellation suppresses write-back.
3. If a revision has changed, [read the current file](ops-reference.md#filesread) again. Check `entry.revision` and `truncated` before preparing a [revision-checked patch](ops-reference.md#filespatch).
4. Use [`files.commit`](ops-reference.md#filescommit) explicitly to create a versioned snapshot. [`files.checkout`](ops-reference.md#filescheckout) restores a snapshot into the working tree.

## Check dependencies

Use [`shell.packages`](ops-reference.md#shellpackages) to inspect project packages, and [`ShellJobOpts.packages`](types-reference.md#shelljobopts) for a single job. Worker tooling and policy determine availability. For jobs waiting in the queue, check **Workers**, required labels and resource limits. See [remote shell workers](architecture.md#remote-shell-workers).
