// Pure helpers for time-travel scrubbing, `sandclave loop test` scenario
// export, and side-by-side run comparison in the Playground.
import { parse, stringify } from 'yaml'
import type { LoopTestAssertion, TraceEvent } from '@/api/types'
import { lex } from '@/script/lexer'
import type { Message } from './model'
import scenarioOps from '@/script/scenario-ops.generated.json'

const observable = new Set(scenarioOps)

export interface PlaygroundRun {
  id: string
  label: string
  source: 'live' | 'replay'
  agent: string
  createdAt: string
  ok: boolean
  durationMs: number
  sends: string[]
  ops: string[]
  events: TraceEvent[]
  assertions?: LoopTestAssertion[]
  yaml?: string
}

export interface TimeTravelSlice {
  step: number
  total: number
  current: TraceEvent | null
  elapsedMs: number
  tokensIn: number
  tokensOut: number
  tokensReasoning: number
  errorCount: number
  safetyCount: number
  opsSoFar: number
  repliesSoFar: string[]
  visibleEvents: TraceEvent[]
}

export interface RunMetricsSummary {
  ok: boolean
  durationMs: number
  tokensIn: number
  tokensOut: number
  tokensReasoning: number
  opCount: number
  errorCount: number
  sendCount: number
}

export interface RunReplyDiffRow {
  index: number
  base: string
  cand: string
  same: boolean
}

export interface RunOpDiffRow {
  index: number
  status: 'same' | 'changed' | 'added' | 'removed'
  base?: TraceEvent
  cand?: TraceEvent
}

export interface RunComparison {
  base: RunMetricsSummary
  cand: RunMetricsSummary
  delta: {
    durationMs: number
    tokensIn: number
    tokensOut: number
    tokensReasoning: number
    opCount: number
    errorCount: number
    sendCount: number
  }
  replyDiff: RunReplyDiffRow[]
  opDiff: RunOpDiffRow[]
}

export function traceDurationMs(events: TraceEvent[], explicitMs?: number): number {
  if (explicitMs !== undefined && explicitMs > 0) return explicitMs
  if (events.length >= 2) {
    const start = Date.parse(events[0].ts)
    const end = Date.parse(events[events.length - 1].ts)
    if (!Number.isNaN(start) && !Number.isNaN(end) && end >= start) {
      const span = end - start
      if (span > 0) return span
    }
  }
  let sum = 0
  for (const ev of events) {
    if (ev.kind === 'op.end' && (ev.duration_ms ?? 0) > 0) sum += ev.duration_ms ?? 0
  }
  return sum
}

export function sliceTraceAt(events: TraceEvent[], requestedStep: number): TimeTravelSlice {
  const total = events.length
  if (total === 0) {
    return {
      step: 0,
      total: 0,
      current: null,
      elapsedMs: 0,
      tokensIn: 0,
      tokensOut: 0,
      tokensReasoning: 0,
      errorCount: 0,
      safetyCount: 0,
      opsSoFar: 0,
      repliesSoFar: [],
      visibleEvents: [],
    }
  }
  const step = Math.max(0, Math.min(requestedStep, total - 1))
  const visible = events.slice(0, step + 1)
  const firstTs = Date.parse(visible[0].ts)
  const curTs = Date.parse(visible[visible.length - 1].ts)
  let elapsedMs = !Number.isNaN(firstTs) && !Number.isNaN(curTs) && curTs >= firstTs ? curTs - firstTs : 0
  let opMsSum = 0
  let tokensIn = 0
  let tokensOut = 0
  let tokensReasoning = 0
  let errorCount = 0
  let safetyCount = 0
  let opsSoFar = 0
  const repliesSoFar: string[] = []

  for (const ev of visible) {
    tokensIn += ev.tokens_in || 0
    tokensOut += ev.tokens_out || 0
    tokensReasoning += ev.tokens_reasoning || 0
    if (ev.kind === 'error' || !ev.ok) {
      if (ev.err || ev.kind === 'error') errorCount++
    }
    if (ev.kind === 'safety') safetyCount++
    if (ev.kind === 'op.end') {
      opsSoFar++
      opMsSum += ev.duration_ms || 0
    }
    if (ev.kind === 'reply' && ev.ok && ev.text) {
      repliesSoFar.push(ev.text)
    }
  }
  if (elapsedMs === 0 && opMsSum > 0) elapsedMs = opMsSum

  return {
    step,
    total,
    current: visible[visible.length - 1],
    elapsedMs,
    tokensIn,
    tokensOut,
    tokensReasoning,
    errorCount,
    safetyCount,
    opsSoFar,
    repliesSoFar,
    visibleEvents: visible,
  }
}

