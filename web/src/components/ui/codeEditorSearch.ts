// Studio-themed Find & Replace panel for CodeMirror 6 editors, matching
// SearchBox and Docs FindBar styling and controls.
import { StateEffect, type EditorState } from '@codemirror/state'
import { type Command, type EditorView, type Panel, type ViewUpdate, runScopeHandlers } from '@codemirror/view'
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search'
import { currentLang, t as i18n } from '@/i18n'

export const MAX_SEARCH_COUNT = 1000

export interface SearchMatchSummary {
  total: number
  current: number // 1-based index of the match matching main selection, or 0
  capped: boolean
  invalid: boolean
}

export function countSearchMatches(
  state: EditorState,
  query: SearchQuery,
  maxMatches = MAX_SEARCH_COUNT,
): SearchMatchSummary {
  if (query.search === '') {
    return { total: 0, current: 0, capped: false, invalid: false }
  }
  if (!query.valid) {
    return { total: 0, current: 0, capped: false, invalid: true }
  }
  const sel = state.selection.main
  const cursor = query.getCursor(state)
  let total = 0
  let current = 0
  let capped = false

  while (true) {
    const next = cursor.next()
    if (next.done) break
    if (total >= maxMatches) {
      capped = true
      break
    }
    total += 1
    if (current === 0 && next.value.from === sel.from && next.value.to === sel.to) {
      current = total
    }
  }
  return { total, current, capped, invalid: false }
}

export const setReplaceOpen = StateEffect.define<boolean>()

export const openReplacePanel: Command = (view) => {
  const opened = openSearchPanel(view)
  if (!view.state.readOnly) {
    view.dispatch({ effects: setReplaceOpen.of(true) })
  }
  return opened
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function makeIcon(paths: string[], size = 14): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.75')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  return svg
}

const ICON_SEARCH = ['M21 21l-4.34-4.34', 'M19 11a8 8 0 1 1-16 0a8 8 0 0 1 16 0Z']
const ICON_CHEVRON_RIGHT = ['m9 18 6-6-6-6']
const ICON_CHEVRON_UP = ['m18 15-6-6-6 6']
const ICON_CHEVRON_DOWN = ['m6 9 6 6 6-6']
const ICON_X = ['M18 6 6 18', 'm6 6 12 12']
const ICON_SELECT_ALL = ['M3 6h18', 'M3 12h12', 'M3 18h18', 'm17 10 3 2-3 2']

