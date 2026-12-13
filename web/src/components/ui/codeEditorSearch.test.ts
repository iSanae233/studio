import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { SearchQuery } from '@codemirror/search'
import { countSearchMatches } from './codeEditorSearch'

describe('countSearchMatches', () => {
  const doc = 'Alpha beta alpha\nALPHA_1 alpha\nalpha'

  it('returns zeroed summary for an empty query', () => {
    const state = EditorState.create({ doc })
    const summary = countSearchMatches(state, new SearchQuery({ search: '' }))
    expect(summary).toEqual({ total: 0, current: 0, capped: false, invalid: false })
  })

  it('counts case-insensitive and case-sensitive matches', () => {
    const state = EditorState.create({ doc })
    expect(countSearchMatches(state, new SearchQuery({ search: 'alpha', caseSensitive: false }))).toEqual({
      total: 5,
      current: 0,
      capped: false,
      invalid: false,
    })
    expect(countSearchMatches(state, new SearchQuery({ search: 'alpha', caseSensitive: true }))).toEqual({
      total: 3,
      current: 0,
      capped: false,
      invalid: false,
    })
  })

  it('identifies the 1-based active match from the main selection', () => {
    const firstIdx = doc.indexOf('alpha') // second word, lowercase
    const state = EditorState.create({
      doc,
      selection: EditorSelection.single(firstIdx, firstIdx + 5),
    })
    const summary = countSearchMatches(state, new SearchQuery({ search: 'alpha', caseSensitive: false }))
    expect(summary).toEqual({ total: 5, current: 2, capped: false, invalid: false })
  })

  it('supports whole-word and regular expression queries', () => {
    const state = EditorState.create({ doc })
    expect(countSearchMatches(state, new SearchQuery({ search: 'alpha', wholeWord: true }))).toEqual({
      total: 4,
      current: 0,
      capped: false,
      invalid: false,
    })
    expect(countSearchMatches(state, new SearchQuery({ search: 'alpha_\\d+', regexp: true }))).toEqual({
      total: 1,
      current: 0,
      capped: false,
      invalid: false,
    })
  })

  it('flags invalid regular expressions', () => {
    const state = EditorState.create({ doc })
    expect(countSearchMatches(state, new SearchQuery({ search: '[unclosed', regexp: true }))).toEqual({
      total: 0,
      current: 0,
      capped: false,
      invalid: true,
    })
  })

  it('caps match counting at maxMatches and marks capped', () => {
    const many = Array.from({ length: 12 }, () => 'hit').join(' ')
    const state = EditorState.create({ doc: many })
    expect(countSearchMatches(state, new SearchQuery({ search: 'hit' }), 5)).toEqual({
      total: 5,
      current: 0,
      capped: true,
      invalid: false,
    })
  })
})