/** True when the scenario YAML explicitly specifies a non-empty `agent:` field. */
export function yamlHasExplicitAgent(yaml: string): boolean {
  try {
    const name = parse(yaml)?.agent
    return typeof name === 'string' && name.trim() !== ''
  } catch {
    return false
  }
}

function yamlAgent(name: string): string {
  return /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name) && !/^(true|false|null)$/i.test(name) ? name : yamlStr(name)
}

export function starterScenarioYAML(agent: string): string {
  const target = agent.trim() || 'assistant'
  return [
    'agent: ' + yamlAgent(target),
    `messages:`,
    `  - from: tester`,
    `    text: "Hello!"`,
    `llm:`,
    `  - match: "Hello"`,
    `    text: "Hi! How can I help today?"`,
    `    usage:`,
    `      input: 16`,
    `      output: 9`,
    `expect_contains:`,
    `  - "How can I help"`,
    `expect_ops:`,
    `  - llm.chat`,
    '',
  ].join('\n')
}

// The CLI has no access to an agent registry. Export a reference to the
// user's local source without embedding the deployed loop or package paths.
export function portableScenario(yaml: string, loop: string): string {
  const scenario = parse(yaml)
  if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)) throw new Error('Expected a YAML mapping')
  delete scenario.loop_source
  delete scenario.packages
  scenario.loop = loop.trim()
  return stringify(scenario)
}

function yamlStr(raw: string): string {
  return JSON.stringify(raw)
}

function extractLLMReplyText(ev: TraceEvent): string {
  if (!ev.text) return ''
  try {
    const parsed = JSON.parse(ev.text) as { text?: unknown }
    if (typeof parsed?.text === 'string') return parsed.text
    if (typeof parsed === 'object') return ''
  } catch {
    /* non-JSON text passes through */
  }
  return ev.text
}

function matchSnippet(text: string): string {
  const line = text.trim().split(/\r?\n/)[0]?.trim() ?? ''
  return line.length > 48 ? line.slice(0, 48).trim() : line
}

export interface ScenarioExportResult {
  yaml: string
  warnings: string[]
  redactedCount: number
  incomplete: boolean
}

export interface CandidateCallSite {
  file: string
  line: number
  col: number
  snippet: string
}

export function redactSensitiveText(input: string): { text: string; redacted: number } {
  if (!input) return { text: input, redacted: 0 }
  let redacted = 0
  let out = input
  const patterns: RegExp[] = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|xoxb-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{12,})\b/g,
    /\b(password|token|api[_-]?key|secret)\s*[:=]\s*["']?([^\s"',;]{4,})["']?/gi,
  ]
  out = out.replace(patterns[0], () => {
    redacted++
    return '[REDACTED_PRIVATE_KEY]'
  })
  out = out.replace(patterns[1], () => {
    redacted++
    return 'Bearer [REDACTED]'
  })
  out = out.replace(patterns[2], () => {
    redacted++
    return '[REDACTED_SECRET]'
  })
  out = out.replace(patterns[3], (_m, key) => {
    redacted++
    return `${key}=[REDACTED]`
  })
  return { text: out, redacted }
}

export function findCandidateCallSites(files: Record<string, string>, op: string): CandidateCallSite[] {
  const parts = op.split('.').filter(Boolean)
  if (parts.length === 0) return []
  const out: CandidateCallSite[] = []
  for (const file of Object.keys(files).sort()) {
    const src = files[file]
    if (!src) continue
    const lines = src.split('\n')
    const { tokens } = lex(src)
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].kind !== 'name' || tokens[i].lit !== parts[0]) continue
      let idx = i
      let matched = true
      for (let p = 1; p < parts.length; p++) {
        if (tokens[idx + 1]?.lit !== '.' || tokens[idx + 2]?.lit !== parts[p]) {
          matched = false
          break
        }
        idx += 2
      }
      if (!matched) continue
      const after = tokens[idx + 1]
      if (after?.lit !== '(' && after?.lit !== '<') continue
      const t = tokens[i]
      out.push({
        file,
        line: t.line + 1,
        col: t.col + 1,
        snippet: (lines[t.line] ?? '').trim(),
      })
    }
  }
  return out
}

