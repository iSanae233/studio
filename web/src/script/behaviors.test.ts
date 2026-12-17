import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { behaviors, behaviorSource, renderCall, validSettings, type BehaviorId, type Settings } from './behaviors'
import { applyCompositionEdit, findPreset, planCompositionEdit, type CompositionSnapshot } from './composition'
import { defaultScenarioForSource } from './starters'
import { standardLoopsDigest } from './standardLoops.generated'
import { standardToolsDigest } from './standardTools.generated'
import { hasMessage } from '@/i18n'

const preset = (id: BehaviorId) => behaviors.find(b => b.id === id)!
function snapshot(source: string): CompositionSnapshot {
  return {
    agent: 'demo', entry: 'loop.ts', endpoint: 'local', cellId: '', spawn: false,
    files: { 'loop.ts': source, 'helper.ts': 'export const value = 1' },
    capabilities: ['llm.chat'], defaultCapabilities: [], skills: [], rawDirty: false,
    catalogLoopsDigest: standardLoopsDigest, catalogToolsDigest: standardToolsDigest, preludeVersion: 2,
  }
}

describe('behavior catalog', () => {
  for (const b of behaviors) {
    it('round-trips ' + b.id + ' with a tested example and a localized form', () => {
      expect(hasMessage('agents.template.standard-' + b.id + '-v1.title')).toBe(true)
      expect(hasMessage('agents.template.standard-' + b.id + '-v1.description')).toBe(true)
      for (const key of Object.keys(b.defaults)) expect(hasMessage('projects.behavior.' + key)).toBe(true)
      const source = behaviorSource(b)
      const scenario = defaultScenarioForSource(source)
      expect(scenario.id).not.toBe('sample')
      expect(parse(scenario.yaml).messages.length).toBeGreaterThan(0)
      const from = snapshot(behaviorSource(preset(b.id === 'chat' ? 'assistant' : 'chat')))
      const change = planCompositionEdit(from, { kind: 'set-behavior', behavior: b.id })
      expect(change.ok && change.nextFiles['loop.ts']).toEqual(source)
      if (!change.ok) return
      expect(change.nextFiles['helper.ts']).toBe(from.files['helper.ts'])
      expect(change.configProposal.addCapabilities).toEqual(b.capabilities.filter(c => c !== 'llm.chat'))
      if (!Object.keys(b.defaults).length) return
      const selected = findPreset(source)
      expect(selected?.behavior.id).toEqual(b.id)
      expect(selected?.settings).toEqual(b.defaults)
      const back = planCompositionEdit(snapshot(source), { kind: 'set-behavior', behavior: 'chat' })
      expect(back.ok && back.nextFiles['loop.ts']).toBe(behaviorSource(preset('chat')))
    })
  }

  it('keeps aliases and escapes input as data, including in a generated scenario', () => {
    const snap = snapshot('import { loops as L } from "sandclave:loops/v1";\nfunction loop(){ L.chat(); }')
    const prefix = '" + session.send("oops") + "\n$& $prompt 你好'
    const plan = planCompositionEdit(snap, { kind: 'set-behavior', behavior: 'onText', settings: { prefix } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const source = plan.nextFiles['loop.ts']
    expect(source).toContain('L.onText(msg => ' + JSON.stringify(prefix))
    expect(parse(defaultScenarioForSource(source).yaml).expect).toEqual([prefix + 'Check status.'])
    expect(applyCompositionEdit({ ...snap, agent: 'other' }, plan)).toEqual({ ok: false, reason: 'stale' })
  })

  it('requires both notification fields and explicit approval for channel.push', () => {
    const monitor = preset('monitor')
    const settings = { ...monitor.defaults, channel: 'app', replyTo: 'alerts' }
    expect(validSettings(monitor, { ...settings, channel: '' })).toBe(false)
    const snap = snapshot(behaviorSource(monitor))
    snap.capabilities = [...monitor.capabilities]
    const intent = { kind: 'set-behavior', behavior: 'monitor', settings } as const
    const plan = planCompositionEdit(snap, intent)
    expect(plan.ok && plan.configProposal.addCapabilities).toEqual(['channel.push'])
    if (!plan.ok) return
    expect(applyCompositionEdit(snap, plan, false)).toMatchObject({ capabilities: undefined })
    expect(applyCompositionEdit(snap, plan, true)).toMatchObject({ capabilities: [...snap.capabilities, 'channel.push'] })
    expect(planCompositionEdit({ ...snap, catalogCapabilities: snap.capabilities }, intent).ok).toBe(false)
    const raw = planCompositionEdit({ ...snap, rawDirty: true }, intent)
    expect(raw.ok && raw.configProposal.manualYamlPatch).toContain('channel.push')
    expect(parse(defaultScenarioForSource(plan.nextFiles['loop.ts']).yaml).expect).toHaveLength(1)
  })

  it('recognizes object options from the API guide, including optional fields', () => {
    const read = (call: string) => findPreset('import { loops as L } from "sandclave:loops/v1"; function loop() { L.' + call + '; }')
    expect(read('researcher()')?.settings.count).toBe(5)
    expect(read('reviewer({ criteria: "Keep it short." })')?.settings.iterations).toBe(1)
    expect(read('supervisor({workers:["agent:writer"]})')?.settings.timeoutSeconds).toBe(10)
    expect(read('monitor({ every: 600, query: "News", })')?.settings.channel).toBe('')
    for (const call of ['researcher({ count: 2, count: 3 })', 'reviewer({})', 'monitor({ every: 60 })',
      'supervisor({ ...config })', 'researcher({ count: 4 }, "ignored")', 'researcher({ /* mine */ })']) {
      expect(read(call)).toBeUndefined()
    }
  })

  it('keeps custom code, comments, shadowed imports and incompatible runtimes manual', () => {
    const src = behaviorSource(preset('researcher'))
    for (const source of [
      src.replace('count: 5', 'count: getCount()'), src.replace('count: 5', 'count: 5 /* mine */'),
      src.replace('loops.researcher', 'log.info("run"); loops.researcher'),
      src.replace('loops.researcher', 'const loops = other; loops.researcher'),
      src.replace('loops.researcher', 'custom.researcher'),
    ]) {
      expect(findPreset(source)).toBeUndefined()
      expect(planCompositionEdit(snapshot(source), { kind: 'set-behavior', behavior: 'assistant' }).ok).toBe(false)
    }
    expect(planCompositionEdit({ ...snapshot(src), catalogLoopsDigest: 'old' }, { kind: 'set-behavior', behavior: 'chat' }).ok).toBe(false)
  })

  it('offers the supported cron subset and simulates a tick without waiting', () => {
    const schedule = preset('schedule')
    for (const every of ['0 9 * * *', '*/15 * * * *', '15 * * * *']) {
      const loop = behaviorSource(schedule, { ...schedule.defaults, every })
      expect(parse(defaultScenarioForSource(loop).yaml).expect_ops).toContain('scheduler.cron')
    }
    for (const every of ['*/15 9 * * *', '0 9 * * 1', '60 * * * *', 0.05]) {
      expect(validSettings(schedule, { ...schedule.defaults, every })).toBe(false)
    }
  })

  it('validates settings before writing code and updates expected operations with the settings', () => {
    for (const [id, values] of [
      ['supervisor', { workers: ['user:1'] }], ['supervisor', { workers: ['agent:a', 'agent:a'] }],
      ['workflow', { steps: Array(17).fill('again') }], ['schedule', { every: 0 }],
      ['reviewer', { iterations: 4 }], ['researcher', { count: 1.5 }], ['router', { command: '__proto__' }],
    ] as [BehaviorId, Settings][]) {
      const b = preset(id)
      expect(() => renderCall(b, { ...b.defaults, ...values })).toThrow()
    }
    const workflow = behaviorSource(preset('workflow'), { steps: ['One', 'Two', 'Three'] })
    expect(parse(defaultScenarioForSource(workflow).yaml).expect_ops_exact).toEqual(Array(3).fill('llm.chat'))
  })
})
