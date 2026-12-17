// Sync contract files from the core runtime repository (SANDCLAVE_DIR or ../sandclave)
// into docs/ with normalized LF line endings, and deterministically generate
// web/src/script/{api,standardTools,standardLoops}.generated.ts.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { typescriptLanguage } from '@codemirror/lang-javascript'

function runtimeFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--runtime' && argv[i + 1]) return argv[i + 1]
    if (argv[i].startsWith('--runtime=')) return argv[i].slice('--runtime='.length)
  }
  return ''
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const studioRoot = path.resolve(scriptDir, '..', '..')
const runtimeRoot = path.resolve(studioRoot, runtimeFlag(process.argv.slice(2)) || process.env.SANDCLAVE_DIR || '../sandclave')

const PAIRS = [
  ['api/scenario-ops.json', 'web/src/script/scenario-ops.generated.json'],
  ['api/openapi/users.yaml', 'docs/openapi/users.yaml'],
  ['api/ts/af.d.ts', 'docs/ts/af.d.ts'],
  ['api/ts/standard_tools.d.ts', 'docs/ts/standard_tools.d.ts'],
  ['api/ts/standard_loops.d.ts', 'docs/ts/standard_loops.d.ts'],
]

for (const [srcRel, dstRel] of PAIRS) {
  const src = path.join(runtimeRoot, srcRel)
  const dst = path.join(studioRoot, dstRel)
  if (!fs.existsSync(src)) {
    console.error(`missing ${src}`)
    process.exit(1)
  }
  const text = fs.readFileSync(src, 'utf8').replace(/\r\n?/g, '\n')
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.writeFileSync(dst, text, 'utf8')
  console.log(`synced ${dstRel} <- ${src}`)
}

function readRuntimeRevision(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim() || 'unknown'
  } catch {
    return 'unknown'
  }
}

function cleanWhitespace(s) {
  return s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+,/g, ',').trim()
}

function parseJSDoc(afDts, nodeStart) {
  const before = afDts.slice(0, nodeStart)
  const trimmed = before.replace(/[ \t\n\r]+$/, '')
  if (!trimmed.endsWith('*/')) return { doc: '', effects: undefined }
  const open = trimmed.lastIndexOf('/**')
  if (open < 0) return { doc: '', effects: undefined }
  // Make sure only whitespace separates comment from declaration
  const between = before.slice(trimmed.length)
  if (/[^\s]/.test(between)) return { doc: '', effects: undefined }
  const raw = trimmed.slice(open + 3, -2)
  const lines = raw
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, '').trim())
    .filter(Boolean)

  const summaryLines = []
  const effects = {}
  for (const line of lines) {
    const tagMatch = line.match(/^@(capability|context|yields|units|failure|example)\s+(.+)$/)
    if (tagMatch) {
      let [, tag, val] = tagMatch
      val = val.trim()
      if (tag === 'capability') {
        const capId = val.split(/[\s(]/)[0]
        val = capId === 'shell-exec' ? 'shell.exec' : capId
      }
      effects[tag] = val
    } else if (!line.startsWith('@')) {
      summaryLines.push(line)
    }
  }
  const doc = summaryLines.join(' ').trim()
  return {
    doc,
    effects: Object.keys(effects).length > 0 ? effects : undefined,
  }
}

function formatMethodSignature(fullPath, methodText) {
  const normalized = cleanWhitespace(methodText.replace(/;$/, ''))
  // methodText starts with leafName<T>(...) : Ret or leafName(...): Ret
  const idx = normalized.indexOf('(')
  const ltIdx = normalized.indexOf('<')
  let suffix = normalized
  if (ltIdx >= 0 && (idx < 0 || ltIdx < idx)) {
    suffix = normalized.slice(ltIdx)
  } else if (idx >= 0) {
    suffix = normalized.slice(idx)
  }
  return `${fullPath}${suffix}`
}