export function exportTraceScenario(agent: string, messages: Message[], events: TraceEvent[], includeAgent = true): ScenarioExportResult {
  const target = agent.trim() || events.find((e) => e.agent)?.agent || 'assistant'
  let redactedCount = 0
  const redact = (s: string): string => {
    const r = redactSensitiveText(s)
    redactedCount += r.redacted
    return r.text
  }
  const warnings: string[] = []
  let incomplete = false

  // Group events by turn (falling back to turn.start boundaries).
  interface TurnBucket {
    id: string
    userText: string
    events: TraceEvent[]
  }
  const buckets: TurnBucket[] = []
  const byTurnId = new Map<string, TurnBucket>()
  let syntheticIdx = 0

  for (const ev of events) {
    const tid = ev.turn?.trim()
    if (tid) {
      let b = byTurnId.get(tid)
      if (!b) {
        b = { id: tid, userText: '', events: [] }
        byTurnId.set(tid, b)
        buckets.push(b)
      }
      if (ev.kind === 'turn.start' && ev.text?.trim() && !b.userText) {
        b.userText = ev.text
      }
      b.events.push(ev)
      continue
    }
    if (ev.kind === 'turn.start' || buckets.length === 0) {
      const b: TurnBucket = {
        id: `turn-${syntheticIdx++}`,
        userText: ev.kind === 'turn.start' && ev.text?.trim() ? ev.text : '',
        events: [ev],
      }
      buckets.push(b)
    } else {
      buckets[buckets.length - 1].events.push(ev)
    }
  }

  const msgUsers = messages.filter((m) => m.role === 'you' && m.text.trim() !== '').map((m) => m.text)
  if (buckets.length === 0 && msgUsers.length > 0) {
    for (let i = 0; i < msgUsers.length; i++) {
      buckets.push({ id: `msg-${i}`, userText: msgUsers[i], events: [] })
    }
  } else {
    let msgIdx = 0
    for (const b of buckets) {
      if (!b.userText && msgIdx < msgUsers.length) {
        b.userText = msgUsers[msgIdx]
      }
      if (b.userText) msgIdx++
    }
  }

  const userTexts = buckets.map((b) => redact(b.userText))
  const missingInput = userTexts.length === 0 || userTexts.some((u) => !u.trim())
  if (userTexts.length === 0) {
    userTexts.push('')
  }
  if (missingInput) {
    incomplete = true
    warnings.push('missing_input')
  }

  const replyTexts: string[] = []
  for (const m of messages) {
    if (m.role === 'agent' && m.text.trim() !== '' && !m.pending) replyTexts.push(redact(m.text))
  }
  if (replyTexts.length === 0) {
    for (const ev of events) {
      if (ev.kind === 'reply' && ev.ok && ev.text?.trim()) replyTexts.push(redact(ev.text))
    }
  }

  const llmMocks: Array<{ match: string; text: string; inTok?: number; outTok?: number; reasTok?: number; truncated?: boolean; multiInTurn?: boolean }> = []
  for (let bi = 0; bi < buckets.length; bi++) {
    const b = buckets[bi]
    const turnUser = userTexts[bi] ?? ''
    const turnLLMs = b.events.filter((ev) => ev.kind === 'op.end' && ev.op === 'llm.chat' && ev.ok)
    if (turnLLMs.length > 1) {
      incomplete = true
      warnings.push('multi_llm_per_turn')
    }
    for (const ev of turnLLMs) {
      const rawTxt = extractLLMReplyText(ev)
      const txt = redact(rawTxt)
      const truncated = rawTxt.endsWith('…')
      if (!txt || truncated) {
        incomplete = true
        warnings.push(truncated ? 'truncated_payload' : 'missing_llm_payload')
      }
      llmMocks.push({
        match: matchSnippet(turnUser),
        text: txt,
        inTok: ev.tokens_in,
        outTok: ev.tokens_out,
        reasTok: ev.tokens_reasoning,
        truncated,
        multiInTurn: turnLLMs.length > 1,
      })
    }
  }

  const toolCalls = events.filter((ev) => ev.kind === 'op.end' && ev.op === 'tools.run' && ev.tool)
  const toolCounts = new Map<string, number>()
  for (const ev of toolCalls) {
    toolCounts.set(ev.tool!, (toolCounts.get(ev.tool!) ?? 0) + 1)
  }
  const toolsUsed = Array.from(toolCounts.keys())
  if (Array.from(toolCounts.values()).some((c) => c > 1)) {
    incomplete = true
    warnings.push('repeated_tool_calls')
  }
  const opsUsed = events.flatMap(ev => {
    if (ev.kind === 'turn.skip') return ['session.skip']
    if (ev.kind !== 'op.end' || !ev.op || ev.op === 'session.skip') return []
    return observable.has(ev.op) ? [ev.op] : []
  })

  const lines = [
    '# Generated draft. Review mock outputs, redactions, and message matching before running.',
    ...(incomplete ? ['# NOTE: Marked incomplete — verify multi-call turns, repeated tools, or missing payloads.'] : []),
    ...(redactedCount > 0 ? [`# NOTE: Redacted ${redactedCount} secret-like value(s) from captured payloads.`] : []),
    ...(includeAgent ? ['agent: ' + yamlAgent(target)] : []),
    ...(missingInput ? ['# TODO: input was not captured. Replace the empty message.'] : []),
    'messages:',
  ]
  for (const u of userTexts) {
    lines.push(`  - from: tester`)
    lines.push(`    text: ${yamlStr(u)}`)
  }
  if (llmMocks.length > 0) {
    lines.push(`llm:`)
    for (const m of llmMocks) {
      if (m.multiInTurn) lines.push('  # TODO: multiple llm.chat calls in one turn; tool-call loop mocks may need manual differentiation.')
      if (m.truncated) lines.push('  # TODO: captured LLM payload was truncated; verify full expected text.')
      else if (!m.text) lines.push('  # TODO: missing LLM output or tool call. Supply a mock.')
      lines.push(`  - match: ${yamlStr(m.match)}`)
      lines.push(`    text: ${yamlStr(m.text)}`)
      if ((m.inTok || 0) + (m.outTok || 0) + (m.reasTok || 0) > 0) {
        lines.push(`    usage:`)
        if ((m.inTok || 0) > 0) lines.push(`      input: ${m.inTok}`)
        if ((m.outTok || 0) > 0) lines.push(`      output: ${m.outTok}`)
        if ((m.reasTok || 0) > 0) lines.push(`      reasoning: ${m.reasTok}`)
      }
    }
  }
  if (toolsUsed.length > 0) {
    lines.push(`tools:`)
    for (const name of toolsUsed) {
      lines.push(`  ${JSON.stringify(name)}:`)
      const failed = events.some((ev) => ev.kind === 'op.end' && ev.tool === name && !ev.ok)
      if ((toolCounts.get(name) ?? 0) > 1) {
        lines.push(`    # TODO: tool ${JSON.stringify(name)} was called ${toolCounts.get(name)} times; mock returns a single static value.`)
      } else {
        lines.push('    # TODO: generated tool mock. Replace with expected output.')
      }
      lines.push('    ok: ' + !failed)
    }
  }
  if (replyTexts.length > 0) {
    lines.push(`expect_contains:`)
    for (const r of replyTexts) {
      lines.push(`  - ${yamlStr(matchSnippet(r) || r)}`)
    }
  }
  if (opsUsed.length > 0) {
    lines.push(`expect_ops:`)
    for (const op of opsUsed) {
      lines.push(`  - ${op}`)
    }
  }
  lines.push('')
  return {
    yaml: lines.join('\n'),
    warnings: Array.from(new Set(warnings)),
    redactedCount,
    incomplete,
  }
}

