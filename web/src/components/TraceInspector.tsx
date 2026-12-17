import { useState, type ReactNode } from 'react'
import { Braces, Copy } from 'lucide-react'
import { Button, Chip, IconButton, Modal, cx } from '@/components/ui'
import { t } from '@/i18n'
import { copyText } from '@/lib/format'
import { formatTraceDuration, traceFailed, traceRaw, type AggregatedTraceItem } from '@/lib/trace'
import { traceDetails, traceExcerpt, type TraceBlock } from '@/lib/traceDetails'
import { toast } from '@/state/ui'

async function copy(text: string) {
  if (await copyText(text)) toast(t('playground.eventCopied'), 'success')
  else toast(t('common.copyFailed'), 'danger')
}

function Block({ title, text, error }: TraceBlock) {
  const [expanded, setExpanded] = useState(false)
  const excerpt = traceExcerpt(text)
  return (
    <section>
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <span className="mr-auto">{title}</span>
        {excerpt !== text && (
          <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {t(expanded ? 'playground.collapseOutput' : 'playground.expandOutput')}
          </Button>
        )}
        <IconButton icon={Copy} label={t('playground.copyBlock', { name: title })} onClick={() => void copy(text)} />
      </div>
      <pre className={cx('max-h-64 overflow-auto whitespace-pre-wrap rounded-ctl border border-line bg-bg p-3 font-mono text-sm leading-relaxed [overflow-wrap:anywhere]', error && 'text-danger')}>
        {expanded ? text : excerpt}
      </pre>
    </section>
  )
}

type Props = { onClose: () => void; captureAction?: ReactNode }

export function TraceInspector({ item, ...props }: Props & { item?: AggregatedTraceItem }) {
  return item ? <Operation key={item.key} item={item} {...props} /> : null
}

function Operation({ item, onClose, captureAction }: Props & { item: AggregatedTraceItem }) {
  const [raw, setRaw] = useState(false)
  const ev = item.event
  const details = traceDetails(item)
  const duration = formatTraceDuration(item.durationMs ?? ev.duration_ms)
  const failed = traceFailed(ev)
  return (
    <Modal open onClose={onClose} title={ev.op || ev.kind} width={660}
      subtitle={[ev.agent, duration].filter(Boolean).join(' · ')}
      footer={<>
        <Button size="sm" variant="ghost" className="mr-auto" icon={Braces} aria-pressed={raw} onClick={() => setRaw(!raw)}>
          {t(raw ? 'playground.backToDetails' : 'playground.rawJson')}
        </Button>
        {raw && <Button icon={Copy} onClick={() => void copy(traceRaw(item))}>{t('playground.copyJson')}</Button>}
        <Button variant="primary" onClick={onClose}>{t('common.done')}</Button>
      </>}
    >
      {raw ? <pre className="whitespace-pre-wrap font-mono text-xs [overflow-wrap:anywhere]">{traceRaw(item)}</pre> :
        <div className="flex min-w-0 flex-col gap-3">
          {item.isOp && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone={item.running ? 'accent' : !item.endEvent ? 'neutral' : failed ? 'danger' : 'success'}>
                {item.running ? t('playground.statusRunning') : !item.endEvent ? t('playground.incomplete')
                  : failed ? t('playground.opFailed') : t('playground.opComplete')}
              </Chip>
              {ev.exit_code !== undefined && <Chip tone={ev.exit_code !== 0 ? 'danger' : 'neutral'}>{t('playground.exitCode', { code: ev.exit_code })}</Chip>}
              {ev.http_status !== undefined && <Chip tone={ev.http_status >= 400 ? 'danger' : 'neutral'}>HTTP {ev.http_status}</Chip>}
              {ev.timed_out && <Chip tone="danger">{t('playground.opTimeout')}</Chip>}
              {ev.job_state && <Chip>{ev.job_state}</Chip>}
              {details.truncated && <Chip tone="warning">{t('playground.opTruncated')}</Chip>}
            </div>
          )}
          {details.hint && <p className="text-sm leading-relaxed">{details.hint}</p>}
          {details.facts.length > 0 && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-5 gap-y-1.5 text-sm">
              {details.facts.map(([label, value]) => (
                <div className="contents" key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="line-clamp-3 font-mono [overflow-wrap:anywhere]" title={value}>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {details.blocks.map(block => <Block key={block.title} {...block} />)}
          {details.notice && (
            <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-surface2 p-3 text-sm text-muted">
              <p className="min-w-44 flex-1">{details.notice}</p>
              {details.off && (captureAction || <p className="w-full">{t('playground.captureHint')}</p>)}
            </div>
          )}
        </div>}
    </Modal>
  )
}
