import { describe, it, expect } from 'vitest'
import { parse } from 'yaml'
import { EditorState } from '@codemirror/state'
import { scriptSources } from './codemirror'
import { declaredStandardNames, configure, detached, editRegistration, ids, mockToolRequest, registration, registrations, resolveStandardRegistrations } from './standardTools'
import { standardCatalog } from './standardTools.generated'
import { analyzeSource } from './analysis'

describe('standard tools', () => {
  it('round trips all detachable definitions, including nested objects and callbacks', () => {
    for (const id of ids) {
      const src = detached(id)
      const [old] = registrations(src)
      expect(old?.text, id).toBe(src)
      expect(old.detached).toBe(true)
      expect(editRegistration(src, old, registration(id))).toBe(registration(id))
      expect(configure(id, {}).name).toBe(standardCatalog.tools[id].name)
    }
  })

  it('does not rewrite nested calls or comments and preserves leading imports', () => {
    const top = '// af-prelude-version: 2\n// tool.use("files.delete");\nimport "./x";\n'
    const body = 'function loop() { tool.use("files.list"); }'
    expect(registrations(top + body)).toEqual([])
    const edited = editRegistration(top + body, undefined, registration('files.read', { defaults: { limit: 2 } }))
    expect(edited.startsWith(top)).toBe(true)
    const [record] = registrations(edited)
    expect(record.options).toEqual({ defaults: { limit: 2 } })
    expect(editRegistration(edited, record, 'x')).toBe(top + 'x\n' + body)
    expect(registrations('tool.use("files.read", settings);')[0].options).toBeUndefined()
  })

  it('validates fixed arguments, patch revisions and binary/text exclusivity', () => {
    const read = configure('files.read', { fixed: { workspace: 'app' } })
    expect(read.params.properties.workspace).toBeUndefined()
    expect(() => read.handler({ workspace: 'other', path: 'a' })).toThrow()
    expect(() => read.handler({ path: 'a' })).not.toThrow()
    const patch = configure('files.patch', { requireRevision: true })
    expect(() => patch.handler({ workspace: 'app', path: 'a', edits: [{old_text:'a',new_text:''}] })).toThrow(/expected_revision/)
    const put = configure('files.scratch.put', {})
    expect(() => put.handler({ name: 'memo', content: 'x', handle: 'y' })).toThrow()
    expect(() => configure('files.read', { defaults: { limit: -1 } })).toThrow()
  })

  it('builds a mock-only request with separate input and response', () => {
    const request = mockToolRequest('files.read', {}, { workspace: 'demo', path: 'a' }, { content: 'x' })
    expect(request.agent).toBeUndefined()
    expect(parse(request.yaml).ops['files.read']).toBe('{"content":"x"}')
    expect(request.loop_source).toContain('tools.run("files_read"')
  })

  it('uses the HTTP host operation for fetch mocks and requires stable fact keys', () => {
    const req = mockToolRequest('http.get', {}, { url: 'https://example.org/' }, { status: 200, body: 'test' })
    expect(parse(req.yaml).ops['http.request']).toContain('test')
    const write = configure('memory.write', {})
    expect(() => write.handler({ text: 'Use UTF-8' })).toThrow(/key/)
    expect(() => write.handler({ key: 'encoding', text: 'Use UTF-8' })).not.toThrow()
  })

  it('recognizes selected groups and missing grants without changing the agent', () => {
    expect(declaredStandardNames(['tool.use("files", {"only":["read","meta"],"exclude":["meta"]});'])).toEqual(['files_read'])
    expect(declaredStandardNames([`tool.use('files', { only: ['read', 'meta'], exclude: ['meta'], /* keep */ })`])).toEqual(['files_read'])
    expect(declaredStandardNames(['tool.def(tool.builtin("files.read", { fixed: { workspace: "app" } }))'])).toEqual(['files_read'])
    expect(declaredStandardNames(['tool.use("files", dynamicOpts)'])).toEqual([])
    const source = '// af-prelude-version: 2\ntool.use("files.read");'
    const { diagnostics } = analyzeSource(source, { preludeVersion: 2, capabilities: ['tools'], requireLoop: false })
    expect(diagnostics.map(d => d.capability)).toEqual(['files'])
    const groupNarrowed = '// af-prelude-version: 2\ntool.use("files", { only: ["read"] });'
    expect(analyzeSource(groupNarrowed, { preludeVersion: 2, capabilities: ['tools'], requireLoop: false }).diagnostics.map(d => d.capability)).toEqual(['files'])
    const set = '// af-prelude-version: 2\n// 📖\nconst read = tool.set(["files.read", "files.list"]);'
    expect(analyzeSource(set, { preludeVersion: 2, capabilities: ['tools'], requireLoop: false }).diagnostics.map(d => d.capability)).toEqual(['files'])
    const copy = analyzeSource('// af-prelude-version: 2\n' + detached('files.read'), {preludeVersion:2,capabilities:['tools','files'],requireLoop:false})
    expect(copy.diagnostics).toEqual([])
  })

  it('offers catalog completions inside strings and lints a registration', () => {
    const doc = '// af-prelude-version: 2\ntool.use("files.re'
    const sources = scriptSources({ preludeVersion: 2, capabilities: ['tools','files'], requireLoop: false })
    const list = sources.completions({state: EditorState.create({doc}),pos:doc.length,explicit:false} as never)
    expect(list?.options.map(o => o.label)).toContain('files.read')
    const set = '// af-prelude-version: 2\nconst reader = tool.set(["files.read", "preset.re'
    expect(sources.completions({state: EditorState.create({doc: set}),pos:set.length,explicit:false} as never)
      ?.options.map(o => o.label)).toContain('preset.readonly')
    const {diagnostics} = analyzeSource(doc + 'ad");', {preludeVersion:2, capabilities:['tools','files'],requireLoop:false})
    expect(diagnostics).toEqual([])
  })

  it('inspects literal tool sets and custom definitions without treating them as editable registrations', () => {
    const source = 'const reader = tool.set(["files.list", tool.builtin("files.read"), { name: "hours", handler() { return 9 } }])'
    const result = resolveStandardRegistrations({ 'loop.ts': source }, 'loop.ts')
    expect(result.declaredNames).toEqual(['files_list', 'files_read', 'hours'])
    expect(declaredStandardNames(['export ' + source])).toEqual(result.declaredNames)
    expect(result.tools.map((tool) => tool.registration.kind)).toEqual(['set', 'set'])
    expect(resolveStandardRegistrations({ 'loop.ts': source + '\ntool.set(dynamic)' }, 'loop.ts').dynamicRegistrations).toHaveLength(1)
  })
})
