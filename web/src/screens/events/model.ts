import type { StudioEvent, TraceEvent } from '@/api/types'

/** Returns the turn identifier associated with a journal event. */
export function eventTurnId(ev: Pick<StudioEvent, 'id' | 'turn'> | null | undefined): string {
  return (ev?.turn || ev?.id || '').trim()
}

/**
 * Filters a session's trace ring to the events belonging to `turnId`.
 *
 * Keeps compatibility with legacy/synthetic rings where no event carries a
 * `turn` field (returning `events` as-is), and includes untagged `error` or
 * `reload` events that occurred while `turnId` was the active turn before
 * `turn.end`. If `turnId` is not present in a turn-tagged ring, returns `[]`
 * rather than leaking unrelated turns' operations.
 */
export function filterTraceForTurn(events: TraceEvent[], turnId: string): TraceEvent[] {
  const target = turnId.trim()
  if (!target || events.length === 0) return []

  const hasTagged = events.some((ev) => (ev.turn ?? '').trim() !== '')
  if (!hasTagged) return events

  let activeTurn = ''
  const out: TraceEvent[] = []
  for (const ev of events) {
    const evTurn = (ev.turn ?? '').trim()
    if (evTurn !== '') {
      activeTurn = evTurn
      if (evTurn === target) out.push(ev)
      if (ev.kind === 'turn.end') activeTurn = ''
    } else if (activeTurn === target && (ev.kind === 'error' || ev.kind === 'reload')) {
      out.push(ev)
      activeTurn = ''
    }
  }
  return out
}