export function traceToScenarioYAML(agent: string, messages: Message[], events: TraceEvent[]): string {
  return exportTraceScenario(agent, messages, events).yaml
}

export function buildRunFromLiveThread(
  agent: string,
  thread: string,
  messages: Message[],
  events: TraceEvent[],
  label?: string,
): PlaygroundRun {
  // Compare one turn even if a refresh loaded the entire trace ring.
  const start = events.findLastIndex((event) => event.kind === 'turn.start')
  if (start >= 0) events = events.slice(start)
  else if (events.at(-1)?.turn) {
    const turn = events.at(-1)?.turn
    events = events.filter((event) => event.turn === turn)
  }
  const lastInput = messages.findLastIndex((message) => message.role === 'you')
  messages = lastInput >= 0 ? messages.slice(lastInput) : []
  const sends: string[] = []
  for (const m of messages) {
    if (m.role === 'agent' && !m.pending && m.text !== '') sends.push(m.text)
  }
  if (sends.length === 0) {
    for (const ev of events) {
      if (ev.kind === 'reply' && ev.ok && ev.text) sends.push(ev.text)
    }
  }
  const ops = events.filter((ev) => ev.kind === 'op.end' && ev.op).map((ev) => ev.op!)
  const hasErr = events.some((ev) => ev.kind === 'error' || (!ev.ok && !!ev.err))
  return {
    id: `live:${agent}:${thread}:${events.length}:${Date.now()}`,
    label: label ?? `${agent} · ${thread.slice(0, 8)} · ${events[0]?.turn || events[0]?.ts || ''}`,
    source: 'live',
    agent,
    createdAt: new Date().toISOString(),
    ok: !hasErr,
    durationMs: traceDurationMs(events),
    sends,
    ops,
    events,
    yaml: traceToScenarioYAML(agent, messages, events),
  }
}

