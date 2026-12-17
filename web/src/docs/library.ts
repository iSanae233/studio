// The bundled documentation set: the repository's docs/ directory, compiled
// in as it is, so there is no copy to keep in step. Pages are
// compiled into the app, so the viewer works offline and on every transport.
//
// Each guide may have a Simplified Chinese translation at docs/zh-Hans/<file>.
// A page is read in the current
// UI language and falls back to English where no translation exists. A
// translation keeps the English headings one for one (a test checks it), and
// each translated heading takes the id of the English heading in the same
// position, so links such as configuration.md#memory work in every language.
import { currentLang, t, type Lang } from '@/i18n'

const pages = import.meta.glob('../../../docs/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const translations = import.meta.glob('../../../docs/zh-Hans/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const assets = import.meta.glob('../../../docs/**/*.{yaml,yml,ts,js,json}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** The glob keys' prefix: this file's path to the shared docs directory. */
const ROOT = '../../../docs/'

/** Every Markdown file in docs/, by file name. A page needs a manifest entry
 *  to be reachable; the tests compare the two. */
export function bundledDocFiles(): string[] {
  return Object.keys(pages).map((k) => k.slice(ROOT.length)).sort()
}

/** Every translated guide, as "zh-Hans/<file>", for the tests. */
export function bundledTranslations(): string[] {
  return Object.keys(translations).map((k) => k.slice(ROOT.length)).sort()
}

/** A guide's English source by file name, for the tests. */
export function englishSource(file: string): string | undefined {
  return pages[ROOT + file]
}

/** A guide's translation by language and file name, if there is one. */
export function translatedSource(lang: Lang, file: string): string | undefined {
  if (lang === 'en') return undefined
  const text = translations[`${ROOT}${lang}/${file}`]
  return text ? text : undefined
}

export interface DocPage {
  slug: string
  file: string
  /** The English title; docTitle() gives it in the current language. */
  title: string
  /** The catalogue key of the title. */
  titleKey: string
  /** The catalogue key of the sidebar group the page sits under. */
  sectionKey: string
  order: number
}

export interface DocResult {
  page: DocPage
  anchor: string
  snippet: string
}

export interface DocAsset {
  /** Path relative to the docs root, e.g. "openapi/users.yaml". */
  path: string
  /** The catalogue key of the file's label. */
  titleKey: string
  language: 'yaml' | 'typescript' | 'javascript' | 'json' | 'text'
}

// One reading order for the sidebar, pager and Builder guide picker.
const groups = [
  { key: 'docs.sectionStartHere', pages: [
    { slug: 'quick-start', title: 'Quick start', titleKey: 'docs.page.quickStart' },
    { slug: 'concepts', title: 'How agents work', titleKey: 'docs.page.concepts' },
    { slug: 'getting-started', title: 'Setup and connections', titleKey: 'docs.page.gettingStarted' },
  ] },
  { key: 'docs.sectionStudio', pages: [
    { slug: 'built-in-loops', title: 'Built-in loops', titleKey: 'docs.page.builtInLoops' },
    { slug: 'build-an-assistant', title: 'Build a text assistant', titleKey: 'docs.page.assistant' },
    { slug: 'testing', title: 'Test and debug', titleKey: 'docs.page.testing' },
  ] },
  { key: 'docs.sectionBuild', pages: [
    { slug: 'loops', title: 'Write a loop', titleKey: 'docs.page.loops' },
    { slug: 'standard-loops', title: 'Standard loops', titleKey: 'docs.page.standardLoops' },
    { slug: 'composable-helpers', title: 'Composable helpers', titleKey: 'docs.page.composableHelpers' },
    { slug: 'standard-tools', title: 'Standard tools', titleKey: 'docs.page.standardTools' },
    { slug: 'memory', title: 'Memory', titleKey: 'docs.page.memory' },
    { slug: 'shell-jobs', title: 'Shell jobs and files', titleKey: 'docs.page.shellJobs' },
    { slug: 'loop-recipes', title: 'Loop recipes', titleKey: 'docs.page.loopRecipes' },
    { slug: 'session-lifecycle', title: 'Session lifecycle', titleKey: 'docs.page.lifecycle' },
    { slug: 'extending', title: 'Extensions', titleKey: 'docs.page.extending' },
  ] },
  { key: 'docs.sectionReference', pages: [
    { slug: 'loops-reference', title: 'Loop API', titleKey: 'docs.page.loopsReference' },
    { slug: 'ops-reference', title: 'Operations', titleKey: 'docs.page.opsReference' },
    { slug: 'types-reference', title: 'Types', titleKey: 'docs.page.typesReference' },
    { slug: 'configuration', title: 'Configuration', titleKey: 'docs.page.configuration' },
    { slug: 'openai-api', title: 'OpenAI-compatible API', titleKey: 'docs.page.openaiApi' },
  ] },
  { key: 'docs.sectionDeploy', pages: [
    { slug: 'architecture', title: 'Architecture', titleKey: 'docs.page.architecture' },
    { slug: 'multi-region', title: 'Multi-region', titleKey: 'docs.page.multiRegion' },
  ] },
]

export const DOC_SECTIONS = groups.map(group => group.key)
const MANIFEST: DocPage[] = groups
  .flatMap(group => group.pages.map(page => ({ ...page, sectionKey: group.key })))
  .map((page, i) => ({ ...page, file: page.slug + '.md', order: i + 1 }))

/** The contract files that ship beside the guides. */
export const DOC_ASSETS: DocAsset[] = [
  { path: 'openapi/users.yaml', titleKey: 'docs.assetUserApi', language: 'yaml' },
  { path: 'ts/af.d.ts', titleKey: 'docs.assetScriptTypes', language: 'typescript' },
  { path: 'ts/standard_tools.d.ts', titleKey: 'docs.assetStandardTools', language: 'typescript' },
  { path: 'ts/standard_loops.d.ts', titleKey: 'docs.assetStandardLoops', language: 'typescript' },
]

const available = MANIFEST.filter((p) => typeof pages[ROOT + p.file] === 'string' && pages[ROOT + p.file] !== '')
const bySlug = new Map(available.map((p) => [p.slug, p]))

/** The manifest in reading order (only pages actually bundled). */
export function docPages(): DocPage[] {
  return available
}

export function docPage(slug: string): DocPage | undefined {
  return bySlug.get(slug)
}

/** The page's title in the current language. */
export function docTitle(p: DocPage): string {
  return t(p.titleKey)
}

/** The page in the given language (the current one by default), else English. */
export function readDoc(slug: string, lang: Lang = currentLang()): string | undefined {
  const p = bySlug.get(slug)
  if (!p) return undefined
  return translatedSource(lang, p.file) ?? pages[ROOT + p.file]
}

/**
 * The ids to give a page's headings, in order, when it is shown translated:
 * the English page's own heading ids. Undefined when the page is shown in
 * English (its headings then get their own ids).
 */
export function docHeadingIDs(slug: string, lang: Lang = currentLang()): string[] | undefined {
  const p = bySlug.get(slug)
  if (!p || !translatedSource(lang, p.file)) return undefined
  return docHeadings(pages[ROOT + p.file] ?? '').map((h) => h.id)
}

export function readAsset(path: string): string | undefined {
  return assets[ROOT + path.replace(/^\/+/, '')]
}

/**
 * Resolves an in-document link to a page slug: "loops.md", "./loops.md#x" and
 * "docs/loops.md" all name the loops page. External links, anchors and
 * non-Markdown targets return undefined.
 */
export function slugFor(href: string): string | undefined {
  let h = href.trim()
  if (h === '' || h.startsWith('#') || h.includes('://') || h.startsWith('mailto:')) return undefined
  const cut = h.search(/[?#]/)
  if (cut >= 0) h = h.slice(0, cut)
  h = h.replace(/^\.\//, '')
  const base = h.slice(h.lastIndexOf('/') + 1)
  if (!base.endsWith('.md')) return undefined
  const slug = base.slice(0, -3)
  return bySlug.has(slug) ? slug : undefined
}

/** The asset an in-document link names ("openapi/users.yaml"), if bundled. */
export function assetFor(href: string): DocAsset | undefined {
  const h = href.trim().replace(/^\.\//, '').replace(/[?#].*$/, '')
  return DOC_ASSETS.find((a) => h === a.path || h.endsWith('/' + a.path))
}

// Rank the section and its preview together. An API entry should win over
// mentions in tutorials, even when the caller requests a single result.
function matchGuide(source: string, query: string, ids?: string[], title = '') {
  const q = query.trim().toLowerCase()
  if (!q) return
  const terms = q.split(/\s+/)
  const body = source.toLowerCase()
  const label = title.toLowerCase()
  const matches = (text: string) => terms.every(term => text.includes(term))
  const snippet = (line: string) => {
    const text = line.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*]/g, '')
    const lower = text.toLowerCase()
    const hit = lower.includes(q) ? lower.indexOf(q) : lower.indexOf(terms[0])
    const start = Math.max(0, hit - 36)
    return (start ? '…' : '') + text.slice(start, start + 140) + (text.length > start + 140 ? '…' : '')
  }
  const headings = docOutline(source, ids)
  const exact = headings.find(h => h.text.toLowerCase() === q)
  const alias = exact ?? headings.find(h => h.text.toLowerCase().replaceAll('.', '_') === q)
  if (label === q) return { score: 8, anchor: '', snippet: snippet(source.split('\n', 4)[2] ?? '') }
  if (alias) return { score: exact ? 7 : 6, anchor: alias.id, snippet: alias.text }
  // A bare method name such as "respond" should beat incidental prose matches.
  const method = headings.find(h => h.text.toLowerCase() === 'loops.' + q)
  if (method) return { score: 6, anchor: method.id, snippet: method.text }
  if (matches(label)) return { score: 5, anchor: '', snippet: snippet(source.split('\n', 4)[2] ?? '') }
  const heading = headings.find(h => matches(h.text.toLowerCase()))
  if (heading) return { score: 4, anchor: heading.id, snippet: heading.text }
  if (!terms.every(term => label.includes(term) || body.includes(term))) return

  const lines = source.split('\n')
  let index = lines.findIndex(line => line.toLowerCase().includes(q))
  const phrase = index >= 0
  if (!phrase) index = lines.findIndex(line => matches(line.toLowerCase()))
  const together = index >= 0
  if (!together) index = lines.findIndex(line => terms.some(term => line.toLowerCase().includes(term)))
  const before = docOutline(lines.slice(0, index + 1).join('\n'), ids)
  return { score: phrase ? 3 : together ? 2 : 1, anchor: before.at(-1)?.id ?? '', snippet: snippet(lines[index] ?? '') }
}

export function sectionForMatch(source: string, query: string, ids?: string[]): string {
  return matchGuide(source, query, ids)?.anchor ?? ''
}

export function searchDocs(query: string, limit = 20): DocResult[] {
  if (!query.trim() || limit <= 0) return []
  const out: (DocResult & { score: number })[] = []
  // Search a pasted call by its outer method, even with nested arguments.
  const term = query.trim().replace(/^(\w+(?:\.\w+)+)\s*\([\s\S]*\);?$/, '$1')
  for (const page of available) {
    const hit = matchGuide(readDoc(page.slug) ?? '', term, docHeadingIDs(page.slug), docTitle(page))
    if (!hit) continue
    // Prefer the dedicated reference over tutorials with the same heading.
    // For files_read, prefer the model-facing registration over files.read.
    const definition = hit.score === 7 && ['ops-reference', 'standard-loops', 'composable-helpers'].includes(page.slug)
    const registration = hit.score === 6 && page.slug === 'standard-tools'
    out.push({ page, ...hit, score: hit.score + (definition || registration ? 0.5 : 0) })
  }
  return out.sort((a, b) => b.score - a.score || a.page.order - b.page.order).slice(0, limit)
}

export interface DocAssetResult {
  asset: DocAsset
  line: number
  snippet: string
}

/** Searches bundled contract files (ts/af.d.ts, openapi/users.yaml) line-by-line. */
export function searchAssets(query: string, limit = 15): DocAssetResult[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const terms = q.split(/\s+/).filter(Boolean)
  const out: DocAssetResult[] = []
  for (const asset of DOC_ASSETS) {
    const text = readAsset(asset.path)
    if (!text) continue
    const lines = text.split('\n')
    let perAsset = 0
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]
      const lower = raw.toLowerCase()
      const matched = lower.includes(q) || (terms.length > 1 && terms.every((term) => lower.includes(term)))
      if (!matched) continue
      let snippet = raw.trim()
      const runes = Array.from(snippet)
      if (runes.length > 140) snippet = runes.slice(0, 137).join('') + '…'
      out.push({ asset, line: i + 1, snippet })
      perAsset++
      if (out.length >= limit || perAsset >= 8) break
    }
    if (out.length >= limit) break
  }
  return out
}

export interface AssetSymbol {
  label: string
  line: number
}

/** Extracts top-level symbols / endpoints / schemas from a bundled contract file. */
export function assetSymbols(asset: DocAsset, text: string): AssetSymbol[] {
  const out: AssetSymbol[] = []
  const lines = text.split('\n')
  if (asset.language === 'typescript') {
    let inBlockComment = false
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim()
      if (inBlockComment) {
        if (trimmed.includes('*/')) inBlockComment = false
        continue
      }
      if (trimmed.startsWith('/*')) {
        if (!trimmed.includes('*/')) inBlockComment = true
        continue
      }
      if (trimmed === '' || trimmed.startsWith('//')) continue
      const decl = /^(?:export\s+)?(?:declare\s+)?(?:const|let|var|function|namespace)\s+([A-Za-z_$][\w$]*)/.exec(trimmed)
      if (decl && lines[i].search(/\S/) <= 2) {
        out.push({ label: decl[1], line: i + 1 })
        continue
      }
      const ty = /^(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/.exec(trimmed)
      if (ty) out.push({ label: ty[1], line: i + 1 })
    }
    return out
  }
  if (asset.language === 'yaml') {
    let section: '' | 'paths' | 'components' | 'schemas' = ''
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (/^[a-zA-Z_][\w-]*:/.test(line)) {
        if (line.startsWith('paths:')) section = 'paths'
        else if (line.startsWith('components:')) section = 'components'
        else section = ''
        continue
      }
      if (section === 'components' && /^  schemas:/.test(line)) {
        section = 'schemas'
        continue
      }
      if (section === 'paths') {
        const m = /^  (\/[^:\s]+):/.exec(line)
        if (m) out.push({ label: m[1], line: i + 1 })
      } else if (section === 'schemas') {
        if (/^  [a-zA-Z_][\w-]*:/.test(line)) {
          section = 'components'
          continue
        }
        const m = /^    ([A-Za-z_][\w-]*):/.exec(line)
        if (m) out.push({ label: 'schema: ' + m[1], line: i + 1 })
      }
    }
  }
  return out
}

export interface DocHeading {
  level: number
  text: string
  id: string
}

/**
 * The id the Markdown renderer gives a heading: GitHub's slug, which the
 * guides' own #links are written against. Every space becomes a hyphen, so
 * "audit — message journal" is audit--message-journal, as on GitHub.
 */
export function headingID(text: string): string {
  return text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')
}

/** Every heading of a page (all levels, outside code fences), in order. */
export function docHeadings(source: string): DocHeading[] {
  const out: DocHeading[] = []
  let fenced = false
  for (const line of source.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) {
      const text = m[2].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '')
      out.push({ level: m[1].length, text, id: headingID(text) })
    }
  }
  return out
}

/**
 * The h2/h3/h4 outline of a page, for section navigation. ids, when given, are
 * the ids for every heading in order (docHeadingIDs), for a translated page.
 */
export function docOutline(source: string, ids?: string[]): DocHeading[] {
  return docHeadings(source)
    .map((h, i) => (ids?.[i] ? { ...h, id: ids[i] } : h))
    .filter((h) => h.level >= 2 && h.level <= 4)
}