function extractReturnType(sig) {
  // Find the top-level "): " after matching parens
  let depth = 0
  let inStr = ''
  for (let i = 0; i < sig.length; i++) {
    const ch = sig[i]
    if (inStr) {
      if (ch === '\\') { i++; continue }
      if (ch === inStr) inStr = ''
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue }
    if (ch === '(' || ch === '<' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '>' || ch === '}' || ch === ']') {
      depth--
      if (ch === ')' && depth === 0) {
        const rest = sig.slice(i + 1).trim()
        if (rest.startsWith(':')) return rest.slice(1).trim()
      }
    }
  }
  return undefined
}

function extractInterfaceFields(afDts, objNode) {
  const textOf = (n) => afDts.slice(n.from, n.to)
  const fields = []
  for (let ch = objNode.firstChild; ch; ch = ch.nextSibling) {
    if (ch.name === 'PropertyType') {
      const propName = ch.getChild('PropertyDefinition')
      const typeAnn = ch.getChild('TypeAnnotation')
      if (!propName) continue
      const rawProp = textOf(ch)
      const optional = rawProp.slice(propName.to - ch.from).trimStart().startsWith('?')
      const typeText = typeAnn ? cleanWhitespace(textOf(typeAnn).replace(/^:\s*/, '').replace(/;$/, '')) : 'unknown'
      const { doc } = parseJSDoc(afDts, ch.from)
      fields.push({
        name: textOf(propName),
        type: typeText,
        optional,
        ...(doc ? { doc } : {}),
      })
    } else if (ch.name === 'MethodType') {
      const propName = ch.getChild('PropertyDefinition')
      if (!propName) continue
      const { doc } = parseJSDoc(afDts, ch.from)
      fields.push({
        name: textOf(propName),
        type: cleanWhitespace(textOf(ch).replace(/;$/, '')),
        optional: false,
        ...(doc ? { doc } : {}),
      })
    }
  }
  return fields
}

