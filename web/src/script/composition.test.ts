import { describe, expect, it } from 'vitest'
import {
  analyzeComposition,
  applyCompositionEdit,
  planCompositionEdit,
  type CompositionSnapshot,
} from './composition'
import { standardLoopsDigest } from './standardLoops.generated'
import { standardToolsDigest } from './standardTools.generated'

function baseSnapshot(files: Record<string, string>, extra?: Partial<CompositionSnapshot>): CompositionSnapshot {
  return {
    endpoint: 'http://127.0.0.1:8080',
    cellId: '',
    agent: 'assistant',
    spawn: false,
    entry: 'loop.ts',
    files,
    rawDirty: false,
    capabilities: ['llm.chat'],
    skills: [],
    defaultCapabilities: ['llm.chat'],
    catalogLoopsDigest: standardLoopsDigest,
    catalogToolsDigest: standardToolsDigest,
    preludeVersion: 2,
    configuredPackages: [],
    catalogTools: [],
    ...extra,
  }
}

describe('composition projection and safe edits', () => {
  it('recognizes standard chat, adds files.read + loops.chat tools, expands to loops.turn, and supports stale detection', () => {
    const start = '// af-prelude-version: 2\nimport { loops } from "sandclave:loops/v1";\n\nfunction loop() {\n  loops.chat();\n}\n'
    const snap = baseSnapshot({ 'loop.ts': start })

    const plan1 = planCompositionEdit(snap, { kind: 'add-tool', id: 'files.read' })
    expect(plan1.ok).toBe(true)
    if (!plan1.ok) return
    expect(plan1.configProposal.addCapabilities).toEqual(['tools', 'files'])

    const applied1 = applyCompositionEdit(snap, plan1, true)
    expect(applied1.ok).toBe(true)
    if (!applied1.ok) return
    expect(applied1.files['loop.ts']).toContain('tool.use("files.read");')
    expect(applied1.files['loop.ts']).toContain('loops.chat({ tools: ["files_read"] })')
    expect(applied1.capabilities).toEqual(['llm.chat', 'tools', 'files'])

    // Stale snapshot rejects with zero mutation.
    const staleAttempt = applyCompositionEdit({ ...snap, files: { 'loop.ts': start + '\n// user edit' } }, plan1)
    expect(staleAttempt).toEqual({ ok: false, reason: 'stale' })

    // Expand chat preserves options and produces loops.turn loop.
    const snap2 = baseSnapshot(applied1.files, { capabilities: applied1.capabilities ?? snap.capabilities })
    const plan2 = planCompositionEdit(snap2, { kind: 'expand-chat' })
    expect(plan2.ok).toBe(true)
    if (!plan2.ok) return
    const applied2 = applyCompositionEdit(snap2, plan2)
    expect(applied2.ok).toBe(true)
    if (!applied2.ok) return
    expect(applied2.files['loop.ts']).toContain('loops.turn(msg.text, { tools: ["files_read"] })')
    expect(applied2.files['loop.ts']).toContain('session.skip("expected_user_text")')
  })

  it('handles aliases, inline comments, emoji/Chinese text, and nonstandard entry names without clobbering unrelated helpers', () => {
    const helper = '// af-prelude-version: 2\nexport function greet() { return "你好 👋"; }\n'
    const entry = '// af-prelude-version: 2\nimport { loops as lp } from "sandclave:loops/v1"; // keep\nimport { greet } from "./helpers";\n\nfunction loop() {\n  lp.chat({ maxToolRounds: 2 });\n}\n'
    const snap = baseSnapshot({ 'helpers.ts': helper, 'main.ts': entry }, { entry: 'main.ts' })
    const analysis = analyzeComposition(snap.files, 'main.ts', { capabilities: snap.capabilities, skills: [], rawDirty: false }, {
      prelude_version: 2,
      standard_loops_digest: standardLoopsDigest,
      standard_tools_digest: standardToolsDigest,
      default_capabilities: ['llm.chat'],
      tools: [],
      capabilities: [],
    })
    expect(analysis.mode).toBe('chat')
    expect(analysis.loopsBinding).toBe('lp')
    expect(analysis.chatCall?.maxToolRounds).toBe(2)

    const plan = planCompositionEdit(snap, { kind: 'add-preset', preset: 'readonly', exclude: ['files.meta'] })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const res = applyCompositionEdit(snap, plan)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.files['helpers.ts']).toBe(helper)
    expect(res.files['main.ts']).toContain('tool.use("preset.readonly"')
    expect(res.files['main.ts']).toContain('lp.chat({ tools: [')
    expect(res.files['main.ts']).toContain('maxToolRounds: 2')
    expect(res.files['main.ts']).not.toContain('"files_meta"')
  })

  it('keeps computed options manual and emits manual YAML patch when rawDirty is true', () => {
    const src = '// af-prelude-version: 2\nimport { loops } from "sandclave:loops/v1";\nconst rounds = 2;\nfunction loop() { loops.chat({ maxToolRounds: rounds }); }\n'
    const snap = baseSnapshot({ 'loop.ts': src }, { rawDirty: true })
    const limitPlan = planCompositionEdit(snap, { kind: 'set-limits', maxToolRounds: 4 })
    expect(limitPlan.ok).toBe(false)

    const toolPlan = planCompositionEdit(snap, { kind: 'add-tool', id: 'files.read' })
    expect(toolPlan.ok).toBe(true)
    if (!toolPlan.ok) return
    expect(toolPlan.configProposal.manualYamlPatch).toContain('files')
  })

  it('disables expansion and edits on digest mismatch or configured package conflict', () => {
    const src = '// af-prelude-version: 2\nimport { loops } from "sandclave:loops/v1";\nfunction loop() { loops.chat(); }\n'
    const snap = baseSnapshot({ 'loop.ts': src }, { catalogLoopsDigest: 'stale-digest', configuredPackages: ['sandclave:loops/v1'] })
    const plan = planCompositionEdit(snap, { kind: 'expand-chat' })
    expect(plan.ok).toBe(false)
  })
})
