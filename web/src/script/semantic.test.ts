import { describe, expect, it } from 'vitest'
import {
  semanticCompletions,
  semanticDefinition,
  semanticDiagnostics,
  semanticReferences,
  semanticSignatureHelp,
} from './semanticEngine'

describe('declaration-driven semanticEngine', () => {
  it.each(['chat', 'assistant', 'agent', 'turn', 'respond', 'execute'])('offers ToolSpec selectors for loops.%s', method => {
    const first = ['turn', 'respond', 'execute'].includes(method) ? 'input, ' : ''
    const prefix = `import { loops } from "sandclave:loops/v1";\nfunction loop() { loops.${method}(${first}{ to`
    const completion = semanticCompletions(prefix + ' }); }', prefix.length)
    expect(completion?.items.find(item => item.label === 'tools')).toMatchObject({
      detail: 'readonly (string | ToolSpec)[]',
      info: expect.stringContaining('tools.list()'),
    })
  })

  it('completes inferred Prelude return members and tool.def((info) => ...) properties', () => {
    const src = `// af-prelude-version: 2
tool.def((info) => {
  const m = info.shell.
  return null;
});
function loop() {
  const res = llm.chat([]);
  res.
}
`
    const shellPos = src.indexOf('info.shell.') + 'info.shell.'.length
    const shellComp = semanticCompletions(src, shellPos)
    expect(shellComp).not.toBeNull()
    expect(shellComp!.items.map((i) => i.label)).toEqual(expect.arrayContaining(['timeout', 'max_timeout', 'pids', 'memory_bytes']))

    const resPos = src.indexOf('res.') + 'res.'.length
    const resComp = semanticCompletions(src, resPos)
    expect(resComp).not.toBeNull()
    expect(resComp!.items.map((i) => i.label)).toEqual(expect.arrayContaining(['text', 'tool_calls', 'finish_reason', 'usage']))
  })

  it('completes option keys with unit hints and flags unknown option keys', () => {
    const src = `// af-prelude-version: 2
function loop() {
  shell.run("ls", { ti })
}
`
    const pos = src.indexOf('{ ti') + '{ ti'.length
    const comp = semanticCompletions(src, pos)
    expect(comp).not.toBeNull()
    const timeoutOpt = comp!.items.find((i) => i.label === 'timeout')
    expect(timeoutOpt?.detail).toContain('seconds')

    const badOpts = `// af-prelude-version: 2
function loop() {
  shell.run("ls", { bogus_key: 1, timeout: 10 });
}
`
    const diags = semanticDiagnostics(badOpts)
    expect(diags).toHaveLength(1)
    expect(diags[0].code).toBe('semantic.unknown-option')
    expect(diags[0].message).toContain('bogus_key')
  })

  it('provides signature help with overloads and cross-file definition & references', () => {
    const src = `// af-prelude-version: 2
function loop() {
  os.date("%Y", )
}
`
    const sig = semanticSignatureHelp(src, src.indexOf('"%Y", ') + 6)
    expect(sig).not.toBeNull()
    expect(sig!.activeParam).toBe(1)
    expect(sig!.overloads?.length).toBeGreaterThanOrEqual(5)

    const bundle = {
      'lib/fmt.ts': '// af-prelude-version: 2\nexport function formatOut(s: string): string { return s }\n',
      'loop.ts': '// af-prelude-version: 2\nimport { formatOut } from "./lib/fmt"\nfunction loop() { formatOut("hi") }\n',
    }
    const callPos = bundle['loop.ts'].indexOf('formatOut("hi")') + 2
    const def = semanticDefinition(bundle['loop.ts'], callPos, 'loop.ts', bundle)
    expect(def).not.toBeNull()
    expect(def!.file).toBe('lib/fmt.ts')
    expect(def!.line).toBe(2)

    const refs = semanticReferences('formatOut', 'loop.ts', bundle)
    expect(refs.length).toBe(3)
  })

  it('meets the < 100ms warm latency budget on a multi-file bundle', () => {
    const bigHelper = Array.from({ length: 200 }, (_, i) => `export function fn${i}(x: number): number { return x + ${i} }`).join('\n')
    const loop = `// af-prelude-version: 2\nfunction loop() {\n  const res = llm.chat([]);\n  res.\n}\n`
    const pos = loop.indexOf('res.') + 4
    // Warm up once
    semanticCompletions(loop, pos)
    const start = performance.now()
    semanticCompletions(loop, pos)
    semanticDiagnostics(bigHelper + '\n' + loop)
    const elapsed = performance.now() - start
    expect(elapsed).toBeLessThan(100)
  })
})
