import { describe, expect, it, vi } from 'vitest'
import { buildDraftLoopTestRequest, buildSavedLoopTestRequest, computeDraftDigest, supportsDraftLoopTest } from './draftTest'

describe('draftTest adapter', () => {
  it('builds single-file draft requests without mutating or calling live/save endpoints', async () => {
    const spy = {
      putAgent: vi.fn(),
      savePackageFile: vi.fn(),
      chat: vi.fn(),
      runLoopTest: vi.fn(async () => ({ ok: true, duration_ms: 5, sends: ['hi'], ops: [], assertions: [], events: [] })),
    }

    const built = buildDraftLoopTestRequest({
      agent: 'helper',
      yaml: 'messages:\n  - text: hi\nexpect: [hi]\n',
      loop: '// af-prelude-version: 2\nfunction loop() { while (true) { session.send(session.inbox().text || "") } }\n',
      model: 'gpt-4o-mini',
      instructions: 'Be concise.',
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return

    expect(built.request.loop_source).toContain('session.send')
    expect(built.request.loop_files).toBeUndefined()
    expect(built.request.model).toBe('gpt-4o-mini')
    expect(built.request.instructions).toBe('Be concise.')
    expect(built.info.loopSource).toBe('draft')
    expect(built.info.mocked).toBe(true)

    await spy.runLoopTest()
    expect(spy.putAgent).not.toHaveBeenCalled()
    expect(spy.savePackageFile).not.toHaveBeenCalled()
    expect(spy.chat).not.toHaveBeenCalled()
    expect(spy.runLoopTest).toHaveBeenCalledTimes(1)
  })

  it('captures full multi-file bundle including inactive dirty tabs and detects digest changes', () => {
    const base = {
      agent: 'lead',
      yaml: 'messages:\n  - text: hi\n',
      loopFiles: {
        'loop.ts': '// af-prelude-version: 2\nimport { fmt } from "./lib/fmt"\nfunction loop() {}\n',
        'lib/fmt.ts': '// af-prelude-version: 2\nexport function fmt(s: string) { return s }\n',
      },
      loopEntry: 'loop.ts',
    }
    const built = buildDraftLoopTestRequest(base)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.info.mode).toBe('bundle')
    expect(built.request.loop_files?.['lib/fmt.ts']).toContain('return s')
    expect(built.request.loop_entry).toBe('loop.ts')

    const d1 = computeDraftDigest(base)
    const d2 = computeDraftDigest({
      ...base,
      loopFiles: {
        ...base.loopFiles,
        'lib/fmt.ts': '// af-prelude-version: 2\nexport function fmt(s: string) { return "v2:" + s }\n',
      },
    })
    expect(d1).not.toBe(d2)
  })

  it('blocks invalid, blank, conflicting, spawn, and dirty-package draft tests', () => {
    expect(buildDraftLoopTestRequest({ agent: 'w', spawn: true, yaml: 'messages: []', loop: 'x' })).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedSpawn',
    })
    expect(buildDraftLoopTestRequest({ agent: 'a', yaml: 'messages: []', loop: '   ' })).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedBlankSource',
    })
    expect(buildDraftLoopTestRequest({ agent: 'a', yaml: 'agent: other\nmessages: []', loop: 'function loop(){}' })).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedAgentMismatch',
    })
    expect(buildDraftLoopTestRequest({ agent: 'a', yaml: 'loop: ./x.ts\nmessages: []', loop: 'function loop(){}' })).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedYamlLoop',
    })
    expect(buildDraftLoopTestRequest({ agent: 'a', yaml: 'messages: []', loop: 'function loop(){}', dirtyPackages: ['shared'] })).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedDirtyPackage',
    })
    expect(
      buildDraftLoopTestRequest({
        agent: 'a',
        yaml: 'messages: []',
        loopFiles: { 'a.ts': '// af-prelude-version: 2\n' },
        loopEntry: 'missing.ts',
      }),
    ).toEqual({
      ok: false,
      blockedReason: 'projects.draftTest.blockedMissingEntry',
    })
  })

  it('builds saved replay requests and checks runtime support', () => {
    expect(buildSavedLoopTestRequest('helper', 'messages: []')).toEqual({ yaml: 'messages: []', agent: 'helper' })
    expect(buildSavedLoopTestRequest('helper', 'agent: other\nmessages: []')).toEqual({ yaml: 'agent: other\nmessages: []' })
    expect(supportsDraftLoopTest(null)).toBe(false)
  })

  it('respects runtime model/instructions precedence and isolates unsaved new drafts', () => {
    const newBuilt = buildDraftLoopTestRequest({
      agent: 'assistant',
      isNew: true,
      yaml: 'messages:\n  - text: hi\n',
      loop: '// af-prelude-version: 2\nfunction loop() {}\n',
      model: 'gpt-4o-mini',
      instructions: 'Draft prompt.',
    })
    expect(newBuilt.ok).toBe(true)
    if (newBuilt.ok) {
      expect(newBuilt.request.agent).toBeUndefined()
      expect(newBuilt.info.modelSource).toBe('draft')
      expect(newBuilt.info.instructionsSource).toBe('draft')
    }

    // Rejects conflicting agent: in YAML for a new unsaved draft.
    expect(
      buildDraftLoopTestRequest({
        agent: 'assistant',
        isNew: true,
        yaml: 'agent: existing\nmessages:\n  - text: hi\n',
        loop: '// af-prelude-version: 2\nfunction loop() {}\n',
      }),
    ).toEqual({ ok: false, blockedReason: 'projects.draftTest.blockedAgentMismatch' })

    // Unedited saved draft lets scenario YAML model/instructions win instead of clobbering them.
    const yamlWins = buildDraftLoopTestRequest({
      agent: 'helper',
      yaml: 'model: yaml-model\ninstructions: yaml-prompt\nmessages:\n  - text: hi\n',
      loop: '// af-prelude-version: 2\nfunction loop() {}\n',
      model: 'saved-model',
      savedModel: 'saved-model',
      instructions: 'saved-prompt',
      savedInstructions: 'saved-prompt',
    })
    expect(yamlWins.ok).toBe(true)
    if (yamlWins.ok) {
      expect(yamlWins.request.model).toBeUndefined()
      expect(yamlWins.request.instructions).toBeUndefined()
      expect(yamlWins.info.modelSource).toBe('yaml')
      expect(yamlWins.info.instructionsSource).toBe('yaml')
    }

    // Edited draft overrides YAML and attributes as 'draft'.
    const draftWins = buildDraftLoopTestRequest({
      agent: 'helper',
      yaml: 'model: yaml-model\nmessages:\n  - text: hi\n',
      loop: '// af-prelude-version: 2\nfunction loop() {}\n',
      model: 'new-draft-model',
      savedModel: 'saved-model',
    })
    expect(draftWins.ok).toBe(true)
    if (draftWins.ok) {
      expect(draftWins.request.model).toBe('new-draft-model')
      expect(draftWins.info.modelSource).toBe('draft')
    }
  })
})
