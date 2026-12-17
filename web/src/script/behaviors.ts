import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { stringify } from 'yaml'
import { standardLoopsDescriptor } from './standardLoops.generated'

export const behaviors = standardLoopsDescriptor.behaviors
export type Behavior = typeof behaviors[number]
export type BehaviorId = Behavior['id']
export type Settings = Record<string, string | number | readonly string[]>
export interface BehaviorCall {
  behavior: Behavior
  binding: string
  settings: Settings
  from: number
  to: number
}

export function behaviorCaps(behavior: Behavior, settings: Settings): string[] {
  const caps: string[] = [...behavior.capabilities]
  if (behavior.id === 'monitor' && settings.channel) caps.push('channel.push')
  return caps
}

export const ranges: Record<string, [number, number]> = {
  iterations: [1, 3], count: [1, 10], timeoutSeconds: [1, 60],
}

// Intervals and minute steps are converted to signed nanosecond durations.
const maxSeconds = Math.floor((2 ** 63 - 1) / 1e9)

// Match the Runtime scheduler subset. Only minute and hour can vary.
function validSchedule(value: Settings[string]): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0.1 && value <= maxSeconds
  if (typeof value !== 'string') return false
  const fields = value.trim().split(/\s+/)
  if (fields.length !== 5 || fields.slice(2).some(part => part !== '*')) return false
  const [minute, hour] = fields
  if (/^\*\/[1-9]\d*$/.test(minute)) return hour === '*' && Number(minute.slice(2)) <= Math.floor(maxSeconds / 60)
  return /^\d+$/.test(minute) && Number(minute) < 60 &&
    (hour === '*' || (/^\d+$/.test(hour) && Number(hour) < 24))
}

export function validSettings(behavior: Behavior, settings: Settings): boolean {
  const address = /^agent:[\w.-]+$/
  return Object.entries(behavior.defaults).every(([key, initial]) => {
    const value = settings[key]
    if (key === 'every') return validSchedule(value)
    if (typeof initial === 'number') {
      const [min, max] = ranges[key]
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    }
    if (Array.isArray(initial)) {
      if (!Array.isArray(value) || !value.length || !value.every(v => typeof v === 'string' && v.trim())) return false
      return key === 'workers'
        ? value.length <= 8 && new Set(value).size === value.length && value.every(v => address.test(v))
        : value.length <= 16
    }
    if (typeof value !== 'string') return false
    if (key === 'channel' || key === 'replyTo') {
      return value.trim() === value && Boolean(settings.channel) === Boolean(settings.replyTo)
    }
    if (key === 'command') return /^\/[\w-]+$/.test(value)
    if (key === 'address') return address.test(value)
    return !!value.trim()
  })
}

export function renderCall(behavior: Behavior, settings: Settings = behavior.defaults, binding = 'loops'): string {
  if (!validSettings(behavior, settings)) throw new TypeError('Invalid behavior settings')
  return behavior.pattern.replace(/\bloops\b(?=\.)|\$[a-zA-Z]+\b/g, token =>
    token === 'loops' ? binding : JSON.stringify(settings[token.slice(1)]))
}

export function behaviorSource(b: Behavior, settings: Settings = b.defaults): string {
  return '// af-prelude-version: 2\nimport { loops } from "sandclave:loops/v1";\n\nfunction loop() {\n  ' +
    renderCall(b, settings) + ';\n}\n'
}

// These inbox owners take only named options. The same defaults apply when
// handwritten TypeScript omits an optional setting or reorders the fields.
const requiredOptions: Partial<Record<BehaviorId, readonly string[]>> = {
  researcher: [], reviewer: ['criteria'], supervisor: ['workers'], monitor: ['query', 'every'],
}

function matchOptions(source: string, call: SyntaxNode, binding: string): BehaviorCall | undefined {
  const args = call.getChild('ArgList')
  if (!args) return
  const callee = source.slice(call.from, args.from).trim()
  const behavior = behaviors.find(b => requiredOptions[b.id] && callee === binding + '.' + b.id)
  if (!behavior) return
  const settings: Settings = { ...behavior.defaults }
  const seen = new Set<string>()
  const object = args.firstChild?.nextSibling
  if (object?.name === 'ObjectExpression') {
    const rest = object.nextSibling
    if ((rest?.name === ',' ? rest.nextSibling : rest)?.name !== ')') return
    for (let prop = object.firstChild?.nextSibling; prop && prop.name !== '}'; prop = prop.nextSibling) {
      if (prop.name === ',') continue
      const key = prop.firstChild
      const colon = key?.nextSibling
      const value = colon?.nextSibling
      if (prop.name !== 'Property' || key?.name !== 'PropertyDefinition' || colon?.name !== ':' ||
          !value || value.nextSibling) return
      const name = source.slice(key.from, key.to)
      if (seen.has(name) || !Object.hasOwn(settings, name)) return
      seen.add(name)
      try { settings[name] = JSON.parse(source.slice(value.from, value.to)) }
      catch { return }
    }
  } else if (object?.name !== ')') return
  if (requiredOptions[behavior.id]!.some(key => !seen.has(key)) || !validSettings(behavior, settings)) return
  return { behavior, binding, settings, from: call.from, to: call.to }
}

