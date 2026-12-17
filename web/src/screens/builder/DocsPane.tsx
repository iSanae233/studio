// The builder's inline documentation pane. The guide and section selectors stay
// pinned at the top of the card while the reference body scrolls below.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, FileCode } from 'lucide-react'
import { Button, Select } from '@/components/ui'
import { Markdown } from '@/components/ui/Markdown'
import { t, useLang } from '@/i18n'
import { docHeadingIDs, docOutline, docPage, docPages, docTitle, readDoc } from '@/docs/library'
import { docPath, findHeading, offsetIn, outlineElements } from '@/screens/docs/helpers'

export function DocsPane({ onOpenDocs }: { onOpenDocs: (path: string) => void }) {
  const [nav, setNav] = useState({ slug: 'built-in-loops', anchor: '', seq: 0 })
  const [section, setSection] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const lang = useLang()

  const pages = useMemo(() => {
    const all = docPages()
    const preferred = ['built-in-loops', 'standard-loops', 'composable-helpers', 'loops-reference', 'ops-reference', 'types-reference', 'loops']
    const priority = new Map(preferred.map((slug, index) => [slug, index]))
    return [...all].sort((a, b) => (priority.get(a.slug) ?? priority.size + a.order) - (priority.get(b.slug) ?? priority.size + b.order))
  }, [])

  const slug = nav.slug
  const headingIds = useMemo(() => docHeadingIDs(slug, lang), [slug, lang])
  const source = useMemo(() => readDoc(slug, lang), [slug, lang])
  const outline = useMemo(() => (source ? docOutline(source, headingIds) : []), [source, headingIds])

  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    if (nav.anchor !== '') {
      const target = findHeading(el, nav.anchor)
      el.scrollTop = target ? Math.max(0, offsetIn(target, el) - 12) : 0
    } else {
      el.scrollTop = 0
    }
  }, [nav.slug, nav.anchor, nav.seq, source])

  const selectedAnchor = section === '' ? nav.anchor : outline[Number(section)]?.id
  const fullPath = docPath(slug, selectedAnchor)
  const assetPath = (path: string) => fullPath + (selectedAnchor ? '&' : '?') + 'asset=' + encodeURIComponent(path)

  let body
  if (pages.length === 0) {
    body = <p className="text-sm text-muted">{t('builder.docsNotBundled')}</p>
  } else if (!docPage(slug)) {
    body = <p className="text-sm text-muted">{t('builder.guideNotBundled')}</p>
  } else {
    body =
      source === undefined ? (
        <p className="text-sm text-muted">{t('builder.guideUnreadable')}</p>
      ) : (
        <Markdown
          compact
          source={source}
          headingIds={headingIds}
          onNavigate={(next, anchor) => {
            if (docPage(next)) {
              setSection('')
              setNav((prev) => ({ slug: next, anchor: anchor ?? '', seq: prev.seq + 1 }))
            } else {
              onOpenDocs(docPath(next, anchor))
            }
          }}
          onAsset={(path) => onOpenDocs(assetPath(path))}
        />
      )
  }

  return (
    <aside className="flex min-h-0 flex-1 flex-col rounded-card border border-line bg-surface">
      <div className="flex shrink-0 flex-col gap-2 border-b border-line p-3">
        <div className="flex items-center gap-1.5">
          <h2 className="min-w-0 flex-1 truncate text-md font-semibold leading-tight">{t('builder.scriptReference')}</h2>
          <Button
            size="sm"
            variant="ghost"
            icon={FileCode}
            title={t('builder.typesApiTitle')}
            onClick={() => onOpenDocs(assetPath('ts/af.d.ts'))}
          >
            {t('builder.typesApi')}
          </Button>
          <Button size="sm" variant="ghost" icon={BookOpen} title={t('builder.fullDocsTitle')} onClick={() => onOpenDocs(fullPath)}>
            {t('builder.fullDocs')}
          </Button>
        </div>
        <Select
          value={slug}
          onChange={(nextSlug) => {
            setSection('')
            setNav((prev) => ({ slug: nextSlug, anchor: '', seq: prev.seq + 1 }))
          }}
          aria-label={t('builder.guide')}
          options={pages.map((p) => ({ value: p.slug, label: docTitle(p) }))}
        />
        {outline.length > 0 && (
          <Select
            value={section}
            onChange={(val) => {
              setSection(val)
              const idx = Number(val)
              const el = scroll.current
              const target = el && Number.isInteger(idx) ? outlineElements(el, outline)[idx] : null
              if (el && target) {
                el.scrollTo({ top: Math.max(0, offsetIn(target, el) - 12), behavior: 'smooth' })
              }
            }}
            placeholder={t('builder.jumpToSection')}
            aria-label={t('builder.section')}
            options={outline.map((h, i) => ({
              value: String(i),
              label: (h.level === 2 ? '' : h.level === 3 ? '  ' : '    ') + h.text,
            }))}
          />
        )}
      </div>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {body}
      </div>
    </aside>
  )
}