function elt<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (v === true) node.setAttribute(k, '')
    else node.setAttribute(k, v)
  }
  for (const child of children) {
    node.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

export function createCodeSearchPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state)
  let replaceOpen = false
  let lang = currentLang()

  const searchInput = elt('input', {
    class: 'af-find-input',
    name: 'search',
    type: 'text',
    'main-field': 'true',
    spellcheck: 'false',
    autocomplete: 'off',
  })
  searchInput.value = query.search

  const searchClearBtn = elt(
    'button',
    {
      type: 'button',
      class: 'af-find-clear',
      hidden: query.search === '',
    },
    [makeIcon(ICON_X, 14)],
  )

  const searchField = elt('div', { class: 'af-find-field' }, [
    elt('span', { class: 'af-find-icon' }, [makeIcon(ICON_SEARCH, 14)]),
    searchInput,
    searchClearBtn,
  ])

  const makeToggle = (name: string, label: string, pressed: boolean) =>
    elt(
      'button',
      {
        type: 'button',
        name,
        class: 'af-find-toggle',
        'aria-pressed': pressed ? 'true' : 'false',
      },
      [label],
    )

  const caseBtn = makeToggle('case', 'Aa', query.caseSensitive)
  const wordBtn = makeToggle('word', 'ab', query.wholeWord)
  const reBtn = makeToggle('re', '.*', query.regexp)
  const toggles = elt('div', { class: 'af-find-toggles' }, [caseBtn, wordBtn, reBtn])

  const countEl = elt('span', {
    class: 'af-find-count',
    'aria-live': 'polite',
    hidden: true,
  })

  const sepEl = elt('span', { class: 'af-find-sep', 'aria-hidden': 'true' })

  const disclosureBtn = elt(
    'button',
    {
      type: 'button',
      name: 'toggle-replace',
      class: 'af-find-btn af-find-disclosure',
      'aria-expanded': 'false',
      hidden: view.state.readOnly,
    },
    [makeIcon(ICON_CHEVRON_RIGHT, 14)],
  )

  const prevBtn = elt(
    'button',
    { type: 'button', name: 'prev', class: 'af-find-btn' },
    [makeIcon(ICON_CHEVRON_UP, 14)],
  )
  const nextBtn = elt(
    'button',
    { type: 'button', name: 'next', class: 'af-find-btn' },
    [makeIcon(ICON_CHEVRON_DOWN, 14)],
  )
  const selectBtn = elt(
    'button',
    { type: 'button', name: 'select', class: 'af-find-btn' },
    [makeIcon(ICON_SELECT_ALL, 14)],
  )
  const closeBtn = elt(
    'button',
    { type: 'button', name: 'close', class: 'af-find-btn' },
    [makeIcon(ICON_X, 14)],
  )

  const findRow = elt('div', { class: 'af-find-row' }, [
    disclosureBtn,
    searchField,
    toggles,
    countEl,
    sepEl,
    prevBtn,
    nextBtn,
    selectBtn,
    closeBtn,
  ])

  const replaceInput = elt('input', {
    class: 'af-find-input af-find-input-plain',
    name: 'replace',
    type: 'text',
    spellcheck: 'false',
    autocomplete: 'off',
  })
  replaceInput.value = query.replace

  const replaceClearBtn = elt(
    'button',
    {
      type: 'button',
      class: 'af-find-clear',
      hidden: query.replace === '',
    },
    [makeIcon(ICON_X, 14)],
  )

  const replaceField = elt('div', { class: 'af-find-field' }, [replaceInput, replaceClearBtn])
  const replaceBtn = elt('button', { type: 'button', name: 'replace', class: 'af-find-action' }, [
    i18n('editor.find.replace'),
  ])
  const replaceAllBtn = elt('button', { type: 'button', name: 'replaceAll', class: 'af-find-action' }, [
    i18n('editor.find.replaceAll'),
  ])

  const replaceRow = elt(
    'div',
    {
      class: 'af-find-row af-find-replace-row',
      hidden: view.state.readOnly || !replaceOpen,
    },
    [elt('span', { class: 'af-find-spacer', 'aria-hidden': 'true' }), replaceField, replaceBtn, replaceAllBtn],
  )

  const dom = elt('div', { class: 'cm-search af-find', role: 'search' }, [findRow, replaceRow])

  const syncLabels = () => {
    dom.setAttribute('aria-label', i18n('editor.find.placeholder'))
    searchInput.placeholder = i18n('editor.find.placeholder')
    searchInput.setAttribute('aria-label', i18n('editor.find.placeholder'))
    searchClearBtn.setAttribute('aria-label', i18n('common.clear'))
    searchClearBtn.title = i18n('common.clear')
    caseBtn.title = i18n('editor.find.matchCase')
    caseBtn.setAttribute('aria-label', i18n('editor.find.matchCase'))
    wordBtn.title = i18n('editor.find.wholeWord')
    wordBtn.setAttribute('aria-label', i18n('editor.find.wholeWord'))
    reBtn.title = i18n('editor.find.regex')
    reBtn.setAttribute('aria-label', i18n('editor.find.regex'))
    disclosureBtn.title = i18n('editor.find.replace')
    disclosureBtn.setAttribute('aria-label', i18n('editor.find.replace'))
    prevBtn.title = i18n('editor.find.previous')
    prevBtn.setAttribute('aria-label', i18n('editor.find.previous'))
    nextBtn.title = i18n('editor.find.next')
    nextBtn.setAttribute('aria-label', i18n('editor.find.next'))
    selectBtn.title = i18n('editor.find.selectAll')
    selectBtn.setAttribute('aria-label', i18n('editor.find.selectAll'))
    closeBtn.title = i18n('editor.find.close')
    closeBtn.setAttribute('aria-label', i18n('editor.find.close'))
    replaceInput.placeholder = i18n('editor.find.replacePlaceholder')
    replaceInput.setAttribute('aria-label', i18n('editor.find.replacePlaceholder'))
    replaceClearBtn.setAttribute('aria-label', i18n('common.clear'))
    replaceClearBtn.title = i18n('common.clear')
    replaceBtn.textContent = i18n('editor.find.replace')
    replaceAllBtn.textContent = i18n('editor.find.replaceAll')
  }

  const syncReplaceVisibility = (readOnly: boolean) => {
    disclosureBtn.hidden = readOnly
    replaceRow.hidden = readOnly || !replaceOpen
    disclosureBtn.setAttribute('aria-expanded', !readOnly && replaceOpen ? 'true' : 'false')
    disclosureBtn.classList.toggle('af-find-disclosure-open', !readOnly && replaceOpen)
  }

  const syncMatchState = (state: EditorState) => {
    searchClearBtn.hidden = searchInput.value === ''
    replaceClearBtn.hidden = replaceInput.value === ''
    const summary = countSearchMatches(state, query)
    searchInput.classList.toggle('af-find-input-invalid', summary.invalid)

    if (query.search === '') {
      countEl.hidden = true
      countEl.textContent = ''
      countEl.classList.remove('af-find-count-error')
    } else if (summary.invalid) {
      countEl.hidden = false
      countEl.textContent = i18n('editor.find.badPattern')
      countEl.classList.add('af-find-count-error')
    } else if (summary.total === 0) {
      countEl.hidden = false
      countEl.textContent = i18n('editor.find.noResults')
      countEl.classList.add('af-find-count-error')
    } else {
      const totalStr = summary.capped ? `${MAX_SEARCH_COUNT - 1}+` : String(summary.total)
      countEl.hidden = false
      countEl.classList.remove('af-find-count-error')
      countEl.textContent =
        summary.current > 0
          ? `${summary.current} / ${totalStr}`
          : i18n('editor.find.found', { total: totalStr })
    }

    const noMatches = summary.total === 0
    prevBtn.disabled = noMatches
    nextBtn.disabled = noMatches
    selectBtn.disabled = noMatches
    replaceBtn.disabled = noMatches
    replaceAllBtn.disabled = noMatches
  }

  const commit = () => {
    const next = new SearchQuery({
      search: searchInput.value,
      caseSensitive: caseBtn.getAttribute('aria-pressed') === 'true',
      wholeWord: wordBtn.getAttribute('aria-pressed') === 'true',
      regexp: reBtn.getAttribute('aria-pressed') === 'true',
      replace: replaceInput.value,
    })
    if (!next.eq(query)) {
      query = next
      view.dispatch({ effects: setSearchQuery.of(next) })
    }
    syncMatchState(view.state)
  }

  const setFieldsFromQuery = (next: SearchQuery) => {
    query = next
    if (searchInput.value !== next.search) searchInput.value = next.search
    if (replaceInput.value !== next.replace) replaceInput.value = next.replace
    caseBtn.setAttribute('aria-pressed', next.caseSensitive ? 'true' : 'false')
    wordBtn.setAttribute('aria-pressed', next.wholeWord ? 'true' : 'false')
    reBtn.setAttribute('aria-pressed', next.regexp ? 'true' : 'false')
  }

  searchInput.addEventListener('input', commit)
  replaceInput.addEventListener('input', commit)

  searchClearBtn.addEventListener('click', () => {
    searchInput.value = ''
    commit()
    searchInput.focus()
  })

  replaceClearBtn.addEventListener('click', () => {
    replaceInput.value = ''
    commit()
    replaceInput.focus()
  })

  for (const btn of [caseBtn, wordBtn, reBtn]) {
    btn.addEventListener('click', () => {
      const pressed = btn.getAttribute('aria-pressed') === 'true'
      btn.setAttribute('aria-pressed', pressed ? 'false' : 'true')
      commit()
    })
  }

  disclosureBtn.addEventListener('click', () => {
    replaceOpen = !replaceOpen
    syncReplaceVisibility(view.state.readOnly)
    if (replaceOpen) {
      replaceInput.focus()
      replaceInput.select()
    } else {
      searchInput.focus()
    }
  })

  prevBtn.addEventListener('click', () => findPrevious(view))
  nextBtn.addEventListener('click', () => findNext(view))
  selectBtn.addEventListener('click', () => selectMatches(view))
  closeBtn.addEventListener('click', () => closeSearchPanel(view))
  replaceBtn.addEventListener('click', () => replaceNext(view))
  replaceAllBtn.addEventListener('click', () => replaceAll(view))

  dom.addEventListener('keydown', (e: KeyboardEvent) => {
    if (runScopeHandlers(view, e, 'search-panel')) {
      e.preventDefault()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeSearchPanel(view)
      return
    }
    if (e.key === 'Enter' && e.target === searchInput) {
      e.preventDefault()
      ;(e.shiftKey ? findPrevious : findNext)(view)
      return
    }
    if (e.key === 'Enter' && e.target === replaceInput) {
      e.preventDefault()
      replaceNext(view)
    }
  })

  syncLabels()
  syncReplaceVisibility(view.state.readOnly)
  syncMatchState(view.state)

  return {
    dom,
    top: true,
    mount() {
      syncLabels()
      syncReplaceVisibility(view.state.readOnly)
      syncMatchState(view.state)
      searchInput.select()
    },
    update(u: ViewUpdate) {
      let queryChanged = false
      let openedReplace = false
      for (const tr of u.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setSearchQuery) && !effect.value.eq(query)) {
            setFieldsFromQuery(effect.value)
            queryChanged = true
          } else if (effect.is(setReplaceOpen)) {
            replaceOpen = effect.value
            openedReplace = effect.value
          }
        }
      }
      const nextLang = currentLang()
      const langChanged = nextLang !== lang
      if (langChanged) {
        lang = nextLang
        syncLabels()
      }
      if (u.state.readOnly !== u.startState.readOnly || openedReplace) {
        syncReplaceVisibility(u.state.readOnly)
      }
      if (openedReplace && !u.state.readOnly) {
        requestAnimationFrame(() => {
          if (searchInput.value !== '') {
            replaceInput.focus()
            replaceInput.select()
          } else {
            searchInput.focus()
          }
        })
      }
      if (u.docChanged || u.selectionSet || queryChanged || langChanged) {
        syncMatchState(u.state)
      }
    },
  }
}
