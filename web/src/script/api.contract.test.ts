import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { describe, expect, it } from 'vitest'
import afDts from '../../../docs/ts/af.d.ts?raw'
import { TS_TYPE_WORDS } from './analysis'
import { AF_DTS_METADATA, API_META, lookup, preludeEntries } from './api'

const SUPPORT_HOOKS = new Set([
  'token_budget',
  'memory_routing_table',
  'memory_recall_handler',
  'memory_semantic_recall_handler',
])

function parseAfDts(): {
  globalPaths: Map<string, 'table' | 'function' | 'variable'>
  exportedTypes: Set<string>
} {
  const tree = typescriptLanguage.parser.parse(afDts)
  const textOf = (n: SyntaxNode) => afDts.slice(n.from, n.to)
  const globalPaths = new Map<string, 'table' | 'function' | 'variable'>()
  const exportedTypes = new Set<string>()

  const walkObjectType = (objNode: SyntaxNode, prefix: string) => {
    for (let ch = objNode.firstChild; ch; ch = ch.nextSibling) {
      if (ch.name === 'PropertyType') {
        const propName = ch.getChild('PropertyDefinition')
        const typeAnn = ch.getChild('TypeAnnotation')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        const nested = typeAnn?.getChild('ObjectType')
        if (nested) {
          globalPaths.set(p, 'table')
          walkObjectType(nested, p)
        } else {
          globalPaths.set(p, 'variable')
        }
      } else if (ch.name === 'MethodType') {
        const propName = ch.getChild('PropertyDefinition')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        globalPaths.set(p, 'function')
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
      if (td && isExport) exportedTypes.add(textOf(td))
      if (decl.name === 'InterfaceDeclaration' && td && textOf(td) === 'SandclaveGlobals') {
        const obj = decl.getChild('ObjectType')
        if (obj) walkObjectType(obj, '')
      }
    }
  }

  return { globalPaths, exportedTypes }
}

describe('af.d.ts contract', () => {
  const { globalPaths, exportedTypes } = parseAfDts()
  const apiByPath = new Map(preludeEntries.map((e) => [e.path, e]))

  it('includes every SandclaveGlobals entry from docs/ts/af.d.ts with matching kind', () => {
    const missing: string[] = []
    const mismatched: string[] = []
    for (const [path, kind] of globalPaths.entries()) {
      const entry = apiByPath.get(path)
      if (!entry) {
        missing.push(`${path} (${kind})`)
      } else if (entry.kind !== kind) {
        mismatched.push(`${path}: af.d.ts=${kind} vs api.ts=${entry.kind}`)
      }
    }
    expect(missing).toEqual([])
    expect(mismatched).toEqual([])
  })

  it('has no undocumented entries outside support chunk hooks', () => {
    const extra: string[] = []
    for (const entry of preludeEntries) {
      if (!SUPPORT_HOOKS.has(entry.path) && !globalPaths.has(entry.path)) {
        extra.push(entry.path)
      }
    }
    expect(extra).toEqual([])
  })

  it('recognizes every exported interface and type alias from docs/ts/af.d.ts in TS_TYPE_WORDS', () => {
    const missing = [...exportedTypes].filter((name) => !TS_TYPE_WORDS.has(name)).sort()
    expect(missing).toEqual([])
  })

  it('matches docs/ts/af.d.ts sha256, preserves overloads, and has no orphaned API_META keys', async () => {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(afDts.replace(/\r\n?/g, '\n')))
    const actualSha = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
    expect(AF_DTS_METADATA.sha256).toBe(actualSha)

    const orphaned = Object.keys(API_META).filter((k) => !globalPaths.has(k))
    expect(orphaned).toEqual([])

    expect(lookup('os.date')?.overloads?.length).toBeGreaterThanOrEqual(5)
    expect(lookup('tool.def')?.overloads?.length).toBeGreaterThanOrEqual(2)
    expect(lookup('agent.config')?.signature).toBe('agent.config(): AgentConfig')
    expect(lookup('session.send')?.returnType).toBe('void')
    expect(lookup('shell.run')?.capability).toBe('shell.exec')
  })
})
