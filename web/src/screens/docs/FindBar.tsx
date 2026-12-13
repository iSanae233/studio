// Floating in-page find bar for rendered documentation guides.
import type { RefObject } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { IconButton, cx } from '@/components/ui'
import { t } from '@/i18n'

export function FindBar({
  open,
  query,
  caseSensitive,
  count,
  active,
  inputRef,
  onQuery,
  onToggleCase,
  onPrev,
  onNext,
  onClose,
}: {
  open: boolean
  query: string
  caseSensitive: boolean
  count: number
  active: number
  inputRef: RefObject<HTMLInputElement | null>
  onQuery: (q: string) => void
  onToggleCase: () => void
  onPrev: () => void
  onNext: () => void
  onClose: () => void
}) {
  if (!open) return null
  const label = query === '' ? '' : `${count === 0 ? 0 : active + 1} / ${count}`
  return (
    <div
      role="search"
      aria-label={t('docs.findInPage')}
      className="absolute right-6 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-card border border-line bg-surface px-2 py-1.5 shadow-lg"
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (e.shiftKey) onPrev()
            else onNext()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
        placeholder={t('docs.findInPage')}
        spellCheck={false}
        className="h-7 w-48 min-w-0 max-w-full flex-1 rounded border border-line bg-bg px-2 text-sm text-text outline-none placeholder:text-faint focus:border-accent"
      />
      {label !== '' && (
        <span
          aria-live="polite"
          className={cx('min-w-[44px] px-1 text-center font-mono text-xs tabular-nums', count === 0 ? 'text-danger' : 'text-muted')}
        >
          {label}
        </span>
      )}
      <button
        type="button"
        aria-pressed={caseSensitive}
        title={t('docs.findCaseSensitive')}
        onClick={onToggleCase}
        className={cx(
          'flex h-7 items-center justify-center rounded px-1.5 font-mono text-xs font-semibold transition-colors',
          caseSensitive ? 'bg-accent-dim text-accent' : 'text-muted hover:bg-hover hover:text-text',
        )}
      >
        Aa
      </button>
      <IconButton icon={ChevronUp} label={t('docs.findPrev')} disabled={count === 0} onClick={onPrev} />
      <IconButton icon={ChevronDown} label={t('docs.findNext')} disabled={count === 0} onClick={onNext} />
      <IconButton icon={X} label={t('docs.closeEsc')} onClick={onClose} />
    </div>
  )
}
