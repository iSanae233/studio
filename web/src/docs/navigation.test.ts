import { afterEach, describe, expect, it } from 'vitest'
import { useI18n } from '@/i18n'
import { standardLoopsDescriptor } from '@/script/standardLoops.generated'
import { assetFor, docHeadings, docPages, readAsset, readDoc, searchDocs, slugFor } from './library'

describe('bundled documentation navigation', () => {
  it('opens with Quick start and lists each guide once', () => {
    const pages = docPages()
    expect(pages[0].slug).toBe('quick-start')
    expect(new Set(pages.map(page => page.slug)).size).toBe(pages.length)
  })

  it('ranks definitions before mentions and applies the limit after ranking', () => {
    for (const [query, slug, anchor] of [
      ['shell.run', 'ops-reference', 'shellrun'],
      ['ShellJobOpts', 'types-reference', 'shelljobopts'],
      ['files.read', 'ops-reference', 'filesread'],
      ['files_read', 'standard-tools', 'filesread'],
      ['loops.chat', 'standard-loops', 'loopschat'],
      ['loops.onText', 'standard-loops', 'loopsontext'],
      ['loops.turn', 'composable-helpers', 'loopsturn'],
      ['loops.workflow()', 'composable-helpers', 'loopsworkflow'],
      ['respond', 'composable-helpers', 'loopsrespond'],
      ['loops.turn(msg.text, { tools: tools.list(), maxToolCalls: 2 })', 'composable-helpers', 'loopsturn'],
      ['tools.list()', 'ops-reference', 'toolslist'],
      ['session.state.get("lastJob");', 'ops-reference', 'sessionstateget'],
      ['Quick start', 'quick-start', ''],
    ]) {
      expect(searchDocs(query, 1)).toMatchObject([{ page: { slug }, anchor }])
    }
    expect(searchDocs('shell', 0)).toEqual([])
  })

  for (const lang of ['en', 'zh-Hans'] as const) {
    it(`resolves links in every ${lang} guide without a server`, () => {
      const ids = new Map(docPages().map(page => [
        page.slug, new Set(docHeadings(readDoc(page.slug, 'en')!).map(h => h.id)),
      ]))
      const broken: string[] = []
      for (const page of docPages()) {
        const source = readDoc(page.slug, lang)!
        for (const [, href] of source.matchAll(/\]\(([^)\s]+)\)/g)) {
          if (/^(https?:|mailto:)/.test(href)) continue
          const asset = assetFor(href)
          if (asset && readAsset(asset.path)) continue
          const slug = href.startsWith('#') ? page.slug : slugFor(href)
          const anchor = href.split('#')[1]
          if (!slug || (anchor && !ids.get(slug)?.has(anchor))) broken.push(page.slug + ' → ' + href)
        }
      }
      expect([...new Set(broken)]).toEqual([])
    })
  }
})

describe('Agent development loop guides', () => {
  afterEach(() => useI18n.getState().setLang('en'))

  it('lists the two guides together in Agent development', () => {
    const slugs = docPages().filter(p => p.sectionKey === 'docs.sectionBuild').map(p => p.slug)
    const start = slugs.indexOf('standard-loops')
    expect(slugs.slice(start, start + 2)).toEqual(['standard-loops', 'composable-helpers'])
  })

  for (const lang of ['en', 'zh-Hans'] as const) {
    it(`links each everyday loop with its single-message helper in both directions in ${lang}`, () => {
      const tutorial = readDoc('loops', lang)!
      const loops = readDoc('standard-loops', lang)!
      const helpers = readDoc('composable-helpers', lang)!
      for (const [loop, helper] of [['chat', 'turn'], ['assistant', 'respond'], ['agent', 'execute']]) {
        const entry = `standard-loops.md#loops${loop}`
        const step = `composable-helpers.md#loops${helper}`
        expect(tutorial).toContain(entry)
        expect(tutorial).toContain(step)
        expect(loops).toContain(step)
        expect(helpers).toContain(entry)
      }
    })

    it(`documents, demonstrates and indexes each Runtime method in ${lang}`, () => {
      useI18n.getState().setLang(lang)
      // The Workflow preset uses onText to receive messages and workflow for a single input.
      const inbox = new Set<string>(standardLoopsDescriptor.behaviors.map(b => b.id).filter(id => id !== 'workflow'))
      for (const slug of ['standard-loops', 'composable-helpers']) {
        const source = readDoc(slug)!
        const sections = docHeadings(source).filter(h => h.level === 3 && h.text.startsWith('loops.'))
        const methods = standardLoopsDescriptor.methods.filter(name => inbox.has(name) === (slug === 'standard-loops'))
        expect(sections.map(h => h.text).sort()).toEqual(methods.map(name => 'loops.' + name).sort())
        const examples = Array.from(source.matchAll(/^```ts\n([\s\S]*?)^```/gm), match => match[1]).join('\n')
        for (const { text, id } of sections) {
          expect(examples).toContain(text + '(')
          expect(searchDocs(text, 1)).toMatchObject([{ page: { slug }, anchor: id }])
        }
      }
    })
  }
})
