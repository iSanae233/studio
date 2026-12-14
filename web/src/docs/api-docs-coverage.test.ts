import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { describe, expect, it } from 'vitest'
import afDts from '../../../docs/ts/af.d.ts?raw'
import opsDoc from '../../../docs/ops-reference.md?raw'
import typesDoc from '../../../docs/types-reference.md?raw'
import typesDocZh from '../../../docs/zh-Hans/types-reference.md?raw'
import { docHeadings, headingID } from './library'

const SUPPORT_HOOKS = [
  'token_budget',
  'memory_routing_table',
  'memory_recall_handler',
  'memory_semantic_recall_handler',
]

const ROUTER_OPS = [
  'router.state.get',
  'router.state.set',
  'router.state.delete',
  'router.state.list',
  'router: session.inbox & deliver',
]

function parseAfDts(): { ops: string[]; exportedTypes: string[]; interfaceFields: Map<string, string[]> } {
  const tree = typescriptLanguage.parser.parse(afDts)
  const textOf = (n: SyntaxNode) => afDts.slice(n.from, n.to)
  const ops: string[] = []
  const seenOps = new Set<string>()
  const exportedTypes: string[] = []
  const interfaceFields = new Map<string, string[]>()

  const walkObjectType = (objNode: SyntaxNode, prefix: string) => {
    for (let ch = objNode.firstChild; ch; ch = ch.nextSibling) {
      if (ch.name === 'PropertyType') {
        const propName = ch.getChild('PropertyDefinition')
        const typeAnn = ch.getChild('TypeAnnotation')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        const nested = typeAnn?.getChild('ObjectType')
        if (nested) {
          walkObjectType(nested, p)
        } else if (!seenOps.has(p)) {
          seenOps.add(p)
          ops.push(p)
        }
      } else if (ch.name === 'MethodType') {
        const propName = ch.getChild('PropertyDefinition')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        if (!seenOps.has(p)) {
          seenOps.add(p)
          ops.push(p)
        }
      }
    }
  }

  for (let ch = tree.topNode.firstChild; ch; ch = ch.nextSibling) {
    let decl: SyntaxNode | null = ch
    let isExport = false
    if (ch.name === 'ExportDeclaration') {
      isExport = true
      decl = ch.getChild('InterfaceDeclaration') ?? ch.getChild('TypeAliasDeclaration')
    }
    if (!decl) continue
    if (decl.name === 'InterfaceDeclaration' || decl.name === 'TypeAliasDeclaration') {
      const td = decl.getChild('TypeDefinition')
      const name = td ? textOf(td) : ''
      if (name && isExport) exportedTypes.push(name)
      if (decl.name === 'InterfaceDeclaration' && name) {
        const obj = decl.getChild('ObjectType')
        if (name === 'SandclaveGlobals') {
          if (obj) walkObjectType(obj, '')
        }
        if (isExport && obj) {
          const fields: string[] = []
          for (let m = obj.firstChild; m; m = m.nextSibling) {
            if (m.name === 'PropertyType' || m.name === 'MethodType') {
              const propName = m.getChild('PropertyDefinition')
              if (propName) fields.push(textOf(propName))
            }
          }
          interfaceFields.set(name, fields)
        }
      }
    }
  }

  return { ops, exportedTypes, interfaceFields }
}

interface Section {
  title: string
  proseLines: string[]
  tsBlocks: string[]
}

