# 循环示例

当你需要自行控制流式输出、工具结果或消息投递时，可以参考以下示例。普通文本回复用 [`onText`](standard-loops.md#loopsontext) 就能处理收件箱。以 `// af-prelude-version: 2` 开头的代码块是入口文件。较短的片段按说明放入处理函数或文件中。

## 自行读取收件箱

每次接收一条消息，决定是否回复，再继续等待。这个示例自行控制投递，把模型调用交给 [`turn`](composable-helpers.md#loopsturn)。如果同一收件箱要处理多种事件，可以用 [`dispatch`](composable-helpers.md#loopsdispatch)。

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

### 流式

用 `for ... of` 迭代 `llm.stream(messages, opts)`，并用 `session.send_delta()` 推送增量。提前跳出会触发 `return()` 自动关闭流（也可以手动调 `iter.close()`）。记住：`llm.stream` 只产出文本增量字符串 —— 需要 `usage` 或 `tool_calls` 时请用 `llm.chat`。

```ts
let full = "";
for (const delta of llm.stream(messages, { model: agent.info().model })) {
  full += delta;
  session.send_delta(delta);
}
session.send(full);
```

## 处理工具调用

如需内置文件读取工具，请先看[带测试的示例](loops.md#let-one-branch-read-a-file)。下面演示直接使用 `llm.chat` 时如何处理工具请求。

### 多轮工具循环

保留助手发出的工具调用和思考块，按调用 ID 分别附上结果，再次请求模型。这里仅开放 `sum_numbers`。限制总轮数，并在执行前校验名称。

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

### 在 TypeScript/JS 里声明工具

在顶层、`loop()` 之前用 `tool.def`。处理器在会话 VM 上跑，可以调用任何操作；抛出的错误变成 `{ ok: false, tool, error }`（返回 `null`/`undefined` 时返回 `{ ok: true, tool }`）：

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

### 确认与权限

工具可以声明 `needs_confirm`。需要确认时，运行时会创建一条绑定会话、工作区、合资格审批人、动作修订版本、归一化参数和目标地址的单次审批记录，向用户询问（或向 Studio 推送脱敏审批提示），并在单次执行时原子消耗该审批；脚本不能传入 `confirmed: true`。在有副作用的调用上使用 `opts.idempotency_key` 以便在不确定结果时对账或重播。你的循环只看最终结果，所以多数情况下不必手工处理确认。

## 定时器与智能体协作

### 计时器与周期任务

借助 `session.state` 幂等地注册计时器，避免热重载产生重复，并用 `payload.timer_id` 区分它们。计时器轮次没有渠道；请用 `session.push` / `session.push_user` 代替 `session.send`：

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

### 常驻智能体

`persistent: true` 智能体启动时会收到一条合成 `boot` 消息，之后继续处理用户消息和自己的计时器触发。常驻智能体就是一个会话；在集群里恰好由一个实例拥有它：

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

### 多智能体委派

从 `profiles.agent` 模板派生一个子会话，并等待请求/回复：

```ts
const child = agent.spawn("researcher");
const answer = agent.request(child.address, { question: msg.text }, 120);
```

在子会话一侧，用核心盖章的 ID 应答请求：

```ts
if (msg.type === "agent") {
  const rid = msg.provenance && msg.provenance.request_id;
  if (rid) agent.reply(rid, { answer: "..." });
} else if (msg.type === "user") {
  session.send("...");
}
```

静态对等方可以按 `agent:<name>` 寻址（受 `can_contact` 约束）。租户跟着跳转走；子会话写的是同一个用户的范围，除非它用 `inherit_user: false` 退出了。

### 多智能体请求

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

## 文件与外部服务

### 文件与快照

写入文件、查看项目树、提交快照，或用 `shell.run` 在工作树上运行命令：

```ts
files.put("notes", "inbox/1.md", msg.text || "");
const tree = files.list("notes", "inbox/");
const snap = files.commit("notes", { ref: "main", message: "note " + msg.id });
const res = shell.run("wc -l inbox/1.md", { project: "notes" });
session.send(`saved ${tree.entries.length} files (${snap.commit.id}): ${res.stdout.trim()}`);
```

`files.checkout("notes", "main")` 返回快照清单，工作树保持不变。要恢复单个文件，请把快照中的文件句柄传给 [`files.put`](ops-reference.md#filesput)。

### 文件读取、检索与 CAS 补丁

在临时的 `docs` 项目中创建一个只含一处 `TODO` 的测试文件。发送 `/finish` 会编辑首个匹配文件。如果读取后、打补丁前有其他写入，请先核对最新版本再重试。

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

### Shell 与 Nix 包循环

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

### 浏览器与搜索循环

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

### 带存储凭据的 HTTP

```ts
const r = http.request({
  url: "https://api.example.com/v1/items",
  headers: { Accept: "application/json" },
  auth: { service: "example_api" },   // 由 Go 解析；永远不会进入 JS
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

大响应体可以加 `save_to: "response.json"`，再用 `files.scratch.read` 读。目标受地址防护约束，除非由部署的 `net` ACL（`net:` / `profiles.net`）放行。

### 邮件

```ts
const inbox = mail.imap_fetch({
  host: "imap.example.com", user: "bot@example.com",
  mailbox: "INBOX", unseen: true, limit: 5,
  auth: { service: "mail_password" },
});
```

### 维护循环

`system`/`scheduler` 来源的轮次可以枚举作用域和资料：

```ts
for (const scope of store.scopes("dialogue")) {
  // scope 形如 "user:<uuid>"；用显式带范围的键读写
}
```

引擎触发的工作（夜间压缩、蒸馏器）才是预期用法。渠道轮次会被拒绝，所以一个用户永远枚举不了另一个用户的作用域。

## 处理失败

### 按轮次捕获异常

遇到[问答失败](loops-reference.md#turn-failures)时检查 `result.ok`。把可能抛出异常的操作放进 `try` 块。不要把服务商错误原文发给用户，投递结果不明时也不要直接重发。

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

无工具的模型请求可以用 [`retry`](composable-helpers.md#loopsretry)。其他可重复的读取操作也要限制重试次数，避免服务故障长时间阻塞会话。

### 带退避的重试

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

`time.sleep` 会让给 Go，不阻塞操作系统线程。

### 幂等性

外部操作成功后，本轮仍可能因崩溃或故障转移而中断。若服务支持幂等键，请使用稳定的键值，将进度写入 `session.state`，重试前先核实外部结果。仅凭本地标记无法保证操作只发生一次。

为 HTTP 和智能体请求设置超时。工具输出和调用次数要单独设限，不能只依靠历史记录预算。

## 提示词组装与 Token 预算

要组合指令、最近的对话和当前问题，通常用 [`loops.context`](composable-helpers.md#loopscontext) 就够了。如果要给当前消息附上文件，可以自己构造 `ChatMessage[]`。本示例需要 `llm.chat`、`memory` 和支持相应媒体类型的模型。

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

`onText` 只处理非空文本，发送附件时请同时提出问题。当前请求带有[媒体片段](types-reference.md#mediapart)，历史记录中只保存问答文本。要接收不带文字的附件，请[自行读取收件箱](#read-the-inbox-yourself)。

### 预算会保留哪些内容

- `agent.info().instructions` 已包含用户级指令。`token_budget` 根据字符数估计用量，保留系统消息和最新输入，裁剪较早的历史。
- 把助手的工具调用、对应结果和服务商返回的思考块放在一起。预算会整组保留或丢弃，最新一组可能超出预算。缺少调用 ID 或结果时，需修正原始消息。
- 在源头限制工具输出。过大的结果会挤掉较早的消息。[`loops.turn`](loops-reference.md#chat-and-turn-options) 还会单独限制字节数。排查模型用量时也要查看 `usage.reasoning`。
