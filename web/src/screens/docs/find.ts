// In-page text search and highlighting for rendered Markdown documentation.

export interface TextSegment {
  text: string
  block: number
}

export interface MatchRange {
  start: number
  end: number
}

interface PlacedSegment extends TextSegment {
  node: Text
  start: number
  end: number
}

const BLOCK_SELECTOR = 'p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, dt, dd, figcaption'

/**
 * Finds all non-overlapping occurrences of `query` across `segments` without
 * bridging across different `block` ids.
 */
export function findMatchRanges(
  segments: readonly TextSegment[],
  query: string,
  caseSensitive = false,
  maxMatches = 2000,
): MatchRange[] {
  if (query === '' || segments.length === 0 || maxMatches <= 0) return []
  let combined = ''
  let prevBlock = segments[0].block
  for (const seg of segments) {
    if (seg.block !== prevBlock) {
      combined += '\0'
      prevBlock = seg.block
    }
    combined += seg.text
  }
  const haystack = caseSensitive ? combined : combined.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  if (needle === '') return []

  const ranges: MatchRange[] = []
  let pos = 0
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos)
    if (idx < 0) break
    ranges.push({ start: idx, end: idx + needle.length })
    if (ranges.length >= maxMatches) break
    pos = idx + needle.length
  }
  return ranges
}

export function clearFindMarks(root: HTMLElement): void {
  const marks = root.querySelectorAll('mark[data-doc-find]')
  if (marks.length === 0) return
  const touched = new Set<Node>()
  for (const mark of marks) {
    const parent = mark.parentNode
    if (!parent) continue
    touched.add(parent)
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
    parent.removeChild(mark)
  }
  for (const parent of touched) parent.normalize()
}

export function highlightFindMatches(root: HTMLElement, query: string, caseSensitive = false): HTMLElement[][] {
  clearFindMarks(root)
  if (query === '') return []

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('[data-copy], script, style, mark[data-doc-find]')) return NodeFilter.FILTER_REJECT
      return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })

  const blockIds = new Map<Element, number>()
  let nextBlockId = 1
  const segments: PlacedSegment[] = []
  let cursor = 0
  let prevBlock = 0
  let current: Node | null
  while ((current = walker.nextNode())) {
    const textNode = current as Text
    const text = textNode.nodeValue ?? ''
    if (text === '') continue
    const blockEl = textNode.parentElement?.closest(BLOCK_SELECTOR) ?? root
    let block = blockIds.get(blockEl)
    if (block === undefined) {
      block = nextBlockId++
      blockIds.set(blockEl, block)
    }
    if (segments.length > 0 && block !== prevBlock) cursor += 1 // '\0' separator
    prevBlock = block
    segments.push({ node: textNode, text, block, start: cursor, end: cursor + text.length })
    cursor += text.length
  }

  const ranges = findMatchRanges(segments, query, caseSensitive)
  if (ranges.length === 0) return []

  // Collect per-match overlapping segments first, then wrap in reverse document order
  // so Text.splitText never invalidates earlier node offsets.
  const result: HTMLElement[][] = Array.from({ length: ranges.length }, () => [])
  for (let mIdx = ranges.length - 1; mIdx >= 0; mIdx--) {
    const range = ranges[mIdx]
    const marksForMatch: HTMLElement[] = []
    for (let sIdx = segments.length - 1; sIdx >= 0; sIdx--) {
      const seg = segments[sIdx]
      if (seg.end <= range.start || seg.start >= range.end) continue
      const localStart = Math.max(0, range.start - seg.start)
      const localEnd = Math.min(seg.text.length, range.end - seg.start)
      let target = seg.node
      if (localEnd < target.length) target.splitText(localEnd)
      if (localStart > 0) target = target.splitText(localStart)
      const mark = document.createElement('mark')
      mark.dataset.docFind = 'match'
      mark.dataset.findIdx = String(mIdx)
      target.parentNode?.insertBefore(mark, target)
      mark.appendChild(target)
      marksForMatch.unshift(mark)
    }
    result[mIdx] = marksForMatch
  }
  return result
}

export function setActiveFindMatch(matches: HTMLElement[][], activeIndex: number): void {
  for (const group of matches) {
    for (const mark of group) mark.dataset.docFind = 'match'
  }
  const active = matches[activeIndex]
  if (!active || active.length === 0) return
  for (const mark of active) mark.dataset.docFind = 'active'
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  active[0].scrollIntoView({ block: 'center', inline: 'nearest', behavior: calm ? 'auto' : 'smooth' })
}
