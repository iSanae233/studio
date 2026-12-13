import { describe, expect, it } from 'vitest'
import { findMatchRanges } from './find'

describe('findMatchRanges', () => {
  it('matches case-insensitively by default and respects caseSensitive', () => {
    const segs = [{ text: 'Sandclave Runtime runs sandclave loops', block: 1 }]
    expect(findMatchRanges(segs, 'sandclave', false)).toEqual([
      { start: 0, end: 9 },
      { start: 23, end: 32 },
    ])
    expect(findMatchRanges(segs, 'sandclave', true)).toEqual([{ start: 23, end: 32 }])
  })

  it('matches across inline segments within the same block', () => {
    const segs = [
      { text: 'const ', block: 1 },
      { text: 'msg = session.', block: 1 },
      { text: 'inbox()', block: 1 },
    ]
    expect(findMatchRanges(segs, 'session.inbox', false)).toEqual([{ start: 12, end: 25 }])
  })

  it('does not bridge matches across different blocks', () => {
    const segs = [
      { text: 'first line foo', block: 1 },
      { text: 'bar second line', block: 2 },
    ]
    expect(findMatchRanges(segs, 'foobar', false)).toEqual([])
    expect(findMatchRanges(segs, 'foo', false)).toEqual([{ start: 11, end: 14 }])
  })

  it('returns empty for empty query and caps at maxMatches', () => {
    const segs = [{ text: 'aaa', block: 1 }]
    expect(findMatchRanges(segs, '')).toEqual([])
    expect(findMatchRanges(segs, 'a', false, 2)).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
    ])
  })
})
