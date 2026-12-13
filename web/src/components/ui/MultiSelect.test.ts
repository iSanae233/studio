import { describe, expect, it } from 'vitest'
import { computeMenuPosition, csvToList, filterMultiOptions, listToCsv } from './MultiSelect'
import { namedProfileOptions } from '@/screens/builder/model'
import { serverToolSuggestions } from '@/screens/models/model'

describe('MultiSelect CSV helpers', () => {
  it('parses comma/whitespace lists and deduplicates while preserving order', () => {
    expect(csvToList('')).toEqual([])
    expect(csvToList(' pm, researcher , pm , coder ')).toEqual(['pm', 'researcher', 'coder'])
    expect(csvToList('alpha\nbeta, gamma')).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('serializes lists to clean comma-separated strings without duplicates or blanks', () => {
    expect(listToCsv([])).toBe('')
    expect(listToCsv([' pm ', '', 'researcher', 'pm'])).toBe('pm, researcher')
  })

  it('filters options by value or label case-insensitively', () => {
    const opts = [
      { value: 'pm', label: 'Project Manager' },
      { value: 'coder', label: 'Coder' },
      { value: 'qa' },
    ]
    expect(filterMultiOptions(opts, '')).toHaveLength(3)
    expect(filterMultiOptions(opts, 'manager').map((o) => o.value)).toEqual(['pm'])
    expect(filterMultiOptions(opts, 'COD').map((o) => o.value)).toEqual(['coder'])
  })
})

describe('namedProfileOptions', () => {
  it('offers none plus catalog profiles and preserves unlisted values', () => {
    expect(namedProfileOptions(['sandboxed', 'strict'], '')).toEqual([
      { value: '', label: '(none)' },
      { value: 'sandboxed', label: 'sandboxed' },
      { value: 'strict', label: 'strict' },
    ])
    expect(namedProfileOptions(['sandboxed'], 'legacy')).toEqual([
      { value: '', label: '(none)' },
      { value: 'sandboxed', label: 'sandboxed' },
      { value: 'legacy', label: 'legacy · not in catalog' },
    ])
  })
})

describe('serverToolSuggestions', () => {
  it('returns provider-appropriate suggestions', () => {
    expect(serverToolSuggestions('gemini')).toEqual(['google_search', 'url_context'])
    expect(serverToolSuggestions('openai-responses')).toContain('web_search')
    expect(serverToolSuggestions('anthropic')).toEqual([])
  })
})

describe('computeMenuPosition', () => {
  it('anchors below the trigger when space below is sufficient', () => {
    const pos = computeMenuPosition({ top: 100, bottom: 130, left: 40, width: 320 }, 800)
    expect(pos).toEqual({ top: 134, left: 40, width: 320, maxHeight: 260 })
  })

  it('anchors bottom edge 4px above the trigger when opening upward', () => {
    const pos = computeMenuPosition({ top: 680, bottom: 710, left: 40, width: 320 }, 800)
    expect(pos).toEqual({ bottom: 124, left: 40, width: 320, maxHeight: 260 })
  })

  it('clamps left and width within viewportWidth when provided', () => {
    const pos = computeMenuPosition({ top: 100, bottom: 130, left: 260, width: 320 }, 800, 360)
    expect(pos).toEqual({ top: 134, left: 32, width: 320, maxHeight: 260 })

    const narrow = computeMenuPosition({ top: 100, bottom: 130, left: 40, width: 500 }, 800, 300)
    expect(narrow).toEqual({ top: 134, left: 8, width: 284, maxHeight: 260 })
  })
})
