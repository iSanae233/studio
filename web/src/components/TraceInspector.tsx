import { Copy } from 'lucide-react'
import { Button, Chip, IconButton, Modal, cx } from '@/components/ui'
import { t } from '@/i18n'
import { copyText } from '@/lib/format'
import { formatTraceDuration, traceFailed, traceObject, traceRaw, type AggregatedTraceItem } from '@/lib/trace'
import { toast } from '@/state/ui'

async function copy(text: string) {
  if (await copyText(text)) toast(t('playground.eventCopied'), 'success')
  else toast(t('common.copyFailed'), 'danger')
}

function Block({ title, text, error }: { title: string; text?: string; error?: boolean }) {
  if (!text) return null
  return (
    <section>
      <div className="mb-1 flex items-center justify-between gap-2 text-sm font-semibold">
        {title}
        <IconButton icon={Copy} label={t('playground.copyBlock', { name: title })} onClick={() => void copy(text)} />
      </div>
      <pre className={cx('max-h-64 overflow-auto whitespace-pre-wrap rounded-ctl border border-line bg-bg p-3 font-mono text-xs leading-relaxed [overflow-wrap:anywhere]', error && 'text-danger')}>{text}</pre>
    </section>
  )
}

function pretty(text?: string) {
  if (!text || !/^\s*[\[{]/.test(text)) return text
  try { return JSON.stringify(JSON.parse(text), null, 2) }
  catch { return text }
}

export function TraceInspector({ item, onClose }: { item?: AggregatedTraceItem; onClose: () => void }) {
  if (!item) return null
  const ev = item.event
  const raw = traceRaw(item)
  const input = item.startEvent?.text
  const shell = ev.op?.startsWith('shell.')
  const request = shell ? traceObject(input) : undefined
  const result = shell ? traceObject(item.endEvent?.text) : undefined
  const { cmd, ...options } = request ?? {}
  const { stdout, stderr, ...metadata } = result ?? {}
  const hasStreams = typeof stdout === 'string' || typeof stderr === 'string'
  const duration = formatTraceDuration(item.durationMs ?? ev.duration_ms)
  const capture = item.startEvent?.capture ?? ev.capture
  const noPayload = !input && !item.endEvent?.text
  return (
    <Modal open onClose={onClose} title={ev.op || ev.kind} width={716}
      subtitle={t('playground.eventTitle', { seq: ev.seq }) + ' · ' + ev.agent}
      footer={<>
        <Button icon={Copy} onClick={() => void copy(raw)}>{t('playground.copyJson')}</Button>
        <Button variant="primary" onClick={onClose}>{t('common.done')}</Button>
      </>}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {item.isOp && <Chip tone={item.running ? 'accent' : traceFailed(ev) ? 'danger' : item.endEvent ? 'success' : 'neutral'}>
            {item.running ? t('playground.statusRunning') : !item.endEvent ? t('playground.incomplete')
              : traceFailed(ev) ? t('playground.opFailed') : t('playground.opComplete')}
          </Chip>}
          {duration && <Chip>{duration}</Chip>}
          {ev.exit_code !== undefined && <Chip tone={ev.exit_code !== 0 ? 'danger' : 'neutral'}>{t('playground.exitCode', { code: ev.exit_code })}</Chip>}
          {ev.timed_out && <Chip tone="danger">{t('playground.opTimeout')}</Chip>}
          {(ev.truncated || item.startEvent?.truncated) && <Chip tone="warning">{t('playground.opTruncated')}</Chip>}
          {ev.http_status !== undefined && <Chip>HTTP {ev.http_status}</Chip>}
          {ev.job_state && <Chip>{ev.job_state}</Chip>}
          {[...new Set([ev.tool, ev.model, ev.target])].map(x => x && <Chip key={x}>{x}</Chip>)}
          {!!ev.messages && <Chip>{t('playground.messageCount', { n: ev.messages })}</Chip>}
          {!!ev.tool_calls && <Chip>{t('playground.toolCalls', { n: ev.tool_calls })}</Chip>}
          {!!(ev.tokens_in || ev.tokens_out) && <Chip>{t('playground.costTokens', { in: ev.tokens_in || 0, out: ev.tokens_out || 0 })}</Chip>}
        </div>
        {ev.err && <Block title={t('playground.opError')} text={ev.err} error />}
        {typeof cmd === 'string' ? <>
          <Block title={t('playground.opCommand')} text={cmd} />
          {Object.keys(options).length > 0 && <Block title={t('playground.opOptions')} text={JSON.stringify(options, null, 2)} />}
        </> : <Block title={t('playground.opInput')} text={pretty(input)} />}
        {hasStreams ? <>
          {stdout === '' && stderr === '' && <p className="text-sm text-muted">{t('playground.noShellOutput')}</p>}
          <Block title="stdout" text={typeof stdout === 'string' ? stdout : undefined} />
          <Block title="stderr" text={typeof stderr === 'string' ? stderr : undefined} error />
          <details><summary className="cursor-pointer text-sm text-muted">{t('playground.resultMeta')}</summary>
            <Block title={t('playground.opOutput')} text={JSON.stringify(metadata, null, 2)} />
          </details>
        </> : <Block title={t('playground.opOutput')} text={pretty(item.isOp ? item.endEvent?.text : ev.text)} />}
        {item.isOp && noPayload && !item.running && (
          <p className="rounded-ctl bg-surface2 p-3 text-sm text-muted">
            {capture === 'protected' ? t('playground.protectedPayload')
              : capture === 'details' || capture === 'payloads' ? t('playground.summaryOnly') : t('playground.captureHint')}
          </p>
        )}
        <details open={!item.isOp && !ev.text && !ev.err}>
          <summary className="cursor-pointer text-sm text-muted">{t('playground.rawJson')}</summary>
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs [overflow-wrap:anywhere]">{raw}</pre>
        </details>
      </div>
    </Modal>
  )
}
