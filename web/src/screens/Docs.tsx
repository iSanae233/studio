// Documentation: the bundled guides, readable offline and on every
// transport. Pages live at /docs/<slug>; hash routing has no fragment left
// to spend on a heading, so one is addressed as ?h=<heading-id>.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronDown, Library, Link2, Search } from 'lucide-react'
import { DOC_ASSETS, docHeadingIDs, docOutline, docPages, docTitle, readDoc, type DocPage } from '@/docs/library'
import { Button, IconButton, EmptyState } from '@/components/ui'
import { Markdown } from '@/components/ui/Markdown'
import { useScreenActions } from '@/lib/hooks'
import { copyText } from '@/lib/format'
import { toast } from '@/state/ui'
import { useSession } from '@/state/session'
import { newAgentPath } from './NewAgentDialog'
import { preferredTemplate } from './projects/templates'
import { MOD } from '@/nav'
import { t, useLang } from '@/i18n'
import { AssetViewer } from './docs/AssetViewer'
import { FindBar } from './docs/FindBar'
import { InlineOutline, Outline } from './docs/Outline'
import { Sidebar } from './docs/Sidebar'
import { clearFindMarks, highlightFindMatches, setActiveFindMatch } from './docs/find'
import { docPath, findHeading, offsetIn, outlineElements } from './docs/helpers'

/** How far below the top of the reading column a heading comes to rest. */
const TOP_GAP = 16
const movedSections: Record<string, string> = {
  'quick-start': 'quick-start',
  'connect-a-real-model': 'build-an-assistant',
  'what-it-is': 'concepts',
  'design-principles': 'architecture',
  stack: 'architecture',
}

// Older Studio builds linked directly into the two long loop manuals.
function movedLoopSection(slug: string | undefined, anchor: string) {
  if (!anchor || (slug !== 'loops' && slug !== 'loops-reference')) return
  const id = anchor.replace(/^\d+-/, '')
  if (id === 'composing-loops-with-sandclaveloopsv1') return ['loops', 'adapt-the-same-loop']
  if (id === 'conversational-agent-with-memory') return ['memory', 'remember-a-conversation']
  if (id === 'api-reference' || id === 'built-in-script-api-reference') return ['ops-reference']
  if (id === 'patterns' || id === 'practical-examples') return ['loop-recipes']
  if (id === 'resilience') return ['loop-recipes', 'handle-failures']
  if (id === 'testing-and-debugging') return ['testing']
  for (const page of ['session-lifecycle', 'loop-recipes']) {
    if (docOutline(readDoc(page, 'en') ?? '').some(h => h.id === id)) return [page, id]
  }
}

function PagerLink({ page, dir }: { page: DocPage; dir: 'prev' | 'next' }) {
  const next = dir === 'next'
  return (
    <Link
      to={docPath(page.slug)}
      className={
        'flex min-w-0 flex-col gap-0.5 rounded-card border border-line bg-surface px-3 py-2 transition-colors duration-100 hover:border-accent/50 hover:bg-hover ' +
        (next ? 'items-end text-right' : 'items-start')
      }
    >
      <span className="inline-flex items-center gap-1 text-xs text-faint">
        {!next && <ArrowLeft className="size-3" />}
        {next ? t('docs.next') : t('docs.previous')}
        {next && <ArrowRight className="size-3" />}
      </span>
      <span className="max-w-full text-base font-semibold text-text [overflow-wrap:anywhere]">{docTitle(page)}</span>
    </Link>
  )
}

