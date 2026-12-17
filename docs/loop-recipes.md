# Loop recipes

Use these examples when you need to control streaming, tool results or delivery yourself. For ordinary replies, [`onText`](standard-loops.md#loopsontext) already handles the inbox. A block starting with `// af-prelude-version: 2` is an entry file. Shorter fragments belong in the surrounding handler or file as indicated.

## Read the inbox yourself

Receive one message, decide whether to answer, then wait again. This example keeps control of delivery while [`turn`](composable-helpers.md#loopsturn) handles the model request. Use [`dispatch`](composable-helpers.md#loopsdispatch) if several event types share this inbox.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text?.trim()) {
      session.skip("expected_user_text");
      continue;
    }
    const result = loops.turn(msg.text);
    session.send(result.ok ? result.text : "Please try again later.");
  }
}
```

### Streaming

Iterate `llm.stream(messages, opts)` with `for ... of` and push deltas with `session.send_delta()`. Breaking out early triggers `return()` to close the stream automatically (or call `iter.close()` manually). Remember: `llm.stream` yields text delta strings only — use `llm.chat` when you need `usage` or `tool_calls`.

```ts
let full = "";
for (const delta of llm.stream(messages, { model: agent.info().model })) {
  full += delta;
  session.send_delta(delta);
}
session.send(full);
```

## Handle tool calls

For a built-in reader, start with the [tested example](loops.md#let-one-branch-read-a-file). The following example shows what to do if you use `llm.chat` directly.

### Multi-round tool loop

Keep the assistant’s calls and thinking blocks, add a result for each call using its ID, then ask the model again. Here only `sum_numbers` is available. Bound the number of rounds and validate the requested name before dispatch.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

tool.def({
  name: "sum_numbers",
  description: "Add two numbers.",
  params: {
    type: "object",
    properties: { a: { type: "number" }, b: { type: "number" } },
    required: ["a", "b"],
  },
  handler(args: Record<string, unknown>) {
    return { sum: Number(args.a || 0) + Number(args.b || 0) };
  },
});

function loop() {
  loops.onText(msg => {
    const available = tools.list().filter(t => t.function.name === "sum_numbers");
    const messages: ChatMessage[] = [{ role: "user", content: msg.text }];
    for (let round = 0; round < 4; round++) {
      const reply = llm.chat(messages, { tools: available });
      const calls = reply.tool_calls ?? [];
      if (!calls.length) return reply.text?.trim() || "No answer.";
      if (calls.length > 2 || round === 3) return "Calculation limit reached.";
      messages.push({
        role: "assistant", content: reply.text || "", tool_calls: calls,
        thinking_blocks: reply.thinking_blocks ?? undefined,
      });
      for (const call of calls) {
        if (!call.id || call.name !== "sum_numbers" || !available.length) return "Unknown call.";
        const args = call.args ?? json.decode<Record<string, unknown>>(call.arguments || "{}");
        if (!Number.isFinite(args.a) || !Number.isFinite(args.b)) return "Expected two numbers.";
        const result = tools.run(call.name, args);
        messages.push({ role: "tool", tool_call_id: call.id, content: json.encode(result) });
      }
    }
    return "Calculation limit reached.";
  });
}
```

### Declaring a tool in TypeScript/JS

Use `tool.def` at top level, before `loop()`. The handler runs on the
session VM and may call any op; a thrown error becomes `{ ok: false, tool, error }` (and `null`/`undefined` returns `{ ok: true, tool }`):

```ts
// af-prelude-version: 2
tool.def({
  name: "word_count",
  description: "Count words in a string.",
  params: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  handler: (args) => {
    const words = String(args.text || "").trim().split(/\s+/).filter(Boolean);
    return { ok: true, count: words.length };
  },
});

function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) continue;
    const result = tools.run("word_count", { text: msg.text });
    if (result && typeof result === "object" && "count" in result) {
      session.send(String(result.count));
    } else {
      session.send("Count unavailable.");
    }
  }
}
```

### Confirmation and permissions

Tools can declare `needs_confirm`. When confirmation is required, the runtime creates a single-use approval record bound to the session, workspace, eligible approver, action revision, normalized arguments, and destination, asks the user (or streams a redacted approval prompt to Studio), and atomically consumes that approval for one execution; scripts cannot pass `confirmed: true`. Use `opts.idempotency_key` on side-effecting calls to reconcile or replay uncertain outcomes cleanly. Your loop sees only the final result, so in most cases you do not need to handle confirmation manually.

