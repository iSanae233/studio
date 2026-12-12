import { describe, expect, it } from 'vitest'
import {
  addBundleFile,
  buildFileTree,
  convertSingleToBundle,
  deleteBundleFile,
  inferLoopEntry,
  relativeImportSnippet,
  renameBundleFile,
  validateRelPath,
} from './loopFiles'

describe('builder/loopFiles', () => {
  it('validates relative paths', () => {
    expect(validateRelPath('lib/helper.ts')).toBeNull()
    expect(validateRelPath('../escape.ts')).toBe('builder.loopFilePathInvalid')
    expect(validateRelPath('manifest.yaml')).toBe('builder.loopFilePathInvalid')
    expect(validateRelPath('types.d.ts')).toBe('builder.loopFilePathExt')
  })

  it('supports convert, add, rename, delete, and tree building', () => {
    const conv = convertSingleToBundle('// af-prelude-version: 2\nfunction loop() {}\n')
    const added = addBundleFile(conv.files, 'lib/math.ts')
    expect('files' in added).toBe(true)
    if (!('files' in added)) return

    const tree = buildFileTree(added.files)
    expect(tree[0].isDir).toBe(true)
    expect(tree[0].name).toBe('lib')
    expect(tree[1].name).toBe('loop.ts')

    const renamed = renameBundleFile(added.files, 'lib/math.ts', 'lib/calc.ts', conv.entry)
    expect('files' in renamed).toBe(true)
    if (!('files' in renamed)) return
    expect(renamed.files['lib/calc.ts']).toBeDefined()

    const del = deleteBundleFile(renamed.files, 'lib/calc.ts', renamed.entry)
    expect(del?.entry).toBe('loop.ts')
    expect(relativeImportSnippet('sub/worker.ts', 'lib/calc.ts')).toBe('// af-import: ../lib/calc')
  })

  it('infers entry loop file from loop() definition and entry-like filenames instead of 00_*', () => {
    const numbered = {
      '00_types.ts': '// Mentioning function loop() in a comment\nexport interface Foo { a: string }\n',
      '10_config.ts': 'export const X = 1\n',
      '90_loop.ts': '// af-prelude-version: 2\nfunction loop() {}\n',
    }
    expect(inferLoopEntry(numbered)).toBe('90_loop.ts')
    // Overrides stale sorted[0] fallback from older runtimes.
    expect(inferLoopEntry(numbered, '00_types.ts')).toBe('90_loop.ts')
    // Preserves explicit non-fallback reported entry.
    expect(inferLoopEntry(numbered, '50_custom.ts')).toBe('90_loop.ts') // not in files -> pickBest
    expect(inferLoopEntry({ ...numbered, '50_custom.ts': 'export const Y = 2\n' }, '50_custom.ts')).toBe('50_custom.ts')
    // Preserves exact loop.ts when present.
    expect(inferLoopEntry({ '00_types.ts': 'export interface A {}\n', 'loop.ts': 'export const B = 1\n' }, 'loop.ts')).toBe('loop.ts')
    // Falls back to entry-like filename even before loop() is written.
    expect(inferLoopEntry({ '00_types.ts': 'export interface A {}\n', '90_loop.ts': '// empty\n' })).toBe('90_loop.ts')
  })
})
