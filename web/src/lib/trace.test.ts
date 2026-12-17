import { describe, expect, it } from 'vitest'
import type { TraceEvent } from '@/api/types'
import { aggregateTraceEvents, formatTraceDuration, traceFailed, tracePreview, traceRaw } from './trace'

function ev(seq: number, kind: string, extra: Partial<TraceEvent> = {}): TraceEvent {
  return {
    seq,
    ts: `2026-12-12T00:00:0${seq}.000Z`,
    agent: 'bot',
    session: 'bot|qq:123',
    kind,
    ok: true,
    ...extra,
  }
}

describe('formatTraceDuration', () => {
  it('formats undefined, zero, ms, seconds, and minutes cleanly', () => {
    expect(formatTraceDuration(undefined)).toBe('')
    expect(formatTraceDuration(0)).toBe('<1ms')
    expect(formatTraceDuration(14)).toBe('14ms')
    expect(formatTraceDuration(1000)).toBe('1s')
    expect(formatTraceDuration(1850)).toBe('1.85s')
    expect(formatTraceDuration(65000)).toBe('1m 5s')
  })
})

describe('aggregateTraceEvents', () => {
  it('pairs op.start and op.end into one item with merged metadata and duration', () => {
    const items = aggregateTraceEvents([
      ev(1, 'turn.start', { turn: 't1', text: 'hi' }),
      ev(2, 'op.start', { turn: 't1', op: 'llm.chat', model: 'gpt-4o', messages: 3 }),
      ev(3, 'op.end', { turn: 't1', op: 'llm.chat', duration_ms: 420, tokens_in: 100, tokens_out: 25 }),
      ev(4, 'turn.end', { turn: 't1' }),
    ])

    expect(items).toHaveLength(3)
    expect(items[0].isOp).toBe(false)
    expect(items[0].event.kind).toBe('turn.start')

    expect(items[1].key).toBe('2@2026-12-12T00:00:02.000Z')
    expect(items[1].isOp).toBe(true)
    expect(items[1].running).toBe(false)
    expect(items[1].durationMs).toBe(420)
    expect(items[1].event.op).toBe('llm.chat')
    expect(items[1].event.model).toBe('gpt-4o')
    expect(items[1].event.messages).toBe(3)
    expect(items[1].event.tokens_in).toBe(100)
    expect(items[1].event.tokens_out).toBe(25)
    expect(items[1].startEvent?.seq).toBe(2)
    expect(items[1].endEvent?.seq).toBe(3)

    expect(items[2].event.kind).toBe('turn.end')
  })

  it('handles sub-millisecond ops and timestamp-based duration fallback', () => {
    const subMs = aggregateTraceEvents([
      ev(1, 'op.start', { ts: '2026-12-12T00:00:01.000Z', op: 'store.get' }),
      ev(2, 'op.end', { ts: '2026-12-12T00:00:01.000Z', op: 'store.get' }),
    ])
    expect(subMs).toHaveLength(1)
    expect(subMs[0].durationMs).toBe(0)
    expect(formatTraceDuration(subMs[0].durationMs)).toBe('<1ms')

    const tsFallback = aggregateTraceEvents([
      ev(1, 'op.start', { ts: '2026-12-12T00:00:01.000Z', op: 'shell.run' }),
      ev(2, 'op.end', { ts: '2026-12-12T00:00:02.250Z', op: 'shell.run' }),
    ])
    expect(tsFallback).toHaveLength(1)
    expect(tsFallback[0].durationMs).toBe(1250)
  })

  it('handles standalone op.end without prior op.start', () => {
    const items = aggregateTraceEvents([
      ev(10, 'op.end', { op: 'shell.run', duration_ms: 85 }),
    ])
    expect(items).toHaveLength(1)
    expect(items[0].isOp).toBe(true)
    expect(items[0].running).toBe(false)
    expect(items[0].durationMs).toBe(85)
    expect(items[0].startEvent).toBeUndefined()
    expect(items[0].endEvent?.seq).toBe(10)
  })

  it('marks in-flight op.start as running and closes unclosed ops on turn.end or error', () => {
    const live = aggregateTraceEvents([
      ev(1, 'op.start', { turn: 't1', op: 'llm.chat' }),
    ])
    expect(live).toHaveLength(1)
    expect(live[0].running).toBe(true)

    const closedByTurnEnd = aggregateTraceEvents([
      ev(1, 'op.start', { turn: 't1', op: 'llm.chat' }),
      ev(2, 'turn.end', { turn: 't1' }),
    ])
    expect(closedByTurnEnd[0].running).toBe(false)

    const closedByError = aggregateTraceEvents([
      ev(1, 'op.start', { turn: 't1', op: 'shell.run' }),
      ev(2, 'error', { turn: 't1', ok: false, err: 'timeout' }),
    ])
    expect(closedByError[0].running).toBe(false)
  })

  it('handles interleaved non-op events and failed op.end', () => {
    const items = aggregateTraceEvents([
      ev(1, 'op.start', { turn: 't1', op: 'tools.run', tool: 'fetch' }),
      ev(2, 'safety', { turn: 't1', op: 'egress', text: 'checked' }),
      ev(3, 'op.end', { turn: 't1', op: 'tools.run', ok: false, err: 'blocked', duration_ms: 12 }),
    ])
    expect(items).toHaveLength(2)
    expect(items[0].isOp).toBe(true)
    expect(items[0].running).toBe(false)
    expect(items[0].durationMs).toBe(12)
    expect(items[0].event.tool).toBe('fetch')
    expect(items[0].event.ok).toBe(false)
    expect(items[0].event.err).toBe('blocked')
    expect(items[1].event.kind).toBe('safety')
  })
})

