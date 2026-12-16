// The documentation sidebar: search over every bundled guide, the pages in
// reading order under their sections, and the contract files that ship with
// them.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Braces, ChevronDown, CodeXml, FileCode, PanelsTopLeft, Server, type LucideIcon } from 'lucide-react'
import { DOC_ASSETS, DOC_SECTIONS, docPages, docTitle, searchAssets, searchDocs, type DocPage } from '@/docs/library'
import { SearchBox, cx } from '@/components/ui'
import { t, useLang } from '@/i18n'
import { docPath, splitMatch } from './helpers'

const ICONS: Record<string, LucideIcon> = {
  'docs.sectionStartHere': BookOpen,
  'docs.sectionStudio': PanelsTopLeft,
  'docs.sectionBuild': CodeXml,
  'docs.sectionReference': Braces,
  'docs.sectionDeploy': Server,
}
const CAPTION = 'flex w-full items-center gap-2 px-2.5 py-1.5 text-sm font-semibold text-text'
const ITEM = 'flex min-h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-base transition-colors duration-100'
const IDLE = 'text-muted hover:bg-hover hover:text-text'
const ACTIVE = 'bg-accent-dim font-semibold text-text'

function Marked({ text, query }: { text: string; query: string }) {
  const [before, hit, after] = splitMatch(text, query)
  if (hit === '') return <>{text}</>
  return (
    <>
      {before}
      <mark className="rounded-sm bg-accent-dim text-text">{hit}</mark>
      {after}
    </>
  )
}

export function Sidebar({
  current,
  asset,
  query,
  onQuery,
  onAsset,
}: {
  current: DocPage
  /** The contract file being viewed, if any. */
  asset: string
  query: string
  onQuery: (q: string) => void
  onAsset: (path: string, line?: number) => void
}) {
  const pages = docPages()
  const searching = query.trim() !== ''
  // Search reads the guides in the current language.
  const lang = useLang()
  const results = useMemo(() => searchDocs(query, 30), [query, lang])
  const nav = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState<string[]>(['docs.contracts'])
  const section = asset ? 'docs.contracts' : current.sectionKey
  useEffect(() => {
    setCollapsed(keys => keys.filter(key => key !== section))
  }, [section])
  useEffect(() => {
    if (searching) nav.current?.scrollTo(0, 0)
    else nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [current, asset, searching, query])
  const assetResults = useMemo(() => (searching ? searchAssets(query, 15) : []), [query, searching])
  const totalResults = results.length + assetResults.length
  const group = (key: string, children: React.ReactNode) => {
    const Icon = ICONS[key] ?? FileCode
    const open = !collapsed.includes(key)
    return (
      <div key={key} className="mb-2">
        <button type="button" className={cx(CAPTION, 'rounded-ctl hover:bg-hover')}
          aria-expanded={open}
          onClick={() => setCollapsed(keys => open ? [...keys, key] : keys.filter(k => k !== key))}>
          <Icon className="size-[15px] text-muted" />
          {t(key)}
          <ChevronDown className={cx('ml-auto size-3.5 text-faint', !open && '-rotate-90')} />
        </button>
        {open && <div className="ml-[22px] border-l border-line">{children}</div>}
      </div>
    )
  }

  const noOverlay = asset === ''

  return (
    <aside className="flex w-[clamp(230px,15.5rem,300px)] shrink-0 flex-col border-r border-line bg-surface" aria-label={t('docs.title')}>
      <div className="shrink-0 border-b border-line px-3 pb-3 pt-3">
        <SearchBox value={query} onChange={onQuery} placeholder={t('docs.search')} aria-label={t('docs.search')}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || !searching) return
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onQuery('')
            } else if (e.key === 'Enter') {
              e.preventDefault()
              nav.current?.querySelector<HTMLElement>('a,button')?.click()
            }
          }} />
      </div>
      <nav ref={nav} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {searching ? (
          <>
            <div role="status" className={CAPTION}>{t('docs.results', { n: totalResults })}</div>
            {totalResults === 0 && <div className="px-2.5 py-6 text-center text-sm text-muted">{t('docs.noMatches')}</div>}
            {results.map((r) => (
              <Link
                key={r.page.slug}
                to={docPath(r.page.slug, r.anchor)}
                className={cx(ITEM, 'flex-col !items-start gap-0.5 py-1.5', r.page.slug === current.slug && noOverlay ? ACTIVE : IDLE)}
              >
                <span className="w-full truncate text-text">
                  <Marked text={docTitle(r.page)} query={query} />
                </span>
                {r.snippet !== '' && (
                  <span className="line-clamp-2 w-full break-words text-sm font-normal leading-snug text-muted">
                    <Marked text={r.snippet} query={query} />
                  </span>
                )}
              </Link>
            ))}
            {assetResults.length > 0 && (
              <>
                <div className={CAPTION}>{t('docs.contractResults')}</div>
                {assetResults.map((r) => (
                  <button
                    key={`${r.asset.path}:${r.line}`}
                    type="button"
                    onClick={() => onAsset(r.asset.path, r.line)}
                    className={cx(ITEM, 'flex-col !items-start gap-0.5 py-1.5', asset === r.asset.path ? ACTIVE : IDLE)}
                  >
                    <span className="w-full truncate font-mono text-xs text-text">
                      {r.asset.path}:{r.line}
                    </span>
                    <span className="line-clamp-2 w-full break-words font-mono text-xs font-normal leading-snug text-muted">
                      <Marked text={r.snippet} query={query} />
                    </span>
                  </button>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            {DOC_SECTIONS.map(key => group(key, pages.filter(p => p.sectionKey === key).map(p => {
              const active = p.slug === current.slug && noOverlay
              return (
                <Link key={p.slug} to={docPath(p.slug)} aria-current={active ? 'page' : undefined}
                  className={cx(ITEM, 'relative rounded-l-none py-1', active ? ACTIVE : IDLE)}>
                  {active && <span className="absolute -left-px inset-y-0 w-0.5 bg-accent" />}
                  {docTitle(p)}
                </Link>
              )
            })))}
            {group('docs.contracts', DOC_ASSETS.map(a => (
              <button key={a.path} type="button" onClick={() => onAsset(a.path)} title={a.path}
                aria-current={asset === a.path ? 'page' : undefined}
                className={cx(ITEM, 'rounded-l-none py-1', asset === a.path ? ACTIVE : IDLE)}>
                {t(a.titleKey)}
              </button>
            )))}
          </>
        )}
      </nav>
    </aside>
  )
}
