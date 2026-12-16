// Helpers for the documentation viewer: where things are in a rendered page.
import { headingID, type DocHeading } from '@/docs/library'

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
  const headings = new Map<string, HTMLElement[]>()
  for (const el of root.querySelectorAll<HTMLElement>('h2[id], h3[id], h4[id]')) {
    const group = headings.get(el.id) ?? []
    group.push(el)
    headings.set(el.id, group)
  }
  return outline.map(h => headings.get(h.id)?.shift() ?? null)
}

/** An element's distance from the top of the scroll container's content. */
export function offsetIn(el: HTMLElement, scroller: HTMLElement): number {
  return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
}

export { sectionForMatch } from '@/docs/library'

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