export function summarizeRun(run: PlaygroundRun): RunMetricsSummary {
  const s = sliceTraceAt(run.events, Math.max(0, run.events.length - 1))
  return {
    ok: run.ok,
    durationMs: run.durationMs > 0 ? run.durationMs : s.elapsedMs,
    tokensIn: s.tokensIn,
    tokensOut: s.tokensOut,
    tokensReasoning: s.tokensReasoning,
    opCount: run.ops.length > 0 ? run.ops.length : s.opsSoFar,
    errorCount: s.errorCount,
    sendCount: run.sends.length > 0 ? run.sends.length : s.repliesSoFar.length,
  }
}

function timelineEvents(events: TraceEvent[]): TraceEvent[] {
  return events.filter((ev) => ev.kind === 'op.end' || ev.kind === 'safety' || ev.kind === 'error' || ev.kind === 'reply')
}

function sigOf(ev: TraceEvent): string {
  return `${ev.kind}|${ev.op ?? ''}|${ev.tool ?? ''}`
}

function sameStep(a: TraceEvent, b: TraceEvent): boolean {
  return (
    a.kind === b.kind &&
    (a.op ?? '') === (b.op ?? '') &&
    (a.tool ?? '') === (b.tool ?? '') &&
    (a.model ?? '') === (b.model ?? '') &&
    a.ok === b.ok &&
    (a.err ?? '') === (b.err ?? '')
  )
}

export function compareRuns(baseRun: PlaygroundRun, candRun: PlaygroundRun): RunComparison {
  const base = summarizeRun(baseRun)
  const cand = summarizeRun(candRun)
  const maxReplies = Math.max(baseRun.sends.length, candRun.sends.length)
  const replyDiff: RunReplyDiffRow[] = []
  for (let i = 0; i < maxReplies; i++) {
    const a = baseRun.sends[i] ?? ''
    const b = candRun.sends[i] ?? ''
    replyDiff.push({ index: i, base: a, cand: b, same: a.trim() === b.trim() })
  }

  const aEv = timelineEvents(baseRun.events)
  const bEv = timelineEvents(candRun.events)
  const n = aEv.length
  const m = bEv.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (sigOf(aEv[i]) === sigOf(bEv[j])) {
        dp[i][j] = 1 + dp[i + 1][j + 1]
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const opDiff: RunOpDiffRow[] = []
  let i = 0
  let j = 0
  let idx = 0
  while (i < n && j < m) {
    if (sigOf(aEv[i]) === sigOf(bEv[j])) {
      opDiff.push({
        index: idx++,
        status: sameStep(aEv[i], bEv[j]) ? 'same' : 'changed',
        base: aEv[i],
        cand: bEv[j],
      })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      opDiff.push({ index: idx++, status: 'removed', base: aEv[i++] })
    } else {
      opDiff.push({ index: idx++, status: 'added', cand: bEv[j++] })
    }
  }
  while (i < n) opDiff.push({ index: idx++, status: 'removed', base: aEv[i++] })
  while (j < m) opDiff.push({ index: idx++, status: 'added', cand: bEv[j++] })

  return {
    base,
    cand,
    delta: {
      durationMs: cand.durationMs - base.durationMs,
      tokensIn: cand.tokensIn - base.tokensIn,
      tokensOut: cand.tokensOut - base.tokensOut,
      tokensReasoning: cand.tokensReasoning - base.tokensReasoning,
      opCount: cand.opCount - base.opCount,
      errorCount: cand.errorCount - base.errorCount,
      sendCount: cand.sendCount - base.sendCount,
    },
    replyDiff,
    opDiff,
  }
}
