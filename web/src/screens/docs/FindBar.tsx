// Floating in-page find bar for rendered documentation guides.
import type { RefObject } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { IconButton, SearchBox, cx } from '@/components/ui'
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
  const countLabel =
    query === ''
      ? ''
      : count === 0
        ? t('editor.find.noResults')
        : `${active + 1} / ${count}`
  return (
    <div
      role="search"
      aria-label={t('docs.findInPage')}
      className="absolute right-6 top-3 z-20 flex max-w-[calc(100%-1.5rem)] animate-pop-in items-center gap-1 rounded-card border border-line bg-float px-2 py-1.5 shadow-float"
    >
      <SearchBox
        size="sm"
        inputRef={inputRef}
        value={query}
        onChange={onQuery}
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
        aria-label={t('docs.findInPage')}
        className="w-52 min-w-0 max-w-full flex-1"
      />
      {countLabel !== '' && (
        <span
          aria-live="polite"
          className={cx(
            'whitespace-nowrap px-1.5 text-center font-mono text-xs tabular-nums',
            count === 0 ? 'text-danger' : 'text-muted',
          )}
        >
          {countLabel}
        </span>
      )}
      <button
        type="button"
        aria-pressed={caseSensitive}
        title={t('docs.findCaseSensitive')}
        onClick={onToggleCase}
        className={cx(
          'flex h-7 min-w-7 shrink-0 items-center justify-center rounded-ctl border px-1.5 font-mono text-xs font-semibold transition-colors duration-100',
          caseSensitive
            ? 'border-accent/50 bg-tone-accent text-accent'
            : 'border-transparent bg-transparent text-muted hover:bg-hover hover:text-text',
        )}
      >
        Aa
      </button>
      <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-line" />
      <IconButton icon={ChevronUp} label={t('docs.findPrev')} disabled={count === 0} onClick={onPrev} />
      <IconButton icon={ChevronDown} label={t('docs.findNext')} disabled={count === 0} onClick={onNext} />
      <IconButton icon={X} label={t('docs.closeEsc')} onClick={onClose} />
    </div>
  )
}
