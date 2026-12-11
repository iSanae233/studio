import { describe, expect, it } from 'vitest'
import {
  addBundleFile,
  buildFileTree,
  convertSingleToBundle,
  deleteBundleFile,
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
})
