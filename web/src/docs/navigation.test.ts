import { describe, expect, it } from 'vitest'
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
      ['loops.chat', 'built-in-loops', 'loopschat'],
      ['loops.onText', 'built-in-loops', 'loopsontext'],
      ['loops.turn', 'built-in-loops', 'loopsturn'],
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
