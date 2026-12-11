import { describe, expect, it } from 'vitest'
import type { TraceEvent } from '@/api/types'
import { eventTurnId, filterTraceForTurn } from './model'

function ev(seq: number, kind: string, extra: Partial<TraceEvent> = {}): TraceEvent {
  return {
    seq,
    ts: `2026-12-11T00:00:0${seq}Z`,
    agent: 'bot',
    session: 'bot|telegram:-1001',
    kind,
    ok: true,
    ...extra,
  }
}

describe('eventTurnId', () => {
  it('prefers explicit turn and falls back to id', () => {
    expect(eventTurnId({ id: 'm1', turn: 't1' })).toBe('t1')
    expect(eventTurnId({ id: 'm1' })).toBe('m1')
    expect(eventTurnId({ id: '  m2  ' })).toBe('m2')
    expect(eventTurnId(null)).toBe('')
  })
})

describe('filterTraceForTurn', () => {
  const multiTurn: TraceEvent[] = [
    ev(1, 'turn.start', { turn: 't1', text: 'hi' }),
    ev(2, 'op.end', { turn: 't1', op: 'llm.chat' }),
    ev(3, 'reply', { turn: 't1', text: 'hello' }),
    ev(4, 'turn.end', { turn: 't1' }),
    ev(5, 'turn.start', { turn: 't2', text: 'run ls' }),
    ev(6, 'op.end', { turn: 't2', op: 'shell.run' }),
    ev(7, 'op.end', { turn: 't2', op: 'llm.chat' }),
    ev(8, 'turn.end', { turn: 't2' }),
    ev(9, 'turn.start', { turn: 't3', text: 'bye' }),
    ev(10, 'op.end', { turn: 't3', op: 'store.get' }),
    ev(11, 'turn.end', { turn: 't3' }),
  ]

  it('returns only the selected turn events in a multi-turn session', () => {
    expect(filterTraceForTurn(multiTurn, 't1').map((e) => e.seq)).toEqual([1, 2, 3, 4])
    expect(filterTraceForTurn(multiTurn, 't2').map((e) => e.seq)).toEqual([5, 6, 7, 8])
    expect(filterTraceForTurn(multiTurn, 't3').map((e) => e.seq)).toEqual([9, 10, 11])
  })

  it('handles turn.skip and safety ingress drop turns', () => {
    const events: TraceEvent[] = [
      ev(1, 'turn.skip', { turn: 't-skip', op: 'session.skip', text: 'not_mentioned' }),
      ev(2, 'safety', { turn: 't-drop', op: 'ingress', ok: false, err: 'blocked' }),
      ev(3, 'turn.start', { turn: 't-ok' }),
      ev(4, 'turn.end', { turn: 't-ok' }),
    ]
    expect(filterTraceForTurn(events, 't-skip').map((e) => e.seq)).toEqual([1])
    expect(filterTraceForTurn(events, 't-drop').map((e) => e.seq)).toEqual([2])
  })

  it('includes legacy untagged error only in the crashing active turn', () => {
    const events: TraceEvent[] = [
      ev(1, 'turn.start', { turn: 't1' }),
      ev(2, 'turn.end', { turn: 't1' }),
      ev(3, 'turn.start', { turn: 't2' }),
      ev(4, 'op.end', { turn: 't2', op: 'llm.chat' }),
      ev(5, 'error', { ok: false, err: 'boom' }),
      ev(6, 'turn.start', { turn: 't3' }),
      ev(7, 'turn.end', { turn: 't3' }),
    ]
    expect(filterTraceForTurn(events, 't1').map((e) => e.seq)).toEqual([1, 2])
    expect(filterTraceForTurn(events, 't2').map((e) => e.seq)).toEqual([3, 4, 5])
    expect(filterTraceForTurn(events, 't3').map((e) => e.seq)).toEqual([6, 7])
  })

  it('handles partially evicted turns and returns [] for fully evicted or unknown turns', () => {
    const partial: TraceEvent[] = [
      ev(10, 'op.end', { turn: 't2', op: 'shell.run' }),
      ev(11, 'turn.end', { turn: 't2' }),
    ]
    expect(filterTraceForTurn(partial, 't2').map((e) => e.seq)).toEqual([10, 11])
    expect(filterTraceForTurn(partial, 't1')).toEqual([])
    expect(filterTraceForTurn(partial, '')).toEqual([])
  })

  it('preserves untagged-only rings for legacy/synthetic compatibility', () => {
    const untagged: TraceEvent[] = [ev(1, 'turn.skip', { text: 'not_mentioned' })]
    expect(filterTraceForTurn(untagged, 'any-id')).toEqual(untagged)
  })
})
