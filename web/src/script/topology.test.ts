import { describe, expect, it } from 'vitest'
import { extractLoopCalls, extractLoopModules } from './topology'

describe('extractLoopCalls', () => {
  it('extracts dotted and nested Prelude calls with literal targets and redacts HTTP URLs to host', () => {
    const src = `// af-prelude-version: 2
function loop(): void {
  const m = session.inbox();
  const prev = session.state.get("history");
  const w = tools.run("weather", { city: m.text });
  const peer = agent.request("agent:worker", { q: m.text });
  const child = agent.spawn("coder", { task: "fix" });
  const res = http.request({ url: "https://api.example.com/v1/search?api_key=secret" });
  const cred = credential.get("github_pat");
  const dyn = tools.run(m.text);
  llm.chat([{ role: "user", content: m.text }]);
  session.send("ok");
}`
    const calls = extractLoopCalls(src)
    expect(calls.find((c) => c.op === 'session.state.get')?.target).toBe('history')
    expect(calls.find((c) => c.op === 'tools.run' && c.target === 'weather')?.capability).toBe('tools')
    expect(calls.find((c) => c.op === 'tools.run' && c.dynamicTarget)).toBeTruthy()
    expect(calls.find((c) => c.op === 'agent.request')?.target).toBe('worker')
    expect(calls.find((c) => c.op === 'agent.spawn')?.target).toBe('coder')
    expect(calls.find((c) => c.op === 'http.request')?.target).toBe('api.example.com')
    expect(calls.find((c) => c.op === 'credential.get')?.target).toBe('github_pat')
    expect(calls.find((c) => c.op === 'llm.chat')?.capability).toBe('llm.chat')
    expect(calls.find((c) => c.op === 'session.send')).toBeTruthy()
  })
})

describe('extractLoopModules', () => {
  it('resolves relative module imports and shared packages across bundle files', () => {
    const graph = extractLoopModules(
      {
        'lib/helper.ts': '// af-prelude-version: 2\nimport { fmt } from "shared_pkg"\nexport function ask(q: string) { return llm.chat([{ role: "user", content: fmt(q) }]) }\n',
        'loop.ts': '// af-prelude-version: 2\nimport { ask } from "./lib/helper"\nfunction loop() { const m = session.inbox(); session.send(ask(m.text).text) }\n',
      },
      'loop.ts',
    )

    expect(graph.files[0]).toBe('loop.ts')
    expect(graph.imports).toEqual([
      { from: 'loop.ts', to: 'lib/helper.ts', kind: 'relative' },
      { from: 'lib/helper.ts', to: 'shared_pkg', kind: 'package' },
    ])
    expect(graph.callsByFile['lib/helper.ts'].some((c) => c.op === 'llm.chat')).toBe(true)
  })
})
