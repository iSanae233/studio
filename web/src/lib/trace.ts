import { t } from '@/i18n'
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
    if (startEv.session !== endEv.session) continue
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
            target: ev.target || startEv.target,
            capture: ev.capture ?? startEv.capture,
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
        if (pending[i].ev.session === ev.session && (evTurn === '' || pTurn === '' || pTurn === evTurn)) {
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

/** The host call can succeed even when the guest command or HTTP request fails. */
export function traceFailed(ev: TraceEvent): boolean {
  return Boolean((ev.err && !ev.ok) || ev.kind === 'error' || (ev.kind === 'op.end' && (
    ev.ok === false || ev.timed_out || (ev.exit_code ?? 0) !== 0 || ev.job_state === 'failed' || (ev.http_status ?? 0) >= 400
  )))
}

export function traceObject(text?: string): Record<string, unknown> | undefined {
  if (!text?.trimStart().startsWith('{')) return
  try {
    const obj = JSON.parse(text)
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch { /* A bounded trace can end mid-JSON. Retain the original text. */ }
}

export function tracePreview(item: AggregatedTraceItem): string {
  const ev = item.event
  const text = item.startEvent?.text
  const input = traceObject(text)
  const primary = input?.cmd ?? input?.url ?? input?.path ?? input?.query ?? input?.key ?? input?.selector
  const parts: string[] = []
  if (ev.timed_out) parts.push(t('playground.opTimeout'))
  if (ev.exit_code !== undefined) parts.push(t('playground.exitCode', { code: ev.exit_code }))
  if (ev.http_status !== undefined) parts.push('HTTP ' + ev.http_status)
  if (ev.job_state) parts.push(ev.job_state)
  if (typeof primary === 'string') {
    parts.push(input?.method ? String(input.method) + ' ' + primary : primary)
  } else if (ev.op?.startsWith('shell.') && ev.exit_code === 127 && !ev.timed_out) {
    parts.push(t('playground.notFoundShort'))
  } else if (ev.op === 'llm.chat' && ev.capture === 'details') {
    const names = traceObject(item.endEvent?.text)?.requested_tools
    if (Array.isArray(names) && names.length) parts.push(names.filter(n => typeof n === 'string').join(', '))
  } else if (ev.target && ev.target !== ev.model && ev.target !== ev.tool) {
    parts.push(ev.target)
  } else if (text && ev.op === 'tools.run') {
    parts.push(text.slice(0, 200))
  }
  if (ev.op?.startsWith('shell.') && ev.exit_code && !ev.err) {
    const stderr = traceObject(item.endEvent?.text)?.stderr
    if (typeof stderr === 'string' && stderr.trim()) parts.push(stderr.trim().split('\n')[0])
  }
  return parts.join(' · ').slice(0, 300).replace(/\s+/g, ' ')
}

export function traceRaw(item: AggregatedTraceItem): string {
  return JSON.stringify(item.startEvent && item.endEvent
    ? { start: item.startEvent, end: item.endEvent }
    : item.startEvent ?? item.endEvent ?? item.event, null, 2)
}
