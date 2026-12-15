// Helpers for the documentation viewer: where things are in a rendered page.
import { docOutline, headingID, type DocHeading } from '@/docs/library'

/** Where a page (and optionally a heading in it) lives in the hash router. */
export function docPath(slug: string, anchor?: string): string {
  return '/docs/' + encodeURIComponent(slug) + (anchor ? '?h=' + encodeURIComponent(anchor) : '')
}

/**
 * The heading element an anchor names. Links written for GitHub carry
 * GitHub's slug, which is not always the renderer's, so the anchor is also
 * tried as heading text.
 */
export function findHeading(root: HTMLElement, anchor: string, occurrence = 0): HTMLElement | null {
  if (anchor === '') return null
  const byID = (id: string) => root.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`)
  let hits = byID(anchor)
  if (hits.length === 0) hits = byID(headingID(anchor))
  return hits[occurrence] ?? hits[0] ?? null
}

/**
 * The rendered element for each outline entry. Two headings with the same
 * text get the same id, so entries are matched to elements by occurrence.
 */
export function outlineElements(root: HTMLElement, outline: DocHeading[]): (HTMLElement | null)[] {
  const seen = new Map<string, number>()
  return outline.map((h) => {
    const k = seen.get(h.id) ?? 0
    seen.set(h.id, k + 1)
    return root.querySelectorAll<HTMLElement>(`[id="${CSS.escape(h.id)}"]`)[k] ?? null
  })
}

/** An element's distance from the top of the scroll container's content. */
export function offsetIn(el: HTMLElement, scroller: HTMLElement): number {
  return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
}

/**
 * Prefer an exact API heading. Otherwise use the last h2/h3/h4 at or before
 * the first matching line, or an empty string for a hit in the introduction.
 */
export function sectionForMatch(source: string, query: string, ids?: string[]): string {
  const q = query.trim().toLowerCase()
  if (q === '') return ''
  const terms = q.split(/\s+/).filter(Boolean)
  // API names often occur in a tutorial or preset before their own entry.
  if (/^[a-z][a-z0-9_.]*$/.test(q)) {
    const headings = docOutline(source, ids)
    const exact = headings.find(h => h.text.toLowerCase() === q)
    if (exact) return exact.id
    const modelName = headings.find(h => h.text.toLowerCase().replaceAll('.', '_') === q)
    if (modelName) return modelName.id
  }
  const scan = (matcher: (lowerLine: string) => boolean): string | null => {
    let fenced = false
    let last = ''
    // n counts every heading, as docHeadings does, so ids (a translated page's
    // English heading ids, in order) line up with the headings here.
    let n = 0
    for (const line of source.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced
      } else if (!fenced) {
        // The same heading rule as docOutline, so the id is one the page has.
        const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
        if (m) {
          const id = ids?.[n] || headingID(m[2].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]/g, ''))
          n++
          if (m[1].length >= 2 && m[1].length <= 4) last = id
        }
      }
      if (matcher(line.toLowerCase())) return last
    }
    return null
  }

  const exact = scan((l) => l.includes(q))
  if (exact !== null) return exact
  if (terms.length > 1) {
    const allTerms = scan((l) => terms.every((t) => l.includes(t)))
    if (allTerms !== null) return allTerms
    const firstTerm = scan((l) => l.includes(terms[0]))
    if (firstTerm !== null) return firstTerm
  }
  return ''
}

/** Splits text around the first case-insensitive occurrence of the query (or first term). */
export function splitMatch(text: string, query: string): [string, string, string] {
  const q = query.trim().toLowerCase()
  if (q === '') return [text, '', '']
  const lower = text.toLowerCase()
  let i = lower.indexOf(q)
  let len = q.length
  if (i < 0) {
    const terms = q.split(/\s+/).filter(Boolean)
    if (terms.length > 1) {
      let bestIdx = -1
      let bestLen = 0
      for (const term of terms) {
        const idx = lower.indexOf(term)
        if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) {
          bestIdx = idx
          bestLen = term.length
        }
      }
      i = bestIdx
      len = bestLen
    }
  }
  if (i < 0) return [text, '', '']
  return [text.slice(0, i), text.slice(i, i + len), text.slice(i + len)]
}