## Timers and other agents

### Timers and periodic work

Register timers idempotently using `session.state` so hot reloads do not create duplicates, and distinguish them by `payload.timer_id`. Timer turns have no channel; use `session.push` / `session.push_user` instead of `session.send`:

```ts
// af-prelude-version: 2
function loop() {
  const prev = session.state.get("heartbeat_timer_id");
  if (typeof prev === "string" && prev) scheduler.cancel(prev);
  const t = scheduler.every(300);
  session.state.set("heartbeat_timer_id", t.id);

  while (true) {
    const msg = session.inbox();
    if (msg.type === "timer" && msg.payload?.timer_id === t.id) {
      log.info("heartbeat tick");
    } else if (msg.type === "user") {
      session.send("ok");
    }
  }
}
```

### Daemon agents

A `persistent: true` agent receives a synthetic `boot` message at startup, then serves user messages and its own timer ticks. A daemon is one session; in a fleet exactly one instance owns it:

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "boot") {
      log.info("daemon booted");
      continue;
    }
    if (msg.type === "user") {
      session.send("daemon active: " + (msg.text || ""));
    }
  }
}
```

### Multi-agent delegation

Spawn a child from a `profiles.agent` template and wait for a request/reply:

```ts
const child = agent.spawn("researcher");
const answer = agent.request(child.address, { question: msg.text }, 120);
```

On the worker side, answer a request with the core-stamped id:

```ts
if (msg.type === "agent") {
  const rid = msg.provenance && msg.provenance.request_id;
  if (rid) agent.reply(rid, { answer: "..." });
} else if (msg.type === "user") {
  session.send("...");
}
```

A static peer can be addressed as `agent:<name>` (subject to `can_contact`).
The tenant follows the hop; the child writes the same user's scopes unless it
opted out with `inherit_user: false`.

### Multi-agent request

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      try {
        const answer = agent.request("agent:expert", { question: msg.text }, 30);
        session.send("expert says: " + ((answer.payload && answer.payload.answer) || "?"));
      } catch (err) {
        session.send("Expert unavailable.");
      }
    }
  }
}
```

## Files and external services

### Files and snapshots

Write files, inspect the tree, commit a snapshot, or run a command on the working tree with `shell.run`:

```ts
files.put("notes", "inbox/1.md", msg.text || "");
const tree = files.list("notes", "inbox/");
const snap = files.commit("notes", { ref: "main", message: "note " + msg.id });
const res = shell.run("wc -l inbox/1.md", { project: "notes" });
session.send(`saved ${tree.entries.length} files (${snap.commit.id}): ${res.stdout.trim()}`);
```

`files.checkout("notes", "main")` returns the snapshot manifest and leaves the working tree unchanged. To restore one file, pass its snapshot handle to [`files.put`](ops-reference.md#filesput).

### Files read, grep, and CAS patch

Use a disposable `docs` project with a single `TODO` in a test file. Sending `/finish` edits the first matching file. If another writer changes it between read and patch, check the latest revision before trying again.

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text === "/finish") {
      const found = files.grep("docs", "TODO", { max_matches: 5 });
      const first = found.matches[0];
      if (!first) {
        session.send("No TODOs found.");
        continue;
      }
      const file = files.read("docs", first.path, { start_line: 1, limit: 50 });
      const patched = files.patch("docs", first.path, {
        old_text: "TODO",
        new_text: "DONE",
        expected_revision: file.entry.revision,
      });
      session.send("Updated " + patched.entry.path + " (rev " + patched.entry.revision + ")");
    }
  }
}
```

### Shell & Nix packages loop

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      try {
        shell.packages({ project: "workspace", action: "add", packages: ["jq"], verify: true });
        const r = shell.run("jq --version", { project: "workspace", timeout: 10 });
        session.send("exit=" + r.exit_code + " stdout=" + r.stdout);
      } catch (err) {
        session.send("Could not check jq.");
      }
    }
  }
}
```

### Browser & search loop

```ts
// af-prelude-version: 2
function loop() {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      const hits = search.web(msg.text, { count: 3 });
      const topUrl = hits.results[0] && hits.results[0].url;
      if (!topUrl) {
        session.send("No search results found.");
        continue;
      }
      const page = browser.open({ url: topUrl, wait_until: "domcontentloaded" });
      try {
        const doc = browser.content(page.handle, { mode: "markdown", max_chars: 4000 });
        session.send(doc.markdown || "");
      } finally {
        browser.close(page.handle);
      }
    }
  }
}
```