function parseH3Sections(md: string): Map<string, Section> {
  const sections = new Map<string, Section>()
  let current: Section | null = null
  let inFence = false
  let fence = ''
  let fenceLang = ''
  let fenceLines: string[] = []

  for (const line of md.split('\n')) {
    const m = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line)
    if (inFence) {
      if (m && m[2][0] === fence[0] && m[2].length >= fence.length && m[3].trim() === '') {
        if (current && (fenceLang === 'ts' || fenceLang === 'typescript')) {
          current.tsBlocks.push(fenceLines.join('\n'))
        }
        inFence = false
      } else {
        fenceLines.push(line)
      }
      continue
    }
    if (m) {
      inFence = true
      fence = m[2]
      fenceLang = m[3].trim().toLowerCase()
      fenceLines = []
      continue
    }
    const h2 = /^##\s+/.exec(line)
    if (h2) {
      current = null
      continue
    }
    const h3 = /^###\s+(.+?)\s*$/.exec(line)
    if (h3) {
      const title = h3[1].replace(/`/g, '').trim()
      current = { title, proseLines: [], tsBlocks: [] }
      sections.set(title, current)
      continue
    }
    if (current && line.trim() !== '') {
      current.proseLines.push(line.trim())
    }
  }
  return sections
}

function extractTsBlocks(md: string): string[] {
  const blocks: string[] = []
  let inFence = false
  let fence = ''
  let fenceLang = ''
  let lines: string[] = []
  for (const line of md.split('\n')) {
    const m = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line)
    if (inFence) {
      if (m && m[2][0] === fence[0] && m[2].length >= fence.length && m[3].trim() === '') {
        if (fenceLang === 'ts' || fenceLang === 'typescript') blocks.push(lines.join('\n'))
        inFence = false
      } else {
        lines.push(line)
      }
      continue
    }
    if (m) {
      inFence = true
      fence = m[2]
      fenceLang = m[3].trim().toLowerCase()
      lines = []
    }
  }
  return blocks
}

describe('API docs coverage & validity', () => {
  const { ops, exportedTypes, interfaceFields } = parseAfDts()
  const opsSections = parseH3Sections(opsDoc)
  const typeSections = parseH3Sections(typesDoc)
  const typeSectionsZh = parseH3Sections(typesDocZh)

  it('documents every op, router helper, and support chunk hook with prose and a ts example', () => {
    const expectedOps = [...ops, ...ROUTER_OPS, ...SUPPORT_HOOKS]
    const missing: string[] = []
    const incomplete: string[] = []
    for (const op of expectedOps) {
      const sec = opsSections.get(op)
      if (!sec) {
        missing.push(op)
        continue
      }
      if (sec.proseLines.length === 0 || sec.tsBlocks.length === 0) {
        incomplete.push(`${op} (prose=${sec.proseLines.length}, ts=${sec.tsBlocks.length})`)
      }
    }
    expect({ missing, incomplete }).toEqual({ missing: [], incomplete: [] })
  })

  it('documents every exported interface and type alias from af.d.ts with prose and a ts example', () => {
    const missing: string[] = []
    const incomplete: string[] = []
    for (const ty of exportedTypes) {
      const sec = typeSections.get(ty)
      if (!sec) {
        missing.push(ty)
        continue
      }
      if (sec.proseLines.length === 0 || sec.tsBlocks.length === 0) {
        incomplete.push(`${ty} (prose=${sec.proseLines.length}, ts=${sec.tsBlocks.length})`)
      }
    }
    expect({ missing, incomplete }).toEqual({ missing: [], incomplete: [] })
  })

  it('documents every exported interface field in a Markdown table in EN and zh-Hans types-reference.md', () => {
    const missingTables: string[] = []
    const missingFields: string[] = []
    for (const [docLabel, sections] of [
      ['types-reference.md', typeSections],
      ['zh-Hans/types-reference.md', typeSectionsZh],
    ] as const) {
      for (const [iface, fields] of interfaceFields) {
        const sec = sections.get(iface)
        if (!sec) {
          missingTables.push(`${docLabel}: ${iface} (missing section)`)
          continue
        }
        const prose = sec.proseLines.join('\n')
        const hasTable = sec.proseLines.some((line) => line.trimStart().startsWith('|'))
        if (!hasTable) {
          missingTables.push(`${docLabel}: ${iface}`)
        }
        for (const f of fields) {
          if (!prose.includes('`' + f + '`')) {
            missingFields.push(`${docLabel}: ${iface}.${f}`)
          }
        }
      }
    }
    expect({ missingTables, missingFields }).toEqual({ missingTables: [], missingFields: [] })
  })

  it('has unique heading IDs in ops-reference.md and types-reference.md', () => {
    for (const [name, doc] of [
      ['ops-reference.md', opsDoc],
      ['types-reference.md', typesDoc],
    ] as const) {
      const seen = new Set<string>()
      const dups: string[] = []
      for (const h of docHeadings(doc)) {
        if (seen.has(h.id)) dups.push(`${h.text} (#${h.id})`)
        seen.add(h.id)
      }
      expect(dups, name).toEqual([])
    }
  })

  it('resolves every cross-link between ops-reference.md and types-reference.md', () => {
    const opsIDs = new Set(docHeadings(opsDoc).map((h) => h.id))
    const typeIDs = new Set(docHeadings(typesDoc).map((h) => h.id))
    const broken: string[] = []
    for (const [srcName, srcDoc] of [
      ['ops-reference.md', opsDoc],
      ['types-reference.md', typesDoc],
    ] as const) {
      for (const m of srcDoc.matchAll(/\]\((ops-reference\.md|types-reference\.md)#([^)\s]+)\)/g)) {
        const targetFile = m[1]
        const rawAnchor = m[2]
        const targetSet = targetFile === 'ops-reference.md' ? opsIDs : typeIDs
        if (!targetSet.has(rawAnchor) && !targetSet.has(headingID(rawAnchor))) {
          broken.push(`${srcName} -> ${targetFile}#${rawAnchor}`)
        }
      }
    }
    expect(broken).toEqual([])
  })

  it('parses every TypeScript example without syntax errors or async/await', () => {
    const errors: string[] = []
    for (const [name, doc] of [
      ['ops-reference.md', opsDoc],
      ['types-reference.md', typesDoc],
    ] as const) {
      extractTsBlocks(doc).forEach((code, idx) => {
        if (/\b(?:async|await)\b/.test(code)) {
          errors.push(`${name} block #${idx + 1}: uses async/await`)
        }
        const tree = typescriptLanguage.parser.parse(code)
        let bad = false
        tree.iterate({
          enter(node) {
            if (node.type.isError) bad = true
          },
        })
        if (bad) errors.push(`${name} block #${idx + 1}: syntax error`)
      })
    }
    expect(errors).toEqual([])
  })
})
