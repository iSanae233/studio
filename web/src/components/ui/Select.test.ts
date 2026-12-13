import { describe, expect, it } from 'vitest'
import {
  computeDropdownPosition,
  filterComboOptions,
  findTypeaheadIndex,
  nextEnabledIndex,
  normalizeSelectOptions,
} from './Select'

describe('normalizeSelectOptions', () => {
  it('normalizes string and object options and prepends placeholder', () => {
    const out = normalizeSelectOptions(
      ['webhook', { value: 'telegram', label: 'Telegram', disabled: true }],
      'Select channel',
    )
    expect(out).toEqual([
      { value: '', label: 'Select channel', isPlaceholder: true },
      { value: 'webhook', label: 'webhook' },
      { value: 'telegram', label: 'Telegram', disabled: true },
    ])
  })

  it('does not duplicate an existing empty-value option when placeholder is given', () => {
    const out = normalizeSelectOptions(
      [{ value: '', label: 'All' }, 'webhook'],
      'Select channel',
    )
    expect(out).toEqual([
      { value: '', label: 'All', disabled: undefined },
      { value: 'webhook', label: 'webhook' },
    ])
  })
})

describe('nextEnabledIndex', () => {
  const opts = [{ disabled: false }, { disabled: true }, { disabled: false }, { disabled: true }]

  it('steps forward and backward skipping disabled options and wrapping', () => {
    expect(nextEnabledIndex(opts, 0, 1)).toBe(2)
    expect(nextEnabledIndex(opts, 2, 1)).toBe(0)
    expect(nextEnabledIndex(opts, 0, -1)).toBe(2)
    expect(nextEnabledIndex(opts, -1, 1)).toBe(0)
    expect(nextEnabledIndex(opts, -1, -1)).toBe(2)
  })

  it('returns -1 for empty or all-disabled lists', () => {
    expect(nextEnabledIndex([], 0, 1)).toBe(-1)
    expect(nextEnabledIndex([{ disabled: true }, { disabled: true }], 0, 1)).toBe(-1)
  })
})

describe('findTypeaheadIndex', () => {
  const opts = [
    { label: 'webhook' },
    { label: 'wecom', disabled: true },
    { label: 'whatsapp' },
    { label: 'telegram' },
  ]

  it('cycles single-char matches after fromIndex and skips disabled options', () => {
    expect(findTypeaheadIndex(opts, 'w', 0)).toBe(2)
    expect(findTypeaheadIndex(opts, 'w', 2)).toBe(0)
  })

  it('narrows multi-char prefix starting at current match', () => {
    expect(findTypeaheadIndex(opts, 'wh', 0)).toBe(2)
    expect(findTypeaheadIndex(opts, 'TE', 0)).toBe(3)
    expect(findTypeaheadIndex(opts, 'xyz', 0)).toBe(-1)
  })
})

describe('computeDropdownPosition', () => {
  it('opens downward when space below is sufficient', () => {
    const pos = computeDropdownPosition({ top: 100, bottom: 130, left: 40, width: 200 }, 1200, 800)
    expect(pos.top).toBe(134)
    expect(pos.bottom).toBeUndefined()
    expect(pos.left).toBe(40)
    expect(pos.width).toBe(200)
    expect(pos.maxHeight).toBe(280)
  })

  it('flips upward near the bottom edge when space above is larger', () => {
    const pos = computeDropdownPosition({ top: 680, bottom: 710, left: 40, width: 200 }, 1200, 760)
    expect(pos.top).toBeUndefined()
    expect(pos.bottom).toBe(84)
    expect(pos.maxHeight).toBe(280)
  })

  it('enforces minWidth and clamps left inside viewport right edge', () => {
    const pos = computeDropdownPosition({ top: 100, bottom: 130, left: 450, width: 80 }, 500, 800)
    expect(pos.width).toBe(160)
    expect(pos.left).toBe(332)
  })
})

describe('filterComboOptions', () => {
  const opts = ['openai', { value: 'gpt-4o', label: 'Flagship GPT-4o' }, 'anthropic']

  it('returns all normalized options for blank queries and filters case-insensitively', () => {
    expect(filterComboOptions(opts, '')).toHaveLength(3)
    expect(filterComboOptions(opts, 'flagship')).toEqual([{ value: 'gpt-4o', label: 'Flagship GPT-4o' }])
    expect(filterComboOptions(opts, 'ANTH')).toEqual([{ value: 'anthropic' }])
  })
})
