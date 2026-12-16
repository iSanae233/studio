export interface LoopRecipe {
  id: string
  titleKey: string
  summaryKey: string
  teachesKey: string
  requiredCapabilities: string[]
  code: (preludeVersion?: number) => string
  scenarioYaml: string
}

export function defaultEchoStarter(preludeVersion = 2): string {
  return `// af-prelude-version: ${preludeVersion}
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    session.send(msg.text);
  }
}
`
}

export function defaultEchoScenarioYaml(): string {
  return `timeout: 3s
messages:
  - text: hello
  - text: again
expect:
  - hello
  - again
`
}

export function defaultChatStarter(preludeVersion = 2): string {
  return `// af-prelude-version: ${preludeVersion}
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    const res = llm.chat([{ role: "user", content: msg.text }]);
    session.send(res.text);
  }
}
`
}

export function standardChatStarter(preludeVersion = 2): string {
  return `// af-prelude-version: ${preludeVersion}
import { loops } from "sandclave:loops/v1";

function loop(): void {
  loops.chat();
}
`
}

export function standardChatScenarioYaml(): string {
  return `timeout: 3s
messages:
  - text: Good morning
  - text: Good evening
llm:
  - match: Good morning
    text: Good morning! How can I help?
  - match: Good evening
    text: Good evening! How can I help?
expect:
  - Good morning! How can I help?
  - Good evening! How can I help?
expect_ops: [llm.chat, llm.chat]
`
}

export function standardFileReaderStarter(preludeVersion = 2): string {
  return `// af-prelude-version: ${preludeVersion}
import { loops } from "sandclave:loops/v1";

tool.use("files.read");

function loop(): void {
  loops.chat({ tools: ["files_read"], maxToolRounds: 3 });
}
`
}

export function standardFileReaderScenarioYaml(): string {
  return `timeout: 5s
messages:
  - text: What is in README.md?
llm:
  - match: ONLY_IN_TOOL_7F3
    text: Project overview.
  - tool_calls:
      - id: read1
        name: files_read
        args: { workspace: app, path: README.md }
ops:
  files.read: '{"ok":true,"content":"ONLY_IN_TOOL_7F3","truncated":false,"entry":{"revision":1}}'
expect:
  - Project overview.
expect_ops: [tools.list, llm.chat, files.read, llm.chat]
`
}