function Viewer({ pages }: { pages: DocPage[] }) {
  const starter = useSession((s) => s.client && preferredTemplate(s.catalog))
  const params = useParams()
  const [search, setSearch] = useSearchParams()
  const navigate = useNavigate()
  // A navigation must reveal the article before measuring the target heading.
  const locationKey = useLocation().key
  const [libraryKey, setLibraryKey] = useState<string>()
  const libraryOpen = libraryKey === locationKey
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const scroller = useRef<HTMLDivElement>(null)
  const articleBodyRef = useRef<HTMLDivElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const assetFindRef = useRef<(() => void) | null>(null)
  const findMatchesRef = useRef<HTMLElement[][]>([])
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findCase, setFindCase] = useState(false)
  const [findCount, setFindCount] = useState(0)
  const [findActive, setFindActive] = useState(0)
  // Set when the outline has already scrolled to the heading it is about to
  // put in the URL, so the URL change does not jump there a second time.
  const skipScroll = useRef(false)

  const rawIndex = params.slug ? pages.findIndex((p) => p.slug === params.slug) : 0
  const notFound = rawIndex < 0
  const index = notFound ? 0 : rawIndex
  const page = pages[index]
  const anchor = search.get('h') ?? ''
  const assetPath = search.get('asset') ?? ''
  const rawLine = Number(search.get('line'))
  const assetLine = Number.isInteger(rawLine) && rawLine > 0 ? rawLine : undefined
  const overlayOpen = assetPath !== ''
  // The guide in the current language (English where it has no translation);
  // a translation's headings take the English ids, so anchors still resolve.
  const lang = useLang()
  const source = useMemo(() => readDoc(page.slug, lang), [page.slug, lang])
  const headingIds = useMemo(() => docHeadingIDs(page.slug, lang), [page.slug, lang])
  const englishOnly = lang !== 'en' && headingIds === undefined
  const outline = useMemo(() => (source ? docOutline(source, headingIds) : []), [source, headingIds])

  // A new page starts at the top, or at the heading the link named.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (skipScroll.current) {
      skipScroll.current = false
      return
    }
    const target = findHeading(el, anchor)
    el.scrollTop = target ? Math.max(0, offsetIn(target, el) - TOP_GAP) : 0
    // Hand the keyboard to the page (Space, PageDown) unless a field has it.
    const focused = document.activeElement
    if (!(focused instanceof HTMLInputElement)) el.focus({ preventScroll: true })
  }, [page.slug, anchor, lang, notFound])

  // Mark the section being read: the last heading at or above the top edge.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const heads = outlineElements(el, outline)
    let frame = 0
    const update = () => {
      frame = 0
      const line = el.scrollTop + TOP_GAP + 8
      let current = -1
      for (let i = 0; i < heads.length; i++) {
        const h = heads[i]
        if (!h) continue
        if (offsetIn(h, el) > line) break
        current = i
      }
      // The last sections of a page can never reach the top edge.
      const selected = outline.findIndex(h => h.id === anchor)
      if (selected >= 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && selected > current) {
        current = selected
      } else if (el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
        for (let i = heads.length - 1; i > current; i--) {
          if (heads[i]) {
            current = i
            break
          }
        }
      }
      setActive(current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [outline, page.slug, notFound, anchor])

  const pickHeading = (i: number) => {
    const el = scroller.current
    const target = el ? outlineElements(el, outline)[i] : null
    if (!el || !target) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: Math.max(0, offsetIn(target, el) - TOP_GAP), behavior: calm ? 'auto' : 'smooth' })
    const id = outline[i].id
    if (id !== anchor) {
      skipScroll.current = true
      const next = new URLSearchParams(search)
      next.set('h', id)
      setSearch(next, { replace: true })
    }
  }

  const copySection = async () => {
    // Share only the docs route. The outer URL can contain connection data.
    const route = '#' + docPath(page.slug, outline[active]?.id)
    const url = location.protocol.startsWith('http') ? location.origin + location.pathname + route : route
    if (await copyText(url)) toast(t('docs.linkCopied'), 'success')
    else toast(t('common.copyFailed'), 'danger')
  }

  const openAsset = (path: string, line?: number) => {
    const next = new URLSearchParams(search)
    next.set('asset', path)
    if (line && line > 0) next.set('line', String(line))
    else next.delete('line')
    setSearch(next)
  }
  const closeAsset = () => {
    const next = new URLSearchParams(search)
    next.delete('asset')
    next.delete('line')
    setSearch(next, { replace: true })
  }

  const openFind = () => {
    const sel = window.getSelection()?.toString() ?? ''
    if (sel && !sel.includes('\n') && sel.length <= 120 && articleBodyRef.current) {
      const anchorNode = window.getSelection()?.anchorNode
      if (anchorNode && articleBodyRef.current.contains(anchorNode)) {
        setFindQuery(sel)
      }
    }
    setFindOpen(true)
    requestAnimationFrame(() => {
      findInputRef.current?.focus()
      findInputRef.current?.select()
    })
  }

  const closeFind = () => {
    setFindOpen(false)
    if (articleBodyRef.current) clearFindMarks(articleBodyRef.current)
    findMatchesRef.current = []
    setFindCount(0)
    setFindActive(0)
    scroller.current?.focus({ preventScroll: true })
  }

  const stepFind = (delta: 1 | -1) => {
    const matches = findMatchesRef.current
    if (matches.length === 0) return
    const next = (findActive + delta + matches.length) % matches.length
    setFindActive(next)
    setActiveFindMatch(matches, next)
  }

  useEffect(() => {
    const body = articleBodyRef.current
    if (!findOpen || overlayOpen || notFound || !body) {
      if (body) clearFindMarks(body)
      findMatchesRef.current = []
      setFindCount(0)
      setFindActive(0)
      return
    }
    const matches = highlightFindMatches(body, findQuery, findCase)
    findMatchesRef.current = matches
    setFindCount(matches.length)
    setFindActive(0)
    if (matches.length > 0) setActiveFindMatch(matches, 0)
    return () => {
      clearFindMarks(body)
    }
  }, [findOpen, findQuery, findCase, page.slug, lang, notFound, overlayOpen, source])

  useEffect(() => {
    if (!findOpen || overlayOpen) return
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'F3' || (mod && !e.altKey && e.key.toLowerCase() === 'g')) {
        e.preventDefault()
        stepFind(e.shiftKey ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useScreenActions({
    find: () => {
      if (assetPath !== '') assetFindRef.current?.()
      else if (!notFound) openFind()
    },
    back: () => {
      if (assetPath !== '') closeAsset()
      else if (findOpen) closeFind()
      else if (libraryOpen) setLibraryKey(undefined)
      // Esc returns to the previous view; a page opened by its link has none.
      else if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1)
    },
  })

  const prev = !notFound && index > 0 ? pages[index - 1] : undefined
  const next = !notFound && index < pages.length - 1 ? pages[index + 1] : undefined

  return (
    <div className="docs-reader flex h-full min-h-0">
      <Button size="sm" icon={Library} className="library-toggle m-1 hidden self-start" aria-expanded={libraryOpen} onClick={() => setLibraryKey(libraryOpen ? undefined : locationKey)}>
        {t('docs.title')} <ChevronDown className={libraryOpen ? 'size-3 rotate-180' : 'size-3'} />
      </Button>
      <div className="flex min-h-0 flex-1" data-library={libraryOpen}>
        <Sidebar current={page} asset={assetPath} query={query} onQuery={setQuery} onAsset={openAsset} />
        <div className="relative flex min-w-0 flex-1">
          {/* The page stays mounted under a contract file so closing it returns to the same place. */}
          <div className="flex min-w-0 flex-1" inert={overlayOpen}>
            <div className="relative flex min-w-0 flex-1 flex-col">
              {!notFound && (
                <div className="mx-auto w-full max-w-[52rem] shrink-0 px-[min(6%,3rem)] pt-3">
                  <div className="flex items-center gap-1 pb-1">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted">
                      {outline[active] ? docTitle(page) + ' / ' + outline[active].text : t(page.sectionKey)}
                    </span>
                    <IconButton size="sm" icon={Link2} label={t('docs.copyLink')} onClick={copySection} />
                    <Button size="sm" variant="ghost" icon={Search} title={t('docs.findTitle', { mod: MOD })} onClick={openFind}>
                      {t('docs.find')}
                    </Button>
                  </div>
                  <InlineOutline key={page.slug} outline={outline} active={active} onPick={pickHeading} />
                </div>
              )}
              {!notFound && (
                <FindBar
                  open={findOpen}
                  query={findQuery}
                  caseSensitive={findCase}
                  count={findCount}
                  active={findActive}
                  inputRef={findInputRef}
                  onQuery={setFindQuery}
                  onToggleCase={() => setFindCase((c) => !c)}
                  onPrev={() => stepFind(-1)}
                  onNext={() => stepFind(1)}
                  onClose={closeFind}
                />
              )}
              <div ref={scroller} tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none">
                <article data-guide={page.slug} className="mx-auto w-full max-w-[52rem] px-[min(6%,3rem)] pb-16 pt-4">
                  {notFound ? (
                    <EmptyState
                      title={t('docs.pageNotFound', { slug: params.slug ?? '' })}
                      guidance={t('docs.pageNotFoundHint')}
                      actionLabel={t('docs.backToOverview')}
                      onAction={() => navigate(docPath(pages[0].slug))}
                      className="min-h-[320px]"
                    />
                  ) : (
                    <>
                      {starter && page.slug === 'built-in-loops' && (
                        <Button className="mb-3" variant="primary" icon={ArrowRight} onClick={() => navigate(newAgentPath(starter.name))}>
                          {t('overview.startDraft')}
                        </Button>
                      )}
                      {englishOnly && <p className="mb-3 text-xs text-muted">{t('docs.englishOnly')}</p>}
                      {source === undefined ? (
                        <p className="text-sm text-muted">{t('docs.unreadable')}</p>
                      ) : (
                        <div ref={articleBodyRef}>
                          <Markdown
                            source={source}
                            headingIds={headingIds}
                            onNavigate={(slug, a) => navigate(docPath(slug, a))}
                            onSection={id => pickHeading(outline.findIndex(h => h.id === id))}
                            onAsset={openAsset}
                          />
                        </div>
                      )}
                      {(prev || next) && (
                        <nav className="mt-10 grid grid-cols-2 gap-3 border-t border-line pt-4" aria-label={t('docs.pager')}>
                          {prev ? <PagerLink page={prev} dir="prev" /> : <span />}
                          {next ? <PagerLink page={next} dir="next" /> : <span />}
                        </nav>
                      )}
                    </>
                  )}
                </article>
              </div>
            </div>
            {!notFound && <Outline outline={outline} active={active} onPick={pickHeading} />}
          </div>
          {assetPath !== '' && (
            <div className="absolute inset-0 z-10 flex animate-fade-in flex-col bg-bg">
              <AssetViewer asset={DOC_ASSETS.find((a) => a.path === assetPath)} path={assetPath} line={assetLine} findRef={assetFindRef} onClose={closeAsset} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Docs() {
  const { slug } = useParams()
  const [search] = useSearchParams()
  // Preserve old bookmarks when a section becomes a separate guide.
  const anchor = search.get('h') ?? ''
  const moved = slug === 'getting-started' && Object.hasOwn(movedSections, anchor)
    ? [movedSections[anchor]]
    : movedLoopSection(slug, anchor)
  if (moved) {
    const next = new URLSearchParams(search)
    if (moved[1]) next.set('h', moved[1])
    else next.delete('h')
    return <Navigate replace to={{ pathname: docPath(moved[0]), search: next.toString() }} />
  }
  const pages = docPages()
  if (pages.length === 0) {
    return <EmptyState title={t('docs.notBundled')} guidance={t('docs.noPages')} className="h-full" />
  }
  return <Viewer pages={pages} />
}