function generateApiModule() {
  const afPath = path.join(studioRoot, 'docs/ts/af.d.ts')
  const afDts = fs.readFileSync(afPath, 'utf8').replace(/\r\n?/g, '\n')
  const sha256 = crypto.createHash('sha256').update(afDts).digest('hex')
  const revision = readRuntimeRevision(runtimeRoot)

  const tree = typescriptLanguage.parser.parse(afDts)
  const textOf = (n) => afDts.slice(n.from, n.to)

  const apiMap = new Map()
  const exportedTypes = new Set()
  const interfaces = {}

  const walkObjectType = (objNode, prefix) => {
    for (let ch = objNode.firstChild; ch; ch = ch.nextSibling) {
      if (ch.name === 'PropertyType') {
        const propName = ch.getChild('PropertyDefinition')
        const typeAnn = ch.getChild('TypeAnnotation')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        const nested = typeAnn?.getChild('ObjectType')
        const { doc, effects } = parseJSDoc(afDts, ch.from)
        if (nested) {
          apiMap.set(p, {
            path: p,
            kind: 'table',
            signature: p,
            ...(doc ? { doc } : {}),
            ...(effects ? { effects } : {}),
          })
          walkObjectType(nested, p)
        } else {
          const typeText = typeAnn ? cleanWhitespace(textOf(typeAnn).replace(/^:\s*/, '').replace(/;$/, '')) : 'unknown'
          apiMap.set(p, {
            path: p,
            kind: 'variable',
            signature: `${p}: ${typeText}`,
            returnType: typeText,
            ...(doc ? { doc } : {}),
            ...(effects ? { effects } : {}),
          })
        }
      } else if (ch.name === 'MethodType') {
        const propName = ch.getChild('PropertyDefinition')
        if (!propName) continue
        const p = prefix ? `${prefix}.${textOf(propName)}` : textOf(propName)
        const sig = formatMethodSignature(p, textOf(ch))
        const ret = extractReturnType(sig)
        const { doc, effects } = parseJSDoc(afDts, ch.from)
        const existing = apiMap.get(p)
        if (existing && existing.kind === 'function') {
          existing.overloads.push(sig)
          existing.signature = sig
          if (ret) existing.returnType = ret
          if (doc && !existing.doc) existing.doc = doc
          if (effects && !existing.effects) existing.effects = effects
        } else {
          apiMap.set(p, {
            path: p,
            kind: 'function',
            signature: sig,
            overloads: [sig],
            ...(ret ? { returnType: ret } : {}),
            ...(doc ? { doc } : {}),
            ...(effects ? { effects } : {}),
          })
        }
      }
    }
  }

  for (let ch = tree.topNode.firstChild; ch; ch = ch.nextSibling) {
    let decl = ch
    let isExport = false
    if (ch.name === 'ExportDeclaration') {
      isExport = true
      decl = ch.getChild('InterfaceDeclaration') ?? ch.getChild('TypeAliasDeclaration')
    }
    if (!decl) continue
    if (decl.name === 'InterfaceDeclaration' || decl.name === 'TypeAliasDeclaration') {
      const td = decl.getChild('TypeDefinition')
      if (td && isExport) {
        const typeName = textOf(td)
        exportedTypes.add(typeName)
        if (decl.name === 'InterfaceDeclaration') {
          const obj = decl.getChild('ObjectType')
          if (obj) {
            interfaces[typeName] = extractInterfaceFields(afDts, obj)
          }
        }
      }
      if (decl.name === 'InterfaceDeclaration' && td && textOf(td) === 'SandclaveGlobals') {
        const obj = decl.getChild('ObjectType')
        if (obj) walkObjectType(obj, '')
      }
    }
  }

  const sortedApi = Object.fromEntries([...apiMap.entries()].sort(([a], [b]) => a.localeCompare(b)))
  const sortedTypes = [...exportedTypes].sort((a, b) => a.localeCompare(b))
  const sortedInterfaces = Object.fromEntries(Object.entries(interfaces).sort(([a], [b]) => a.localeCompare(b)))

  const out = `// Code generated by web/scripts/docs-sync.mjs from docs/ts/af.d.ts. DO NOT EDIT.

export interface GeneratedApiEffects {
  capability?: string
  context?: string
  yields?: string
  units?: string
  failure?: string
  example?: string
}

export interface GeneratedApiEntry {
  path: string
  kind: 'table' | 'function' | 'variable'
  signature: string
  overloads?: string[]
  returnType?: string
  doc?: string
  effects?: GeneratedApiEffects
}

export interface GeneratedInterfaceField {
  name: string
  type: string
  optional: boolean
  doc?: string
}

export const AF_DTS_METADATA = ${JSON.stringify({ source: 'api/ts/af.d.ts', revision, sha256 }, null, 2)} as const

export const GENERATED_API: Record<string, GeneratedApiEntry> = ${JSON.stringify(sortedApi, null, 2)}

export const GENERATED_EXPORTED_TYPES: readonly string[] = ${JSON.stringify(sortedTypes, null, 2)}

export const GENERATED_INTERFACES: Record<string, readonly GeneratedInterfaceField[]> = ${JSON.stringify(sortedInterfaces, null, 2)}
`
  const outPath = path.join(studioRoot, 'web/src/script/api.generated.ts')
  fs.writeFileSync(outPath, out, 'utf8')
  console.log(`generated web/src/script/api.generated.ts (${Object.keys(sortedApi).length} ops, ${sortedTypes.length} types, sha256=${sha256.slice(0, 12)})`)
}

generateApiModule()

// Generate editor data from the same trusted library the Runtime embeds.
// Never evaluate a catalog or source fetched from a connected server.
const standardFile = name => fs.readFileSync(path.join(runtimeRoot, 'internal/standardtools', name), 'utf8').replace(/\r\n?/g, '\n')
const catalog = standardFile('catalog.json')
const factory = standardFile('factory.ts')
const digest = crypto.createHash('sha256').update(catalog + factory + standardFile('library.ts.tmpl')).digest('hex')
const generated = [
  '// Generated by docs-sync.mjs from Sandclave Runtime. Apache-2.0.',
  'export const standardToolsDigest = ' + JSON.stringify(digest),
  'export const standardCatalog = ' + catalog.trimEnd(),
  'export const factorySource = ' + JSON.stringify(factory),
  factory.replace('function makeStandardTool(', 'export function makeStandardTool('),
].join('\n')
fs.writeFileSync(path.join(studioRoot, 'web/src/script/standardTools.generated.ts'), generated)