export function defaultScenarioForSource(source: string, templateId?: string): { id: string; yaml: string } {
  if (templateId === 'standard-file-reader-v1' || /\bfiles\.(?:read|meta)\b|\bfiles_read\b/.test(source)) {
    return { id: 'read', yaml: standardFileReaderScenarioYaml() }
  }
  if (templateId === 'standard-chat-v1' || /\bsandclave:loops\/v1\b|\bllm\.chat\s*\(/.test(source)) {
    return { id: 'chat', yaml: standardChatScenarioYaml() }
  }
  return { id: 'echo', yaml: defaultEchoScenarioYaml() }
}

export const LOOP_RECIPES: readonly LoopRecipe[] = [
  {
    id: 'text-attachments',
    titleKey: 'projects.recipe.textAttachments.title',
    summaryKey: 'projects.recipe.textAttachments.summary',
    teachesKey: 'projects.recipe.textAttachments.teaches',
    requiredCapabilities: [],
    code: (v = 2) => `// af-prelude-version: ${v}
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user") {
      session.skip("expected_user");
      continue;
    }
    const text = typeof msg.text === "string" ? msg.text.trim() : "";
    const count = Array.isArray(msg.attachments) ? msg.attachments.length : 0;
    if (!text && count === 0) {
      session.skip("empty_message");
      continue;
    }
    session.send(count > 0 ? \`\${text} [\${count} attachment(s)]\` : text);
  }
}
`,
    scenarioYaml: `timeout: 3s
messages:
  - text: ""
  - text: hello
  - text: again
expect:
  - hello
  - again
expect_ops:
  - session.skip
`,
  },
  {
    id: 'ask-agent',
    titleKey: 'projects.recipe.askAgent.title',
    summaryKey: 'projects.recipe.askAgent.summary',
    teachesKey: 'projects.recipe.askAgent.teaches',
    requiredCapabilities: ['agent.request'],
    code: (v = 2) => `// af-prelude-version: ${v}
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "agent") {
      const reqId = msg.provenance?.request_id;
      if (typeof reqId !== "string" || !reqId) {
        session.skip("missing_request_id");
        continue;
      }
      const prompt = typeof msg.payload?.text === "string" ? msg.payload.text : "";
      agent.reply(reqId, { text: "worker:" + prompt });
      continue;
    }
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    const reply = agent.request("agent:worker", { text: msg.text }, 10);
    const text = typeof reply.payload?.text === "string" ? reply.payload.text : "";
    session.send(text);
  }
}
`,
    scenarioYaml: `timeout: 3s
messages:
  - text: summarize status
ops:
  agent.request: '{"payload":{"text":"worker:summarize status"}}'
expect:
  - worker:summarize status
`,
  },
  {
    id: 'remember-preference',
    titleKey: 'projects.recipe.rememberPreference.title',
    summaryKey: 'projects.recipe.rememberPreference.summary',
    teachesKey: 'projects.recipe.rememberPreference.teaches',
    requiredCapabilities: ['session.state'],
    code: (v = 2) => `// af-prelude-version: ${v}
interface PrefRecord {
  v: number;
  tone: string;
}

function readTone(): string {
  const raw = session.state.get<Partial<PrefRecord>>("prefs");
  if (!raw || raw.v !== 1 || typeof raw.tone !== "string" || !raw.tone) {
    return "neutral";
  }
  return raw.tone;
}

function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    if (msg.text.startsWith("tone:")) {
      const next = msg.text.slice(5).trim() || "neutral";
      session.state.set("prefs", { v: 1, tone: next });
      session.send("saved tone: " + next);
      continue;
    }
    session.send("[" + readTone() + "] " + msg.text);
  }
}
`,
    scenarioYaml: `timeout: 3s
messages:
  - text: hello
  - text: "tone:concise"
  - text: status
expect:
  - "[neutral] hello"
  - "saved tone: concise"
  - "[concise] status"
`,
  },
  {
    id: 'background-job',
    titleKey: 'projects.recipe.backgroundJob.title',
    summaryKey: 'projects.recipe.backgroundJob.summary',
    teachesKey: 'projects.recipe.backgroundJob.teaches',
    requiredCapabilities: ['shell.exec', 'session.state', 'channel.push'],
    code: (v = 2) => `// af-prelude-version: ${v}
function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type === "user" && msg.text) {
      const job = shell.start(msg.text);
      const pending = (session.state.get<Record<string, string>>("jobs")) || {};
      pending[job.id] = msg.channel || "test";
      session.state.set("jobs", pending);
      session.send("queued:" + job.id);
      continue;
    }
    if (msg.type === "shell.result") {
      const p = (msg.payload || {}) as Partial<SandboxJob>;
      const id = typeof p.id === "string" ? p.id : "";
      const pending = (session.state.get<Record<string, string>>("jobs")) || {};
      const ch = pending[id];
      if (!ch) {
        session.skip("unknown_job");
        continue;
      }
      delete pending[id];
      session.state.set("jobs", pending);
      const conflicts = Array.isArray(p.conflicts) ? p.conflicts.length : 0;
      session.push(ch, null, \`\${id}:\${p.state}:exit=\${p.exit_code}:conflicts=\${conflicts}\`);
      continue;
    }
    session.skip("ignored_event");
  }
}
`,
    scenarioYaml: `timeout: 3s
messages:
  - text: "echo hi"
  - type: shell.result
    payload:
      id: job-1
      state: finished
      exit_code: 0
ops:
  shell.start: '{"ok":true,"id":"job-1","state":"running","project":"workspace","command":"echo hi","started_at":1,"stdout":"","stderr":"","exit_code":0,"timed_out":false,"truncated":false,"duration_ms":0}'
expect:
  - queued:job-1
  - "job-1:finished:exit=0:conflicts=0"
`,
  },
  {
    id: 'define-tool',
    titleKey: 'projects.recipe.defineTool.title',
    summaryKey: 'projects.recipe.defineTool.summary',
    teachesKey: 'projects.recipe.defineTool.teaches',
    requiredCapabilities: ['llm.chat', 'tools', 'shell.exec'],
    code: (v = 2) => `// af-prelude-version: ${v}
tool.def((info) => {
  if (!info.shell) return null;
  const defTimeout = info.shell.timeout ?? 60;
  const maxTimeout = info.shell.max_timeout ?? 600;
  return {
    name: "shell_exec",
    description: \`Run a one-shot shell command (default \${defTimeout}s, max \${maxTimeout}s).\`,
    params: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run." },
        timeout: {
          type: "number",
          minimum: 1,
          maximum: maxTimeout,
          description: \`Optional timeout in seconds (1-\${maxTimeout}s).\`,
        },
      },
      required: ["command"],
    },
    handler(args) {
      if (typeof args.command !== "string" || !args.command.trim()) {
        return { ok: false, error: "command must be a non-empty string" };
      }
      const opts: ShellJobOpts = {};
      if (typeof args.timeout === "number" && Number.isFinite(args.timeout) && args.timeout > 0) {
        opts.timeout = args.timeout;
      }
      return shell.run(args.command, opts);
    },
  };
});

function loop(): void {
  while (true) {
    const msg = session.inbox();
    if (msg.type !== "user" || !msg.text) {
      session.skip("expected_user_text");
      continue;
    }
    const messages: ChatMessage[] = [{ role: "user", content: msg.text }];
    for (let step = 0; step < 6; step++) {
      const res = llm.chat(messages, { tools: tools.list(), tool_choice: "auto" });
      messages.push({
        role: "assistant",
        content: res.text,
        tool_calls: res.tool_calls ?? undefined,
      });
      if (!res.tool_calls?.length) {
        session.send(res.text);
        break;
      }
      for (const call of res.tool_calls) {
        const result = tools.run(call.name, call.args ?? {});
        messages.push({ role: "tool", tool_call_id: call.id, content: json.encode(result) });
      }
    }
  }
}
`,
    scenarioYaml: `timeout: 3s
shell:
  provider: sandbox
  environment: alpine
  timeout: 60
  max_timeout: 300
messages:
  - text: list files
llm:
  - match: ONLY_IN_TOOL_7F3
    text: "Done."
  - tool_calls:
      - id: sh1
        name: shell_exec
        args: { command: "ls" }
ops:
  shell.run: '{"ok":true,"exit_code":0,"stdout":"ONLY_IN_TOOL_7F3","stderr":""}'
expect:
  - Done.
expect_ops: [tools.list, llm.chat, shell.run, llm.chat]
`,
  },
]
