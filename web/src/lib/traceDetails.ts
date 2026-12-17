import { hasMessage, t } from '@/i18n'
import { traceObject, type AggregatedTraceItem } from './trace'

export type TraceBlock = { title: string; text: string; error?: boolean }
type Fields = Record<string, unknown>

function display(value: unknown): string {
  if (value == null) return ''
  if (Array.isArray(value) && value.every(x => typeof x === 'string')) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value)
}

// Keep the first lines and the final diagnostic. This limit only affects the
// display. Expanding or copying uses the entire recorded field.
export function traceExcerpt(text: string): string {
  const lines = text.split('\n')
  if (lines.length <= 6 && Array.from(text).length <= 1000) return text
  const head = lines.length > 6 ? lines.slice(0, 3).join('\n') : text
  const tail = lines.length > 6 ? lines.slice(-3).join('\n') : text
  return Array.from(head).slice(0, 600).join('') + '\n…\n' + Array.from(tail).slice(-400).join('')
}

function modelInput(text: string) {
  if (!text.trimStart().startsWith('[')) return text
  try {
    const messages: unknown = JSON.parse(text)
    if (!Array.isArray(messages)) return text
    return messages.flatMap(m => typeof m?.role === 'string' && typeof m.content === 'string'
      ? [m.role + '\n' + m.content] : []).join('\n\n')
  } catch {
    return text
  }
}

function shellExitHint(code?: number): string {
  if (code === 127) return t('playground.commandMissing')
  if (code === 126) return t('playground.commandDenied')
  return ''
}

/** Each operation selects the useful parts of its request and response.
 * Unknown fields remain available in the original event. */
export function traceDetails(item: AggregatedTraceItem) {
  const ev = item.event
  const op = ev.op ?? ''
  const input = item.startEvent?.text
  const output = item.isOp ? item.endEvent?.text : ev.text
  const req = traceObject(input)
  const res = traceObject(output)
  const facts: [string, string][] = []
  const blocks: TraceBlock[] = []
  const fact = (key: string, value: unknown) => {
    const text = display(value)
    if (!text) return
    const label = 'playground.field.' + key
    facts.push([hasMessage(label) ? t(label) : key.replaceAll('_', ' '), text])
  }
  const pick = (obj: Fields | undefined, keys: string[]) => {
    for (const k of keys) fact(k, obj?.[k])
  }
  const block = (title: string, value: unknown, error = false) => {
    const text = display(value)
    if (text) blocks.push({ title, text, error })
  }
  const result = (value: unknown) => block(t('playground.opOutput'), value)
  const shell = op.startsWith('shell.')
  const hint = shell && !ev.timed_out ? shellExitHint(ev.exit_code) : ''
  const protectedOp = ev.capture === 'protected'
  const missing = item.isOp && !input && !output && !item.running
  const off = missing && (!ev.capture || ev.capture === 'off')
  const error = ev.err || (item.isOp && !protectedOp && typeof res?.error === 'string' && res.error)
  if (error) block(t('playground.opError'), error, true)

  if (protectedOp) {
    fact('target', ev.target)
  } else if (!item.isOp) {
    block(t('playground.message'), output)
    if (ev.safety) result(ev.safety)
  } else if (shell) {
    fact('environment', req?.environment ?? res?.environment ?? ev.target)
    fact('project', req?.project ?? res?.project)
    pick(req, ['workdir', 'packages', 'action', 'timeout'])
    fact('job_id', req?.job_id ?? res?.id)
    block(t('playground.opCommand'), req?.cmd ?? res?.command ?? (!req ? input : undefined))
    const streams = typeof res?.stdout === 'string' || typeof res?.stderr === 'string'
    if (streams) {
      block('stderr', res.stderr, true)
      block('stdout', res.stdout)
      if (!res?.stdout && !res?.stderr && ev.job_state !== 'running') {
        fact('output', t('playground.noShellOutput'))
      }
      pick(res, ['changed', 'deleted', 'conflicts', 'skipped'])
    } else if (output && !res?.id) result(res?.packages ?? res ?? output)
  } else if (op.startsWith('llm.')) {
    fact('model', ev.model)
    fact('messages', ev.messages)
    if (ev.tokens_in != null || ev.tokens_out != null) {
      fact('tokens', t('playground.tokenBreakdown', { input: ev.tokens_in ?? 0, output: ev.tokens_out ?? 0 }))
    }
    fact('reasoning', ev.tokens_reasoning)
    pick(res, ['finish_reason'])
    const calls = Array.isArray(res?.tool_calls) ? res.tool_calls.map(c => c?.name).filter(Boolean) : []
    fact('requested_tools', res?.requested_tools ?? (calls.length ? calls : ev.tool_calls))
    pick(req, ['max_tokens', 'temperature', 'tool_choice', 'thinking', 'tools'])
    if (!req && input) block(t('playground.opInput'), modelInput(input))
    block(t('playground.response'), res?.text ?? (!res ? output : undefined))
  } else if (op === 'http.request' || op === 'browser.goto') {
    const url = req?.url ?? ev.target
    if (url) block(t('playground.request'), [req?.method, url].filter(Boolean).join(' '))
    pick(req, ['timeout'])
    block(t('playground.response'), res?.body ?? (!res ? output : undefined))
  } else if (op === 'tools.run') {
    fact('tool', ev.tool)
    block(t('playground.arguments'), req ?? input)
    result(res?.result ?? res?.data ?? res?.text ?? res ?? output)
  } else {
    if (op.startsWith('files.')) {
      fact('project', req?.project ?? ev.target)
      pick(req, ['path', 'pattern', 'ref', 'start_line', 'end_line', 'limit'])
      pick(res, ['total_lines', 'files_scanned', 'files_matched'])
    } else if (/^(memory\.|store\.|session\.state\.)/.test(op)) {
      fact('table', req?.table ?? ev.target)
      pick(req, ['key', 'query', 'prefix', 'kind', 'k'])
    } else if (op.startsWith('search.')) {
      pick(req, ['query', 'engine', 'count'])
    } else if (op.startsWith('scheduler.')) {
      pick(req, ['timer_id', 'cron', 'delay', 'interval'])
    } else if (op.startsWith('browser.')) {
      pick(req, ['selector', 'timeout_ms'])
    } else {
      fact('target', ev.target)
      if (req) block(t('playground.opInput'), req)
    }
    if (!req) block(t('playground.opInput'), input)
    const value = res?.content ?? res?.matches ?? res?.entries ?? res?.records ?? res?.value ?? res?.results
    if (value != null) result(value)
    else if (res) {
      const { ok, duration_ms, truncated, error, ...body } = res
      if (Object.keys(body).length) result(body)
    } else result(output)
  }

  const shellCommand = op === 'shell.run' || op === 'shell.exec' || op === 'shell.start'
  const notice = protectedOp ? t('playground.protectedPayload')
    : off ? t(shellCommand ? 'playground.shellNotCaptured' : 'playground.notCaptured')
    : missing && !facts.length && !blocks.length ? t('playground.summaryOnly') : ''
  return { facts, blocks, hint, notice, off, truncated: ev.truncated || item.startEvent?.truncated || res?.truncated === true }
}