// Generate standard loops module data from the same trusted library the Runtime embeds.
function generateStandardLoopsModule() {
  const loopFile = (name) =>
    fs.readFileSync(path.join(runtimeRoot, 'internal/standardloops', name), 'utf8').replace(/\r\n?/g, '\n')
  const library = loopFile('library.ts.tmpl')
  const chatBody = loopFile('chat_body.ts')
  const descriptorRaw = loopFile('descriptor.json')
  const dts = loopFile('standard_loops.d.ts')

  const combined = `${library}\n---\n${chatBody}\n---\n${descriptorRaw}\n---\n${dts}`
  const loopsDigest = crypto.createHash('sha256').update(combined).digest('hex')
  const descriptor = JSON.parse(descriptorRaw)
  // Keep completions and signature help in sync with the public loop contract.
  const members = Object.fromEntries([...dts.matchAll(/^    \/\*\*((?:(?!\*\/)[\s\S])*)\*\/\n    readonly (\w+): (.*);/gm)]
    .map(([, summary, name, signature]) => [name, { summary: summary.replace(/\n\s*\*?\s*/g, ' ').trim(), signature: signature.replaceAll('import("./af").', '') }]))
  for (const method of descriptor.methods) {
    if (!members[method]) throw new Error('Missing loop declaration for ' + method)
  }
  const loopOptions = {}
  typescriptLanguage.parser.parse(dts).iterate({
    enter({ node }) {
      if (node.name !== 'InterfaceDeclaration') return
      const id = node.getChild('TypeDefinition')
      const name = id && dts.slice(id.from, id.to)
      if (name !== 'LoopOptions' && name !== 'AssistantOptions') return
      loopOptions[name] = extractInterfaceFields(dts, node.getChild('ObjectType'))
        .map(({ name, type, doc }) => ({ name, type: type.replaceAll('import("./af").', ''), doc: doc ?? '' }))
    },
  })
  if (!loopOptions.LoopOptions || !loopOptions.AssistantOptions) throw new Error('Missing loop option declarations')
  const expandedChat = chatBody
    .replace(/\n+$/, '')
    .replaceAll('/*__LOOPS_BINDING__*/.turn(msg.text/*__LOOPS_OPTS_ARG__*/)', 'handler(msg)')
  const { behaviors, ...runtimeDescriptor } = descriptor
  const librarySource = library
    .replaceAll('/*DESCRIPTOR*/', JSON.stringify(runtimeDescriptor))
    .replaceAll('/*CHAT_BODY*/', expandedChat)

  const out = `// Generated by docs-sync.mjs from Sandclave Runtime. Apache-2.0.
// Do NOT hand-edit. Run \`make docs-sync\` from Studio root to regenerate.

export const standardLoopsDigest = ${JSON.stringify(loopsDigest)}

export const standardLoopsSpecifier = ${JSON.stringify(descriptor.specifier)}

export const standardLoopsDescriptor = ${JSON.stringify(descriptor, null, 2)} as const

export const standardLoopMembers = ${JSON.stringify(members, null, 2)} as const

export const standardLoopOptions = ${JSON.stringify(loopOptions, null, 2)} as const

export const standardLoopsChatBody = ${JSON.stringify(chatBody)}

export const standardLoopsLibrarySource = ${JSON.stringify(librarySource)}

export const standardLoopsDts = ${JSON.stringify(dts)}
`
  fs.writeFileSync(path.join(studioRoot, 'web/src/script/standardLoops.generated.ts'), out, 'utf8')
  console.log(`generated web/src/script/standardLoops.generated.ts (sha256=${loopsDigest.slice(0, 12)})`)
}

generateStandardLoopsModule()
