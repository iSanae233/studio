import type { TraceEvent } from '@/api/types'

export interface AggregatedTraceItem {
  key: string
  event: TraceEvent
  startEvent?: TraceEvent
  endEvent?: TraceEvent
  isOp: boolean
  running: boolean
  durationMs?: number
}

/** Formats an execution duration in milliseconds for trace rows. */
export function formatTraceDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  if (ms === 0) return '<1ms'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')}s`
  const mins = Math.floor(ms / 60_000)
  const secs = Math.round((ms % 60_000) / 1000)
  return `${mins}m ${secs}s`
}

function matchPendingIndex(pending: { index: number; ev: TraceEvent }[], endEv: TraceEvent): number {
  const endOp = endEv.op ?? ''
  const endTurn = (endEv.turn ?? '').trim()
  const endTool = (endEv.tool ?? '').trim()
  for (let i = pending.length - 1; i >= 0; i--) {
    const startEv = pending[i].ev
    if ((startEv.op ?? '') !== endOp) continue
    const startTurn = (startEv.turn ?? '').trim()
    if (startTurn !== '' && endTurn !== '' && startTurn !== endTurn) continue
    const startTool = (startEv.tool ?? '').trim()
    if (startTool !== '' && endTool !== '' && startTool !== endTool) continue
    return i
  }
  return -1
}

function resolveDurationMs(startEv: TraceEvent | undefined, endEv: TraceEvent): number {
  if (typeof endEv.duration_ms === 'number' && Number.isFinite(endEv.duration_ms) && endEv.duration_ms > 0) {
    return endEv.duration_ms
  }
  if (startEv) {
    const startTs = Date.parse(startEv.ts)
    const endTs = Date.parse(endEv.ts)
    if (Number.isFinite(startTs) && Number.isFinite(endTs) && endTs >= startTs) {
      return endTs - startTs
    }
  }
  return 0
}

/**
 * Aggregates `op.start` / `op.end` pairs into single operation entries with
 * execution duration while preserving non-op events (`turn.start`, `reply`,
 * `safety`, `error`, `turn.end`, etc.) in chronological order.
 */
export function aggregateTraceEvents(events: TraceEvent[]): AggregatedTraceItem[] {
  const out: AggregatedTraceItem[] = []
  const pending: { index: number; ev: TraceEvent }[] = []

  for (const ev of events) {
    if (ev.kind === 'op.start') {
      const idx = out.length
      out.push({
        key: `${ev.seq}@${ev.ts}`,
        event: ev,
        startEvent: ev,
        isOp: true,
        running: true,
      })
      pending.push({ index: idx, ev })
      continue
    }

    if (ev.kind === 'op.end') {
      const pIdx = matchPendingIndex(pending, ev)
      if (pIdx >= 0) {
        const [{ index, ev: startEv }] = pending.splice(pIdx, 1)
        const durationMs = resolveDurationMs(startEv, ev)
        out[index] = {
          key: out[index].key,
          event: {
            ...ev,
            tool: ev.tool || startEv.tool,
            model: ev.model || startEv.model,
            messages: ev.messages ?? startEv.messages,
            duration_ms: durationMs,
          },
          startEvent: startEv,
          endEvent: ev,
          isOp: true,
          running: false,
          durationMs,
        }
      } else {
        const durationMs = resolveDurationMs(undefined, ev)
        out.push({
          key: `${ev.seq}@${ev.ts}`,
          event: { ...ev, duration_ms: durationMs },
          endEvent: ev,
          isOp: true,
          running: false,
          durationMs,
        })
      }
      continue
    }

    if (ev.kind === 'turn.end' || ev.kind === 'error') {
      const evTurn = (ev.turn ?? '').trim()
      for (let i = pending.length - 1; i >= 0; i--) {
        const pTurn = (pending[i].ev.turn ?? '').trim()
        if (evTurn === '' || pTurn === '' || pTurn === evTurn) {
          out[pending[i].index] = {
            ...out[pending[i].index],
            running: false,
          }
          pending.splice(i, 1)
        }
      }
    }

    out.push({
      key: `${ev.seq}@${ev.ts}`,
      event: ev,
      isOp: false,
      running: false,
    })
  }

  return out
}
