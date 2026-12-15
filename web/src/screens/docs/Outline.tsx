// "On this page": the h2/h3/h4 outline, with the section being read marked.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { DocHeading } from '@/docs/library'
import { SearchBox, cx } from '@/components/ui'
import { t } from '@/i18n'

function matchesHeading(text: string, query: string) {
  const title = text.toLowerCase()
  return title.includes(query) || title.replaceAll('.', '_').includes(query)
}

export function Outline({ outline, active, onPick }: { outline: DocHeading[]; active: number; onPick: (index: number) => void }) {
  const list = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('')
  const showFilter = outline.length > 20

  useEffect(() => {
    setFilter('')
  }, [outline])

  // Long references outgrow the column; keep the marked entry in sight.
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const visible = useMemo(() => {
    const indexed = outline.map((h, i) => ({ h, i }))
    const q = filter.trim().toLowerCase()
    if (!showFilter || q === '') return indexed
    return indexed.filter(({ h }) => matchesHeading(h.text, q))
  }, [outline, filter, showFilter])

  if (outline.length === 0) return null
  return (
    <aside className="hidden w-[232px] shrink-0 flex-col border-l border-line docs-outline" aria-label={t('docs.onThisPage')}>
      <div className="shrink-0 px-4 pb-1.5 pt-4 text-xs font-bold text-faint">{t('docs.onThisPage')}</div>
      {showFilter && (
        <div className="shrink-0 px-3 pb-2">
          <SearchBox value={filter} onChange={setFilter} placeholder={t('docs.filterOutline')} />
        </div>
      )}
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto pb-4 pl-4 pr-2">
        {visible.length === 0 ? (
          <div className="py-2 text-xs text-muted">{t('docs.noOutlineMatches')}</div>
        ) : (
          visible.map(({ h, i }) => (
            <button
              key={i}
              type="button"
              aria-current={i === active ? 'true' : undefined}
              onClick={() => onPick(i)}
              title={h.text}
              className={cx(
                'block w-full truncate border-l py-[3px] text-left text-xs leading-snug transition-colors duration-100',
                h.level === 2 ? 'pl-2.5' : h.level === 3 ? 'pl-5' : 'pl-7',
                i === active ? 'border-accent font-medium text-accent' : 'border-line text-muted hover:border-faint hover:text-text',
              )}
            >
              {h.text}
            </button>
          ))
        )}
      </div>
    </aside>
  )
}

export function InlineOutline({ outline, active, onPick }: { outline: DocHeading[]; active: number; onPick: (index: number) => void }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const showFilter = outline.length > 20

  useEffect(() => {
    setFilter('')
  }, [outline])

  const visible = useMemo(() => {
    const indexed = outline.map((h, i) => ({ h, i }))
    const q = filter.trim().toLowerCase()
    if (!showFilter || q === '') return indexed
    return indexed.filter(({ h }) => matchesHeading(h.text, q))
  }, [outline, filter, showFilter])

  if (outline.length === 0) return null
  return (
    <div className="mb-4 rounded-card border border-line bg-surface docs-inline-outline">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-semibold text-muted hover:text-text"
      >
        {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <span>{t('docs.onThisPage')}</span>
      </button>
      {open && (
        <div className="max-h-60 overflow-y-auto border-t border-line px-2 py-1.5">
          {showFilter && (
            <div className="px-1 pb-1.5">
              <SearchBox value={filter} onChange={setFilter} placeholder={t('docs.filterOutline')} />
            </div>
          )}
          {visible.length === 0 ? (
            <div className="px-2 py-1.5 text-xs text-muted">{t('docs.noOutlineMatches')}</div>
          ) : (
            visible.map(({ h, i }) => (
              <button
                key={i}
                type="button"
                aria-current={i === active ? 'true' : undefined}
                onClick={() => {
                  onPick(i)
                  setOpen(false)
                }}
                title={h.text}
                className={cx(
                  'block w-full truncate rounded py-1 text-left text-xs transition-colors duration-100 hover:bg-hover',
                  h.level === 2 ? 'pl-2' : h.level === 3 ? 'pl-5' : 'pl-8',
                  i === active ? 'font-medium text-accent' : 'text-muted hover:text-text',
                )}
              >
                {h.text}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