// Match the whole starter expression structurally. Only literal settings may
// differ. A comment, extra statement or computed value keeps the call manual.
const patterns = behaviors.filter(b => !requiredOptions[b.id] && Object.keys(b.defaults).length).map(behavior => ({
  behavior, node: typescriptLanguage.parser.parse(behavior.pattern).topNode.firstChild!.firstChild!,
}))

export function matchBehavior(source: string, call: SyntaxNode, binding: string): BehaviorCall | undefined {
  const options = matchOptions(source, call, binding)
  if (options) return options
  for (const { behavior, node } of patterns) {
    const settings: Settings = {}
    function matches(expected: SyntaxNode, actual: SyntaxNode): boolean {
      const token = behavior.pattern.slice(expected.from, expected.to)
      if (!expected.firstChild && token.startsWith('$') && Object.hasOwn(behavior.defaults, token.slice(1))) {
        try { settings[token.slice(1)] = JSON.parse(source.slice(actual.from, actual.to)) }
        catch { return false }
        return true
      }
      if (expected.name !== actual.name) return false
      if (!expected.firstChild) {
        return source.slice(actual.from, actual.to) === (token === 'loops' ? binding : token)
      }
      let right = actual.firstChild
      for (let left: SyntaxNode | null = expected.firstChild; left; left = left.nextSibling) {
        if (!right || !matches(left, right)) return false
        right = right.nextSibling
      }
      return !right
    }
    if (matches(node, call) && validSettings(behavior, settings)) {
      return { behavior, binding, settings, from: call.from, to: call.to }
    }
  }
}

// Mock only external operations. A timer event, request or shell result must
// exercise the same handler the live runtime would dispatch.
export function behaviorScenario(b: Behavior, settings: Settings = b.defaults) {
  const text = [{ text: 'Check status.' }]
  const clock = typeof settings.every === 'string' ? 'scheduler.cron' : 'scheduler.every'
  const search = { 'search.web': JSON.stringify({ ok: true, results: [
    { title: 'Guide', url: 'https://example.org/guide', snippet: 'The guide is available.' },
  ] }) }
  const worker = { 'agent.request': JSON.stringify({ payload: { text: 'Ready.' } }) }
  const modelCalls = (count: number) => Array(count).fill('llm.chat')
  const scenario = (data: object) => ({ id: b.id, yaml: stringify({ timeout: '3s', ...data }) })
  switch (b.id) {
    case 'researcher':
      return scenario({ messages: text, ops: search, llm: [{ match: 'example.org/guide', text: 'See https://example.org/guide' }],
        expect: ['See https://example.org/guide'], expect_ops: ['search.web', 'llm.chat'] })
    case 'reviewer':
      return scenario({ messages: text, llm: [{ match: 'Review this draft', text: 'Revised.' }, { text: 'Draft.' }],
        expect: ['Revised.'], expect_ops_exact: modelCalls(Number(settings.iterations) + 1) })
    case 'workflow':
      return scenario({ messages: text, llm: [{ text: 'Done.' }], expect: ['Done.'],
        expect_ops_exact: modelCalls((settings.steps as string[]).length) })
    case 'router':
      return scenario({ messages: [{ text: 'hello' }, { text: settings.command + ' status' }], ops: worker,
        expect: [settings.fallback, 'Ready.'], expect_ops: ['agent.request'] })
    case 'worker':
      return scenario({ messages: [{ type: 'request', text: 'Check status.' }], llm: [{ text: 'Ready.' }],
        expect: ['Ready.'], expect_ops: ['llm.chat', 'agent.reply'] })
    case 'supervisor':
      return scenario({ messages: text, ops: worker, llm: [{ match: 'Ready.', text: 'All ready.' }],
        expect: ['All ready.'], expect_ops_exact: [...Array((settings.workers as string[]).length).fill('agent.request'), 'llm.chat'] })
    case 'schedule':
      return scenario({ messages: [{ type: 'timer' }], llm: [{ text: 'Report.' }], expect_ops: [clock, 'llm.chat', 'session.state.set'] })
    case 'monitor':
      return scenario({ messages: [{ type: 'timer' }, { type: 'timer' }], ops: search, expect: settings.channel ? ['Guide\nhttps://example.org/guide'] : [],
        expect_ops: [clock, 'search.web', 'session.state.get', 'session.state.set', 'search.web', 'session.state.get'] })
    case 'onText':
      return scenario({ messages: text, expect: [settings.prefix + 'Check status.'] })
    case 'events':
      return scenario({ messages: [{ text: 'Status?' }, { type: 'shell.result', payload: { state: 'finished' } }, ...text],
        expect: [settings.fallback, 'finished'] })
  }
}
