import { describe, expect, it } from 'vitest'
import {
  analyzeComposition,
  applyCompositionEdit,
  planCompositionEdit,
  findLoopCommands,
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

const prelude = '// af-prelude-version: 2\nimport { loops as flow } from "sandclave:loops/v1";\n'
function project(snap: CompositionSnapshot, id?: string) {
  return analyzeComposition(snap.files, snap.entry, snap, {
    prelude_version: 2, standard_loops_digest: snap.catalogLoopsDigest,
    standard_tools_digest: snap.catalogToolsDigest, default_capabilities: snap.defaultCapabilities,
    tools: snap.catalogTools ?? [], capabilities: snap.catalogCapabilities ?? [],
  }, snap.configuredPackages, id)
}

function edit(snap: CompositionSnapshot, intent: Parameters<typeof planCompositionEdit>[1]) {
  const plan = planCompositionEdit(snap, intent)
  if (!plan.ok) throw new Error(plan.reason)
  const result = applyCompositionEdit(snap, plan)
  if (!result.ok) throw new Error(result.reason)
  expect(result.files).toEqual(plan.nextFiles)
  for (const [file, before] of Object.entries(result.inverseFiles)) expect(before).toBe(snap.files[file])
  return { ...snap, files: result.files }
}

describe('progressive loop customization', () => {
  it('opens just the reply handler while keeping the binding, comments, tools and limits', () => {
    const options = '{ tools: ["files_read"], /* keep */ maxToolCalls: 3 }'
    const source = prelude + 'function loop() {\n  flow.chat(' + options + '); // keep tail\n}'
    const snap = baseSnapshot({ 'loop.ts': source })
    const next = edit(snap, { kind: 'customize-reply' })
    expect(next.files['loop.ts']).toContain('flow.onText(msg => {')
    expect(next.files['loop.ts']).toContain('return flow.turn(msg.text, ' + options + ');\n  }); // keep tail')
    expect(next.files['loop.ts']).not.toContain('session.send')
    expect(project(next).targets[0].canAddCommand).toBe(true)
    expect(findLoopCommands(next.files, next.entry)).toEqual([])
    for (const blocked of [next, { ...snap, catalogLoopsDigest: 'other' },
      baseSnapshot({ 'loop.ts': source.replace(options, 'customOptions') })]) {
      expect(planCompositionEdit(blocked, { kind: 'customize-reply' }).ok).toBe(false)
    }
  })

  it('edits literal command prefixes without guessing where to insert into a custom handler', () => {
    const source = prelude + `function loop() {
  flow.onText(msg => {
    if (msg.text === "/help") return "original";
    if (msg.text.startsWith("/echo ")) return msg.text.slice(6);
    if (msg.text === "/other") return "other";
    return flow.turn(msg.text.trim());
  });
}`
    const snap = baseSnapshot({ 'loop.ts': source })
    expect(findLoopCommands(snap.files, snap.entry)).toEqual([{ command: '/help', reply: 'original' }])
    expect(project(snap).targets[0].canAddCommand).toBe(false)
    const changed = edit(snap, { kind: 'edit-command', command: '/help', reply: 'updated' })
    expect(changed.files['loop.ts']).toBe(source.replace('original', 'updated'))
    expect(planCompositionEdit(snap, { kind: 'remove-command', command: '/other' }).ok).toBe(false)
    expect(planCompositionEdit(snap, { kind: 'add-command', command: '/hi', reply: 'hi' }).ok).toBe(false)
  })

  it('keeps controls after expansion, preserving comments and unrelated source on each edit', () => {
    const source = prelude + 'function loop() {\n  // keep me\n  flow.chat({ tools: ["files_read" /* read */], maxToolRounds: 4 }); // tail\n}'
    const expanded = edit(baseSnapshot({ 'loop.ts': source }), { kind: 'expand-chat' })
    const target = project(expanded).targets[0]
    expect(target).toMatchObject({ method: 'turn', canExpand: false, binding: 'flow', maxToolRounds: 4 })
    const next = edit(expanded, { kind: 'add-tools', tools: [{ id: 'files.list' }, { id: 'files.meta' }] })
    expect(next.files['loop.ts']).toContain('flow.turn(msg.text, { tools: ["files_read", "files_list", "files_meta" /* read */]')
    expect(next.files['loop.ts']).toContain('// keep me')
    expect(next.files['loop.ts']).toContain('// tail')
    const final = edit(next, { kind: 'remove-from-chat', toolName: 'files_meta' })
    expect(project(final).targets[0].tools).toEqual(['files_read', 'files_list'])
    expect(final.files['loop.ts']).toContain('/* read */')
  })

  it('locates turns in helpers by binding and occurrence, refusing ambiguous and stale selections', () => {
    const entry = prelude + 'function loop() { flow.turn("hello"); flow.turn("bye"); }'
    const helper = prelude + 'export function research(q: string) { return flow.turn(q, { maxToolCalls: 1 }); }'
    const snap = baseSnapshot({ 'loop.ts': entry, 'lib/query.ts': helper })
    const targets = project(snap).targets
    expect(targets).toHaveLength(3)
    expect(new Set(targets.map(t => t.id)).size).toBe(3)
    expect(targets[2]).toMatchObject({ file: 'lib/query.ts', line: 3 })
    expect(planCompositionEdit(snap, { kind: 'add-tool', id: 'files.list' }).ok).toBe(false)
    expect(planCompositionEdit(snap, { kind: 'set-limits', targetId: 'missing', maxToolCalls: 3 }).ok).toBe(false)
    const next = edit(snap, { kind: 'add-tool', id: 'files.list', targetId: targets[2].id })
    expect(next.files['loop.ts']).toContain('tool.use("files.list");')
    expect(next.files['loop.ts']).toContain('flow.turn("hello"); flow.turn("bye");')
    expect(next.files['lib/query.ts']).toContain('flow.turn(q, { tools: ["files_list"], maxToolCalls: 1 })')
    const last = edit(next, { kind: 'set-limits', maxToolRounds: 6, targetId: targets[1].id })
    expect(last.files['loop.ts']).toContain('flow.turn("hello"); flow.turn("bye", { maxToolRounds: 6 });')
    expect(last.files['lib/query.ts']).toBe(next.files['lib/query.ts'])
  })

  it('ignores lookalikes, type imports, shadowed arguments and declarations even before initialization', () => {
    const src = prelude + [
      'function helper(flow: any) { flow.turn("a") }',
      'function helper2() { flow.chat(); const flow = other; }',
      'const fn = (flow) => flow.turn("b");',
      'function loop() {',
      '  if (x) { const { flow } = y; flow.chat() }',
      '  try {} catch(flow) { flow.turn("no") }',
      '  flow.turn("real");',
      '}',
    ].join('\n')
    const snap = baseSnapshot({ 'loop.ts': src, 'other.ts': prelude.replace('import {', 'import type {') + 'function f(){flow.chat()}' })
    const targets = project(snap).targets
    expect(targets).toHaveLength(1)
    expect(src.slice(targets[0].from, targets[0].to)).toBe('flow.turn("real")')
  })

  it('preserves computed siblings and named tool sets, and edits literal values only', () => {
    const source = prelude + 'function loop(){ flow.chat({ tools: support, maxToolRounds: getLimit(), /* note */ maxToolCalls: 10 }); }'
    const snap = baseSnapshot({ 'loop.ts': source })
    const plan = planCompositionEdit(snap, { kind: 'set-limits', maxToolCalls: 9 })
    if (!plan.ok) throw new Error(plan.reason)
    expect(plan.edits).toHaveLength(1)
    expect(plan.edits[0].expectedOld).toBe('10')
    expect(plan.nextFiles['loop.ts']).toBe(source.replace('10', '9'))
    expect(planCompositionEdit(snap, { kind: 'add-tool', id: 'files.read' }).ok).toBe(false)
    const computed = baseSnapshot({ 'loop.ts': source.replace('tools: support, ', '') })
    const next = edit(computed, { kind: 'add-tool', id: 'files.read' })
    expect(next.files['loop.ts']).toContain('maxToolRounds: getLimit(), /* note */ maxToolCalls: 10')
  })

  it.each(['opts', '{...opts}', '{[key]: val}', '{maxToolCalls: 1, maxToolCalls: 2}'])('keeps ambiguous %s manual', opts => {
    const snap = baseSnapshot({ 'loop.ts': prelude + 'function loop(){flow.chat(' + opts + ')}' })
    expect(planCompositionEdit(snap, { kind: 'set-limits', maxToolRounds: 4 }).ok).toBe(false)
    expect(planCompositionEdit(snap, { kind: 'add-tool', id: 'files.read' }).ok).toBe(false)
    expect(planCompositionEdit(snap, { kind: 'expand-chat' }).ok).toBe(false)
  })

  it('adds literal commands to simple chat and recognized onText without rebuilding the existing branch', () => {
    const opts = '{ tools: ["files_read"], /* 稳定 */ maxToolCalls: 2 }'
    const source = prelude + 'function loop(){\n  flow.chat(' + opts + ');\n}'
    const help = { kind: 'add-command', command: '/help', reply: '"quoted"\n你好 $&' } as const
    const first = edit(baseSnapshot({ 'loop.ts': source }), help)
    expect(first.files['loop.ts']).toContain('flow.onText(msg => {')
    expect(first.files['loop.ts']).toContain('return flow.turn(msg.text, ' + opts + ');')
    expect(project(first).targets[0].commands).toEqual([{ command: '/help', reply: help.reply }])
    expect(planCompositionEdit(first, help).ok).toBe(false)
    const second = edit(first, { ...help, command: '/ping', reply: 'pong' })
    expect(second.files['loop.ts']).toContain('if (msg.text === "/ping") return "pong";')
    expect(project(second).targets[0].commands).toHaveLength(2)
    expect(findLoopCommands(second.files, second.entry)).toEqual([
      { command: '/help', reply: help.reply }, { command: '/ping', reply: 'pong' },
    ])
    expect(edit(second, { kind: 'set-limits', maxToolCalls: 4 }).files['loop.ts']).toBe(second.files['loop.ts'].replace('Calls: 2', 'Calls: 4'))
  })

  it('inserts after a trailing comma and preserves options comments and expressions', () => {
    const source = prelude + 'function loop() { flow.turn(question, /* default */); }'
    const snap = baseSnapshot({ 'loop.ts': source })
    const next = edit(snap, { kind: 'set-limits', maxToolCalls: 5 })
    expect(next.files['loop.ts']).toContain('flow.turn(question, /* default */ { maxToolCalls: 5 })')
    expect(project(next).targets[0].maxToolCalls).toBe(5)
  })

  it('edits only the reply literal or removes one branch without touching adjacent code', () => {
    const source = prelude + [
      'function loop(){',
      '  flow.onText((msg) => {',
      '    if(msg.text==="/help") return "old"',
      '    // keep the fallback',
      '    return flow.turn(msg.text, { tools: customTools });',
      '  });',
      '}',
    ].join('\n')
    const snap = baseSnapshot({ 'loop.ts': source })
    const changed = edit(snap, { kind: 'edit-command', command: '/help', reply: 'first\nsecond' })
    const renamed = baseSnapshot({ 'loop.ts': source.replaceAll('msg', 'message') })
    expect(edit(renamed, { kind: 'add-command', command: '/hi', reply: 'Hi' }).files['loop.ts'])
      .toContain('if (message.text === "/hi") return "Hi";')
    expect(changed.files['loop.ts']).toBe(source.replace('"old"', '"first\\nsecond"'))
    const removed = edit(changed, { kind: 'remove-command', command: '/help' })
    expect(removed.files['loop.ts']).toBe(source.replace('    if(msg.text==="/help") return "old"\n', ''))
    expect(planCompositionEdit(removed, { kind: 'remove-command', command: '/help' }).ok).toBe(false)
    const custom = baseSnapshot({ 'loop.ts': source.replace('"old"', 'computeReply(msg)') })
    expect(project(custom).targets[0].canAddCommand).toBe(false)
    expect(planCompositionEdit(custom, { kind: 'edit-command', command: '/help', reply: 'no' }).ok).toBe(false)
  })

  it('gates dependent operations, rejects duplicates and invalidates proposals after config or catalog changes', () => {
    const snap = baseSnapshot({ 'loop.ts': prelude + 'function loop(){flow.chat()}' })
    const add = { kind: 'add-tool', id: 'files.read' } as const
    const plan = planCompositionEdit(snap, add)
    if (!plan.ok) throw new Error(plan.reason)
    for (const changed of [{ configSource: 'new' }, { configuredPackages: ['sandclave:loops/v1'] },
      { defaultCapabilities: [] }, { catalogTools: ['files_read'] }, { catalogCapabilities: ['llm.chat'] }]) {
      expect(applyCompositionEdit({ ...snap, ...changed }, plan)).toEqual({ ok: false, reason: 'stale' })
    }
    expect(planCompositionEdit({ ...snap, catalogLoopsDigest: 'different' }, add).ok).toBe(false)
    expect(planCompositionEdit({ ...snap, catalogToolsDigest: 'different' }, add).ok).toBe(false)
    expect(planCompositionEdit({ ...snap, catalogCapabilities: ['llm.chat'] }, add).ok).toBe(false)
    expect(planCompositionEdit({ ...snap, catalogTools: ['files_read'] }, add).ok).toBe(false)
    expect(planCompositionEdit(edit(snap, add), add).ok).toBe(false)
  })
})

describe('progressive built-in behaviors', () => {
  for (const [behavior, fallback] of [['assistant', 'respond(msg'], ['agent', 'execute(msg.text']] as const) {
    it('keeps ' + behavior + ' options and command editing across expansion', () => {
      const start = baseSnapshot({ 'loop.ts': 'import { loops as L } from "sandclave:loops/v1";\nfunction loop() { L.chat({ maxToolCalls: 2 }); }' })
      const change = planCompositionEdit(start, { kind: 'set-behavior', behavior })
      expect(change.ok).toBe(true)
      if (!change.ok) return
      expect(change.configProposal.addCapabilities).toEqual(behavior === 'assistant' ? ['memory'] : [])
      const snapshot = baseSnapshot(change.nextFiles)
      const command = planCompositionEdit(snapshot, { kind: 'add-command', command: '/help', reply: 'hi' })
      expect(command.ok && command.nextFiles['loop.ts']).toContain('return L.' + fallback + ', { maxToolCalls: 2 })')
      if (!command.ok) return
      const second = planCompositionEdit(baseSnapshot(command.nextFiles), { kind: 'add-command', command: '/ping', reply: 'pong' })
      expect(second.ok && second.nextFiles['loop.ts']).toContain('/ping')
      const expanded = planCompositionEdit(snapshot, { kind: 'expand-chat' })
      expect(expanded.ok && expanded.nextFiles['loop.ts']).toContain('const result = L.' + fallback)
    })
  }

  it('preserves computed history and rejects incompatible ranges', () => {
    const snapshot = baseSnapshot({ 'loop.ts': 'import { loops } from "sandclave:loops/v1";\nfunction loop() { loops.assistant({ history: count }); }' })
    expect(planCompositionEdit(snapshot, { kind: 'set-limits', history: 3 }).ok).toBe(false)
    snapshot.files['loop.ts'] = snapshot.files['loop.ts'].replace('count', '6')
    expect(planCompositionEdit(snapshot, { kind: 'set-limits', history: 101 }).ok).toBe(false)
    const change = planCompositionEdit(snapshot, { kind: 'set-limits', history: 3 })
    expect(change.ok && change.nextFiles['loop.ts']).toContain('history: 3')
  })
})

it('reviews removal of history when switching back to a stateless loop', () => {
  for (const options of ['history: 6, maxToolCalls: 4', 'maxToolCalls: 4, history: 6']) {
    const snapshot = baseSnapshot({ 'loop.ts': 'import { loops } from "sandclave:loops/v1";\nfunction loop() { loops.assistant({ ' + options + ' }); }' })
    const change = planCompositionEdit(snapshot, { kind: 'set-behavior', behavior: 'chat' })
    expect(change.ok && change.nextFiles['loop.ts']).toMatch(/loops\.chat\(\{\s*maxToolCalls: 4\s*\}\)/)
  }
})

it('proposes storage only for empty profiles and respects manual YAML and code-only updates', () => {
  const files = { 'loop.ts': 'import { loops } from "sandclave:loops/v1";\nfunction loop() { loops.chat(); }' }
  for (const memory of ['', 'custom', '__inline__']) {
    for (const rawDirty of [false, true]) {
      const snapshot = baseSnapshot(files, { memory, rawDirty })
      const plan = planCompositionEdit(snapshot, { kind: 'set-behavior', behavior: 'assistant' })
      expect(plan.ok).toBe(true)
      if (!plan.ok) return
      const codeOnly = applyCompositionEdit(snapshot, plan, false)
      expect(codeOnly.ok && codeOnly.memory).toBeUndefined()
      const updated = applyCompositionEdit(snapshot, plan, true)
      expect(updated.ok && updated.memory).toBe(!memory && !rawDirty ? 'conversational' : undefined)
      expect(applyCompositionEdit({ ...snapshot, memory: 'changed' }, plan, true).ok).toBe(false)
    }
  }
})
