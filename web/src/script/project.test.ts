import { describe, expect, it } from 'vitest'
import { analyzeBundleImports, relativeImportCandidates, resolveRelativeImport } from './project'

describe('script/project multi-file intelligence', () => {
  const files: Record<string, string> = {
    'lib/math.ts': '// af-prelude-version: 2\nexport function add(a: number, b: number): number { return a + b }\nexport const PI = 3.14\n',
    'sub/worker.ts': "// af-prelude-version: 2\nimport { add as sum } from '../lib/math'\nexport function work() { return sum(1, 2) }\n",
    'main.ts': "// af-prelude-version: 2\nimport { work } from './sub/worker'\nfunction loop() { return work() }\n",
  }

  it('resolves relative specifiers across subdirectories', () => {
    expect(resolveRelativeImport('sub/worker.ts', '../lib/math', files).target).toBe('lib/math.ts')
    expect(resolveRelativeImport('sub/worker.ts', '../../etc/passwd', files).escaped).toBe(true)
    expect(resolveRelativeImport('main.ts', './missing', files).target).toBeUndefined()
  })

  it('extracts transitive imported symbols without cycle errors', () => {
    const info = analyzeBundleImports(files['main.ts'], 'main.ts', files)
    expect(info.diagnostics).toEqual([])
    const names = info.importedSymbols.map((s) => s.name)
    expect(names).toContain('work')
    expect(names).toContain('add')
    expect(names).toContain('PI')
  })

  it('detects missing imports and cycles', () => {
    const cyclic: Record<string, string> = {
      'a.ts': "// af-prelude-version: 2\nimport { b } from './b'\n",
      'b.ts': "// af-prelude-version: 2\n// af-import: ./a\n",
    }
    const info = analyzeBundleImports(cyclic['a.ts'], 'a.ts', cyclic)
    expect(info.diagnostics.some((d) => d.code === 'import.cycle')).toBe(true)

    const missing = analyzeBundleImports("// af-prelude-version: 2\n// af-import: ./nope\n", 'main.ts', files)
    expect(missing.diagnostics.some((d) => d.code === 'import.notFound')).toBe(true)
  })

  it('builds relative import path completions', () => {
    const cands = relativeImportCandidates('sub/worker.ts', files)
    expect(cands.map((c) => c.spec)).toContain('../lib/math')
    expect(cands.map((c) => c.spec)).toContain('../main')
  })
})
