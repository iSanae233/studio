import { describe, expect, it } from 'vitest'
import { analyzeSource, type AnalysisContext } from './analysis'
import { complete, hoverAtPosition } from './service'
import type { Diagnostic } from './token'

const goodLoop = `// af-prelude-version: 2

function loop() {
  const msg = session.inbox();
  const reply = llm.chat([
    { role: "user", content: msg.text },
  ]);
  session.send(reply.text);
}
`

const codes = (diags: Diagnostic[]) => diags.map((d) => d.code)
const hasCode = (diags: Diagnostic[], code: string) => diags.some((d) => d.code === code)
const analyze = (src: string, ctx: AnalysisContext) => analyzeSource(src, ctx).diagnostics

describe('analyzer', () => {
  it('accepts a clean TypeScript/JS loop', () => {
    expect(analyze(goodLoop, { preludeVersion: 2 })).toEqual([])
  })

  it('enforces the directive rules', () => {
    let diags = analyze('function loop() {}\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('prelude.missing-directive')

    diags = analyze('// af-prelude-version: 1\nfunction loop() {}\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('prelude.version-mismatch')

    diags = analyze('// af-prelude-version: 2\n// af-prelude-version: 2\nfunction loop() {}\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('prelude.duplicate-directive')
  })

  it('requires a top-level loop()', () => {
    let diags = analyze('// af-prelude-version: 2\nconst x = 1;\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('entry.missing-loop')

    diags = analyze('// af-prelude-version: 2\nfunction outer() { function loop() {} }\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('entry.local-loop')
  })

  it('reports unknown globals and fields', () => {
    const src = `// af-prelude-version: 2
function loop() {
  const msg = session.inbox();
  log.info(mesage);
  const r = llm.chta({});
}
`
    const diags = analyze(src, { preludeVersion: 2 })
    expect(codes(diags)).toContain('global.unknown')
    expect(codes(diags)).toContain('field.unknown')
    expect(diags.some((d) => d.code === 'field.unknown' && d.message.includes('did you mean "chat"'))).toBe(true)
  })

  it('checks capabilities only when known', () => {
    const src = `// af-prelude-version: 2
function loop() {
  const msg = session.inbox();
  memory.recall(msg.text);
  http.request({ url: "https://example.com" });
}
`
    let diags = analyze(src, { preludeVersion: 2, capabilities: ['llm.chat'] })
    expect(diags.filter((d) => d.code === 'capability.missing').map((d) => d.capability)).toEqual(['memory', 'net.http'])

    diags = analyze(src, { preludeVersion: 2, capabilities: ['memory', 'net.http'] })
    expect(hasCode(diags, 'capability.missing')).toBe(false)

    diags = analyze(src, { preludeVersion: 2, capabilities: null })
    expect(hasCode(diags, 'capability.missing')).toBe(false)
  })

  it('flags top-level yields and a return from loop()', () => {
    const src = `// af-prelude-version: 2
const greeting = llm.chat([{ role: "user", content: "hi" }]);
function loop() {
  if (true) {
    return;
  }
}
`
    const diags = analyze(src, { preludeVersion: 2 })
    expect(codes(diags)).toContain('api.top-level-yield')
    expect(codes(diags)).toContain('api.return-loop')
  })

  it('accepts TypeScript annotations, arrow callbacks, and regex literals cleanly', () => {
    const src = `// af-prelude-version: 2
type Reply = { text: string };
interface Pair { a: number; b: number; }

function format(value: string, count: number): { label: string } {
  const cleaned = value.replace(/sk-[A-Za-z0-9]+/g, "[REDACTED]");
  const label: string = cleaned;
  const arr = [label, String(count)] as string[];
  const out: string[] = [];
  for (const part of arr) {
    out.push(part.trim());
  }
  return { label: out.join(":") };
}

function loop() {
  const msg = session.inbox();
  session.send(format(String(msg.text || ""), 1).label);
}
`
    expect(analyze(src, { preludeVersion: 2 })).toEqual([])
  })

  it('reports unclosed brackets and sandbox-unavailable globals', () => {
    let diags = analyze('// af-prelude-version: 2\nfunction loop() {\n  const x = (1;\n}\n', { preludeVersion: 2 })
    expect(codes(diags)).toContain('syntax.unclosed-bracket')

    diags = analyze('// af-prelude-version: 2\nfunction loop() {\n  const fsMod = require("fs");\n  fetch("https://example.com");\n}\n', {
      preludeVersion: 2,
    })
    expect(codes(diags).filter((c) => c === 'sandbox.unavailable')).toHaveLength(2)
  })

  it('completes and hovers', () => {
    const res = analyzeSource(goodLoop, { preludeVersion: 2 })
    const items = complete(res.model, 5, 4)
    expect(items.length).toBeGreaterThan(0)
    expect(items.some((it) => it.label.includes('llm'))).toBe(true)

    const hover = hoverAtPosition(res.model, 4, 20)
    expect(hover).not.toBeNull()
    expect(hover?.markdown).toContain('llm.chat')

    const fieldItems = complete(res.model, 4, 18)
    expect(fieldItems.length).toBeGreaterThan(0)
  })

  it('is lenient about globals when importing a package', () => {
    let src = `// af-prelude-version: 2
// af-import: greeting
function loop() {
  session.send(Greeting.hi("Ada"));
}
`
    expect(hasCode(analyze(src, { preludeVersion: 2 }), 'global.unknown')).toBe(false)

    src = `// af-prelude-version: 2
function loop() {
  session.send(Greeting.hi("Ada"));
}
`
    expect(hasCode(analyze(src, { preludeVersion: 2 }), 'global.unknown')).toBe(true)
  })

  it('skips entry-point loop() checks when requireLoop is false', () => {
    const chunk = `// af-prelude-version: 2
var M = {
  greet() {
    return "ok";
  },
};
`
    expect(codes(analyze(chunk, { preludeVersion: 2 }))).toContain('entry.missing-loop')
    expect(analyze(chunk, { preludeVersion: 2, requireLoop: false })).toEqual([])

    const missingDir = 'const x = 1;\n'
    expect(codes(analyze(missingDir, { preludeVersion: 2, requireLoop: false }))).toEqual(['prelude.missing-directive'])

    const badSyntax = '// af-prelude-version: 2\nconst x = (\n'
    expect(codes(analyze(badSyntax, { preludeVersion: 2, requireLoop: false }))).toContain('syntax.unclosed-bracket')
  })

  it('recognizes single-line, multi-line, and package imports while still flagging typos', () => {
    const bundleFiles: Record<string, string> = {
      'lib/tasks.ts': `// af-prelude-version: 2
export function runTask(x: string): string { return x }
export function helper(n: number): number { return n }
`,
      'loop.ts': `// af-prelude-version: 2
import {
  runTask,
  helper as h,
} from './lib/tasks'
import { formatResult } from 'shared'

function loop() {
  session.send(formatResult(runTask(String(h(1)))))
}
`,
    }
    const packageFiles: Record<string, Record<string, string>> = {
      shared: {
        'protocol.ts': '// af-prelude-version: 2\nexport function formatResult(s: string): string { return s }\n',
      },
    }

    expect(
      analyze(bundleFiles['loop.ts'], {
        preludeVersion: 2,
        bundleFiles,
        activeFile: 'loop.ts',
        packageFiles,
      }),
    ).toEqual([])

    const typoSrc = `// af-prelude-version: 2
import { runTask } from './lib/tasks'
function loop() {
  runTaks("hi");
}
`
    const typoDiags = analyze(typoSrc, {
      preludeVersion: 2,
      bundleFiles,
      activeFile: 'loop.ts',
      packageFiles,
    })
    expect(codes(typoDiags)).toEqual(['global.unknown'])
    expect(typoDiags[0].message).toContain('runTask')
  })

  it('accepts class and enum declarations without unknown-global warnings', () => {
    const src = `// af-prelude-version: 2
enum Mode { Fast, Safe }
class Runner {
  mode: Mode = Mode.Fast
}
function loop() {
  const r = new Runner()
  log.info(String(r.mode))
}
`
    expect(analyze(src, { preludeVersion: 2 })).toEqual([])
  })

  it('accepts modern TypeScript syntax: literal-union as, satisfies, generic calls, typed arrows, classes, declare, and template interpolation', () => {
    const src = `// af-prelude-version: 2
declare function nativeHelper(x: number): void;
export type { Message };

function identity<T>(x: T): T {
  return x;
}

const mapItems = <T,>(items: Array<T>, fn: (item: T, idx?: number) => string): Array<string> => {
  return items.map((it: T, i: number): string => fn(it, i));
};

class Greeter<T extends string> {
  private prefix: string = "hi";
  readonly suffix!: string;
  constructor(prefix: T) {
    this.prefix = prefix as string;
  }
  greet(name: string): string {
    return \`\${this.prefix} \${name}\`;
  }
}

tool.def({
  name: "browse_page",
  description: "Open a URL",
  params: { type: "object", properties: { mode: { type: "string" } } },
  handler(args: Record<string, unknown>): string {
    const mode = typeof args.mode === "string" ? (args.mode as "text" | "html" | "markdown" | "links") : "markdown";
    return mode;
  },
});

function destructured({ a, b: alias }: { a: string; b: number }): string {
  return \`\${a}:\${alias}\`;
}

function loop() {
  const msg = session.inbox();
  const state = session.state.get<Record<string, Array<string>>>("cache");
  const g = new Greeter("hello");
  const sat = { host: "api.github.com" } satisfies Record<string, string>;
  const chained = null as unknown as Message;
  const arr = mapItems(["world"], (s: string): string => g.greet(s));
  const out = identity<string>(arr[0]);
  const summary = \`\${out} \${sat.host} \${destructured({ a: String(msg.text || ""), b: state ? 1 : 0 })}\`;
  if (!chained && summary) {
    nativeHelper(1);
    session.send(summary);
  }
}
`
    expect(analyze(src, { preludeVersion: 2 })).toEqual([])
  })

  it('flags top-level yielding generic calls and unknown globals inside template interpolations', () => {
    const topYield = `// af-prelude-version: 2
const cached = session.state.get<Record<string, string>>("k");
function loop() {
  log.info(String(cached));
}
`
    expect(codes(analyze(topYield, { preludeVersion: 2 }))).toContain('api.top-level-yield')

    const tplTypo = `// af-prelude-version: 2
function loop() {
  const m = session.inbox();
  session.send(\`hi \${mesage} \${m.text}\`);
}
`
    const diags = analyze(tplTypo, { preludeVersion: 2 })
    expect(codes(diags)).toEqual(['global.unknown'])
  })

  it('flags object passed to session.send and comparing or capturing its void return', () => {
    const objSend = `// af-prelude-version: 2
function loop() {
  const m = session.inbox();
  session.send({ text: m.text });
}
`
    expect(codes(analyze(objSend, { preludeVersion: 2 }))).toContain('api.send-object')

    const voidCmp = `// af-prelude-version: 2
function loop() {
  const m = session.inbox();
  const sent = session.send(m.text || "");
  if (session.send("ok") !== false) {
    log.info(String(sent));
  }
}
`
    const voidDiags = analyze(voidCmp, { preludeVersion: 2 }).filter((d) => d.code === 'api.void-return')
    expect(voidDiags.length).toBe(2)
  })

  it('distinguishes unknown capabilities (null) from known empty capabilities ([])', () => {
    const src = `// af-prelude-version: 2
function loop() {
  const m = session.inbox();
  llm.chat([{ role: "user", content: m.text || "" }]);
}
`
    expect(analyze(src, { preludeVersion: 2, capabilities: null })).toEqual([])
    expect(codes(analyze(src, { preludeVersion: 2, capabilities: [] }))).toContain('capability.missing')
  })
})
