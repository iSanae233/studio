import { cx } from '@/components/ui'
import { t } from '@/i18n'

export function DialogPreview({ title, children, muted, status }: {
  title?: string
  children: string
  muted?: boolean
  status?: boolean
}) {
  return (
    <div className="min-w-0 space-y-2">
      {title && <h4 className="break-words text-sm font-medium">{title}</h4>}
      <pre role={status ? 'status' : undefined} className={cx(
        'overflow-x-auto rounded-card border border-line bg-bg p-4 font-mono text-sm leading-relaxed',
        muted && 'text-muted',
      )}>{children}</pre>
    </div>
  )
}

export function DialogComparison({ before, after, left, right }: {
  before: string
  after: string
  left?: string
  right?: string
}) {
  return (
    <div className="@container">
      <div className="grid gap-4 @min-[46rem]:grid-cols-2">
        <DialogPreview title={left ?? t('projects.compose.before')} muted>{before}</DialogPreview>
        <DialogPreview title={right ?? t('projects.compose.after')}>{after}</DialogPreview>
      </div>
    </div>
  )
}

export const catalogRow = 'flex min-h-9 w-full min-w-0 items-center gap-2 rounded-ctl px-3 py-2 text-left text-muted hover:bg-hover hover:text-text aria-pressed:bg-tone-accent aria-pressed:font-medium aria-pressed:text-text'