describe('operation inspector', () => {
  it('shows an exact command even when the host succeeded and the command failed', () => {
    const start = ev(1, 'op.start', { op: 'shell.run', ok: false, text: '{"cmd":"curl example.org","packages":["curl"]}' })
    const end = ev(2, 'op.end', { op: 'shell.run', exit_code: 6, ok: true })
    const [live] = aggregateTraceEvents([start])
    const [item] = aggregateTraceEvents([start, end])
    expect(live.key).toBe(item.key)
    expect(traceFailed(live.event)).toBe(false)
    expect(traceFailed(item.event)).toBe(true)
    expect(tracePreview(item)).toContain('curl example.org')
    expect(JSON.parse(traceRaw(item))).toEqual({ start, end })
  })

  it('handles metadata-only, truncated and incomplete operations', () => {
    const end = ev(2, 'op.end', { op: 'http.request', http_status: 403, target: 'example.org' })
    const [item] = aggregateTraceEvents([end])
    expect(traceFailed(item.event)).toBe(true)
    expect(tracePreview(item)).toBe('HTTP 403 · example.org')
    expect(JSON.parse(traceRaw(item))).toEqual(end)
    const [partial] = aggregateTraceEvents([ev(1, 'op.start', { op: 'shell.run', text: '{"cmd":"partial…' }), ev(2, 'turn.end')])
    expect(tracePreview(partial)).toBe('')
    expect(partial.running).toBe(false)
    expect(traceFailed(ev(3, 'op.end', { op: 'shell.run', exit_code: 0 }))).toBe(false)
    expect(traceFailed(ev(4, 'op.end', { op: 'shell.run', exit_code: 0, timed_out: true }))).toBe(true)
  })

  it('never pairs operations across sessions', () => {
    const items = aggregateTraceEvents([ev(1, 'op.start', { op: 'shell.run' }), ev(2, 'op.end', { session: 'other', op: 'shell.run' })])
    expect(items).toHaveLength(2)
    expect(items[1].startEvent).toBeUndefined()
  })
})