### HTTP with a stored credential

```ts
const r = http.request({
  url: "https://api.example.com/v1/items",
  headers: { Accept: "application/json" },
  auth: { service: "example_api" },   // resolved by Go; never in JS
  query: { limit: "10" },
  timeout: 20,
});
if (r.status === 200) {
  const data = json.decode(r.body);
  session.send("found " + String((data.items || []).length) + " items");
} else {
  session.send("upstream said " + String(r.status));
}
```

For a large body, add `save_to: "response.json"` and read it with
`files.scratch.read`. Destinations are address-guarded unless allowed by the
deployment's `net` ACLs (`net:` / `profiles.net`).

### Mail

```ts
const inbox = mail.imap_fetch({
  host: "imap.example.com", user: "bot@example.com",
  mailbox: "INBOX", unseen: true, limit: 5,
  auth: { service: "mail_password" },
});
```

### Maintenance loops

A `system`/`scheduler`-provenance turn may enumerate scopes and profiles:

```ts
for (const scope of store.scopes("dialogue")) {
  // scope is "user:<uuid>"; read and write with scope-explicit keys
}
```

Engine-fired work (nightly compaction, a distiller) is the intended use.
Channel turns are denied, so one user can never enumerate another's scopes.

## Handle failures

### Catch failures per turn

Check `result.ok` for a [turn failure](loops-reference.md#turn-failures). Catch exceptions around the specific operation that can throw. Keep provider errors out of replies and avoid resending after an uncertain delivery.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    try {
      return loops.respond(msg);
    } catch {
      return "I couldn't access the conversation. Please try again later.";
    }
  });
}
```

Use [`retry`](composable-helpers.md#loopsretry) for a tool-free model request. For other repeatable reads, a small retry limit keeps a failing service from blocking the session indefinitely.

### Retry with backoff

```ts
function withRetry(fn: () => unknown, attempts: number): [boolean, unknown] {
  for (let i = 1; i <= attempts; i++) {
    try {
      return [true, fn()];
    } catch (_) {
      if (i < attempts) time.sleep(0.5 * i);
    }
  }
  return [false, "retries exhausted"];
}
```

`time.sleep` yields to Go; it does not block an OS thread.

### Idempotency

A crash or failover can interrupt a turn after an external action succeeds. Use a stable idempotency key where supported, save progress in `session.state` and check the external outcome before retrying. A local marker alone cannot guarantee exactly-once effects.

Set timeouts for HTTP and worker requests. Bound tool output and call counts separately from the history budget.

## Prompt assembly and token budgets

Use [`loops.context`](composable-helpers.md#loopscontext) for the usual combination of instructions, recent dialogue and the user’s question. To add attachments to the current message, assemble a `ChatMessage[]` yourself. This example uses `llm.chat` and `memory` and needs a model that accepts the supplied media.

```ts
// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";

function loop() {
  loops.onText(msg => {
    const info = agent.info();
    const messages: ChatMessage[] = [];
    if (info.instructions) messages.push({ role: "system", content: info.instructions });
    messages.push(...loops.history(msg, 6));
    messages.push({
      role: "user",
      parts: [{ type: "text", text: msg.text }, ...(msg.attachments ?? [])],
    });
    const answer = loops.turn(token_budget(messages, info.history_budget));
    if (answer.ok) loops.remember(msg, answer.text);
    return answer;
  });
}
```

`onText` requires nonblank text, so send a question with the attachment. The current request carries [media parts](types-reference.md#mediapart). The saved exchange contains the text pair. If you also need to accept files sent without text, [read the inbox directly](#read-the-inbox-yourself).

### What the budget keeps

- `agent.info().instructions` includes any per-user instructions. `token_budget` estimates usage from characters, preserving the system message and newest input while trimming older history.
- Keep each assistant tool call with its matching results and provider thinking blocks. The budget keeps or drops the group together. The newest group can exceed the budget. Missing call IDs or results still need fixing at the source.
- Limit tool output at the source. A large result can displace previous messages. [`loops.turn`](loops-reference.md#chat-and-turn-options) also enforces separate byte limits. Check `usage.reasoning` when investigating model usage.
