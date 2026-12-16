// Both wide and compact readers use the same section indices and filter.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, List } from 'lucide-react'
import type { DocHeading } from '@/docs/library'
import { SearchBox, cx } from '@/components/ui'
import { t } from '@/i18n'

interface OutlineProps {
  outline: DocHeading[]
  active: number
  onPick: (index: number) => void
}

function SectionList({ outline, active, onPick }: OutlineProps) {
  const list = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<number[]>([])
  const long = outline.length > 20
  const query = filter.trim().toLowerCase()
  const entries = useMemo(() => {
    let parent = -1
    return outline.map((h, i) => {
      if (h.level === 2) parent = i
      return { ...h, i, parent, branch: h.level === 2 && outline[i + 1]?.level > 2 }
    })
  }, [outline])
  const current = entries[active]?.parent
  useEffect(() => {
    setFilter('')
    setExpanded([])
  }, [outline])
  useEffect(() => {
    if (long && current !== undefined && current >= 0) {
      setExpanded(open => open.includes(current) ? open : [...open, current])
    }
  }, [long, current, outline])
  useEffect(() => {
    if (!query) list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query, current])

  const visible = entries.filter(({ text, level, parent }) => {
    if (!long) return true
    if (!query) return level === 2 || parent < 0 || expanded.includes(parent)
    const title = text.toLowerCase()
    return title.includes(query) || title.replaceAll('.', '_').includes(query)
  })

  return (
    <>
      {long && (
        <div className="shrink-0 px-3 py-2">
          <SearchBox size="sm" value={filter} onChange={setFilter} placeholder={t('docs.filterOutline')}
            aria-label={t('docs.filterOutline')}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && visible.length) onPick(visible[0].i)
            }} />
        </div>
      )}
      <div ref={list} className="min-h-0 overflow-y-auto px-3 pb-3">
        {visible.length === 0 && <div className="py-2 text-sm text-muted">{t('docs.noOutlineMatches')}</div>}
        {visible.map(({ i, text, level, branch }) => (
          <div key={i} className={cx('flex items-start border-l-2', i === active ? 'border-accent' : 'border-line')}>
            <button
              type="button"
              aria-current={i === active ? 'true' : undefined}
              onClick={() => onPick(i)}
              title={text}
              className={cx(
                'min-w-0 flex-1 py-1 text-left text-sm leading-snug [overflow-wrap:anywhere] hover:text-text',
                level === 2 || query ? 'pl-2.5' : level === 3 ? 'pl-5' : 'pl-7',
                i === active ? 'font-semibold text-text' : 'text-muted',
              )}
            >
              {text}
            </button>
            {long && branch && !query && (
              <button type="button" aria-label={text} aria-expanded={expanded.includes(i)}
                className="rounded-ctl p-1 text-muted hover:bg-hover"
                onClick={() => setExpanded(open => open.includes(i) ? open.filter(n => n !== i) : [...open, i])}>
                <ChevronDown className={cx('size-3.5', !expanded.includes(i) && '-rotate-90')} />
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

export function Outline(props: OutlineProps) {
  if (!props.outline.length) return null
  return (
    <aside className="docs-outline hidden w-[14rem] shrink-0 flex-col pr-2 pt-6" aria-label={t('docs.onThisPage')}>
      <div className="shrink-0 px-3 pb-2 text-sm font-semibold">{t('docs.onThisPage')}</div>
      <SectionList {...props} />
    </aside>
  )
}

export function InlineOutline(props: OutlineProps) {
  const [open, setOpen] = useState(false)
  if (!props.outline.length) return null
  return (
    <div className="docs-inline-outline">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 border-b border-line pb-2 text-sm font-medium text-muted hover:text-text"
      >
        <List className="size-4" />
        {t('docs.onThisPage')}
        <ChevronDown className={cx('ml-auto size-3.5', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="flex max-h-[35vh] flex-col border-b border-line pt-1">
          <SectionList {...props} onPick={i => {
            setOpen(false)
            requestAnimationFrame(() => props.onPick(i))
          }} />
        </div>
      )}
    </div>
  )
}
