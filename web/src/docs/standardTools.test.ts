import { describe, expect, it } from 'vitest'
import { configure, groups, ids, presets, registration } from '@/script/standardTools'
import { standardCatalog } from '@/script/standardTools.generated'
import { sectionForMatch } from '@/screens/docs/helpers'
import { assetFor, docHeadingIDs, docHeadings, headingID, readDoc } from './library'

for (const lang of ['en', 'zh-Hans'] as const) {
  describe('standard tools guide ' + lang, () => {
    const source = readDoc('standard-tools', lang)!
    const anchors = docHeadingIDs('standard-tools', lang)
    const entries = new Map(source.split(/(?=^#{2,4} )/m).filter(section => section.startsWith('###')).map(section => {
      const id = section.split('`')[1]
      return [id, section]
    }))

    it('documents every registration and exact preset membership', () => {
      const names = [...ids, ...groups, ...presets.map(([name]) => 'preset.' + name)]
      expect([...entries.keys()].sort()).toEqual(names.sort())
      for (const name of names) {
        expect(entries.get(name)).toContain('tool.use("' + name + '");')
        expect(sectionForMatch(source, name, anchors)).toBe(headingID(name))
      }
      for (const [name, members] of presets) {
        const links = entries.get('preset.' + name)!.matchAll(/\[`([\w.]+)`\]/g)
        expect(Array.from(links, m => m[1])).toEqual(members)
      }
    })

    it('keeps groups, argument lists and sample calls aligned with the bundled catalog', () => {
      let group = ''
      for (const [id, section] of entries) {
        if (section.startsWith('### ')) {
          group = id
          continue
        }
        const key = ids.find(key => key === id)!
        const spec = standardCatalog.tools[key]
        expect(group).toBe(spec.group)
        expect(section).toContain(registration(key))
        expect(section).toContain('`' + spec.name + '`')
        expect(section).toContain('`' + spec.capability + '`')
        expect(section).toContain('`' + spec.effect + '`')
        expect(sectionForMatch(source, spec.name, anchors)).toBe(headingID(id))
        const required = new Set<string>(spec.params.required)
        const args = Object.keys(spec.params.properties).map(k => required.has(k) ? k : k + '?')
        if (args.length) expect(section).toContain('`' + args.join(', ') + '`')
        const example = section.match(/`(\{.*\})`/)?.[1]
        expect(example, id).toBeDefined()
        expect(() => configure(key, {}).handler(JSON.parse(example!)), id).not.toThrow()
      }
    })

    it('resolves every guide link in the offline viewer', () => {
      const targets = new Map<string, Set<string>>()
      for (const [, href] of source.matchAll(/\]\(([^)]+)\)/g)) {
        if (assetFor(href)) continue
        const [file, anchor] = href.split('#')
        const slug = file.replace(/\.md$/, '') || 'standard-tools'
        const page = readDoc(slug, 'en')
        expect(page, href).toBeDefined()
        if (!targets.has(slug)) targets.set(slug, new Set(docHeadings(page!).map(h => h.id)))
        if (anchor) expect(targets.get(slug), href).toContain(anchor)
      }
    })
  })
}
