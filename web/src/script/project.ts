import { t as i18n } from '@/i18n'
import { SeverityError, type Diagnostic } from './token'

export interface ImportedSymbol {
  name: string
  kind: 'function' | 'variable' | 'class' | 'type'
  detail: string
  fromFile: string
}

export interface BundleImportInfo {
  diagnostics: Diagnostic[]
  importedSymbols: ImportedSymbol[]
}

const AF_IMPORT_RE = /^[ \t]*\/\/[ \t]*af-import:[ \t]*(\S+)[ \t]*$/
const ES_IMPORT_RE =
  /^[ \t]*import[ \t]+(?:(type)[ \t]+)?(?:(\*)[ \t]+as[ \t]+([A-Za-z_$][\w$]*)[ \t]+from[ \t]+|(\{[^}]*\})[ \t]+from[ \t]+|([A-Za-z_$][\w$]*)[ \t]+from[ \t]+)?['"]([^'"]+)['"][ \t]*;?[ \t]*$/

function isRelative(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../')
}

function cleanPosix(p: string): string {
  const parts = p.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length === 0 || out[out.length - 1] === '..') out.push('..')
      else out.pop()
    } else {
      out.push(part)
    }
  }
  return out.join('/')
}

function dirnamePosix(p: string): string {
  const idx = p.lastIndexOf('/')
  return idx < 0 ? '' : p.slice(0, idx)
}

export function resolveRelativeImport(
  fromFile: string,
  spec: string,
  bundleFiles: Record<string, string>,
): { target?: string; escaped?: boolean } {
  const base = dirnamePosix(fromFile)
  const joined = cleanPosix(base ? `${base}/${spec}` : spec)
  if (joined === '..' || joined.startsWith('../')) {
    return { escaped: true }
  }
  const candidates = [
    joined,
    `${joined}.ts`,
    `${joined}.js`,
    `${joined}/index.ts`,
    `${joined}/index.js`,
  ]
  for (const c of candidates) {
    if (c in bundleFiles) return { target: c }
  }
  return {}
}

interface ParsedImportLine {
  spec: string
  aliases: { orig: string; alias: string }[]
  line: number
  col: number
  endCol: number
}

export function parseImportLines(source: string): ParsedImportLine[] {
  const lines = source.split('\n')
  const out: ParsedImportLine[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const afm = AF_IMPORT_RE.exec(line)
    if (afm) {
      const spec = afm[1].trim()
      const col = Math.max(0, line.indexOf(spec))
      out.push({ spec, aliases: [], line: i, col, endCol: col + spec.length })
      continue
    }
    const esm = ES_IMPORT_RE.exec(line)
    if (esm) {
      const spec = esm[6].trim()
      const col = Math.max(0, line.lastIndexOf(spec))
      const aliases: { orig: string; alias: string }[] = []
      const named = esm[4]
      if (named) {
        const inner = named.slice(1, -1)
        for (const part of inner.split(',')) {
          const p = part.trim().replace(/^type\s+/, '')
          if (!p) continue
          const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(p)
          if (asMatch) {
            aliases.push({ orig: asMatch[1], alias: asMatch[2] })
          }
        }
      }
      out.push({ spec, aliases, line: i, col, endCol: col + spec.length })
    }
  }
  return out
}

const DECL_PATTERNS: { re: RegExp; kind: ImportedSymbol['kind'] }[] = [
  { re: /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(\([^)]*\)(?:\s*:\s*[^\{;]+)?)/, kind: 'function' },
  { re: /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
  { re: /^(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/, kind: 'type' },
  { re: /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:\s*([^=;]+))?/, kind: 'variable' },
]

export function extractTopLevelSymbols(file: string, source: string): ImportedSymbol[] {
  const out: ImportedSymbol[] = []
  const seen = new Set<string>()
  let depth = 0
  const lines = source.split('\n')
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (depth === 0 && trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('*')) {
      for (const { re, kind } of DECL_PATTERNS) {
        const m = re.exec(trimmed)
        if (m) {
          const name = m[1]
          if (!seen.has(name)) {
            seen.add(name)
            let detail = `${kind} ${name}`
            if (kind === 'function' && m[2]) detail = `function ${name}${m[2].trim()}`
            else if (kind === 'variable' && m[2]) detail = `${name}: ${m[2].trim()}`
            out.push({ name, kind, detail, fromFile: file })
          }
          break
        }
      }
    }
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i]
      if (ch === '{') depth++
      else if (ch === '}' && depth > 0) depth--
    }
  }
  return out
}

export function analyzeBundleImports(
  source: string,
  activeFile: string,
  bundleFiles: Record<string, string>,
): BundleImportInfo {
  const diagnostics: Diagnostic[] = []
  const importedSymbols: ImportedSymbol[] = []
  const seenSym = new Set<string>()
  const visited = new Set<string>()

  const directImports = parseImportLines(source)
  const checkCyclesFrom = (file: string, stack: string[]): boolean => {
    if (stack.includes(file)) return true
    if (visited.has(file)) return false
    visited.add(file)
    const content = bundleFiles[file]
    if (content === undefined) return false
    const imports = parseImportLines(content)
    for (const imp of imports) {
      if (!isRelative(imp.spec)) continue
      const res = resolveRelativeImport(file, imp.spec, bundleFiles)
      if (res.target && checkCyclesFrom(res.target, [...stack, file])) {
        return true
      }
    }
    for (const sym of extractTopLevelSymbols(file, content)) {
      if (!seenSym.has(sym.name)) {
        seenSym.add(sym.name)
        importedSymbols.push(sym)
      }
    }
    return false
  }

  for (const imp of directImports) {
    if (!isRelative(imp.spec)) continue
    const res = resolveRelativeImport(activeFile, imp.spec, bundleFiles)
    if (res.escaped) {
      diagnostics.push({
        line: imp.line,
        col: imp.col,
        endLine: imp.line,
        endCol: imp.endCol,
        severity: SeverityError,
        code: 'import.escape',
        message: i18n('script.diag.importEscape', { spec: imp.spec }),
      })
      continue
    }
    if (!res.target) {
      diagnostics.push({
        line: imp.line,
        col: imp.col,
        endLine: imp.line,
        endCol: imp.endCol,
        severity: SeverityError,
        code: 'import.notFound',
        message: i18n('script.diag.importNotFound', { spec: imp.spec }),
      })
      continue
    }
    if (checkCyclesFrom(res.target, [activeFile])) {
      diagnostics.push({
        line: imp.line,
        col: imp.col,
        endLine: imp.line,
        endCol: imp.endCol,
        severity: SeverityError,
        code: 'import.cycle',
        message: i18n('script.diag.importCycle', { spec: imp.spec }),
      })
    }
    for (const al of imp.aliases) {
      const baseSym = importedSymbols.find((s) => s.name === al.orig)
      if (baseSym && !seenSym.has(al.alias)) {
        seenSym.add(al.alias)
        importedSymbols.push({ ...baseSym, name: al.alias })
      }
    }
  }

  return { diagnostics, importedSymbols }
}

export function relativeImportCandidates(
  activeFile: string,
  bundleFiles: Record<string, string>,
): { spec: string; file: string }[] {
  const fromDir = dirnamePosix(activeFile)
  const fromParts = fromDir ? fromDir.split('/') : []
  const out: { spec: string; file: string }[] = []
  for (const file of Object.keys(bundleFiles).sort()) {
    if (file === activeFile) continue
    const targetParts = file.split('/')
    let common = 0
    while (
      common < fromParts.length &&
      common < targetParts.length - 1 &&
      fromParts[common] === targetParts[common]
    ) {
      common++
    }
    const ups = fromParts.length - common
    const prefix = ups === 0 ? './' : '../'.repeat(ups)
    const rel = prefix + targetParts.slice(common).join('/')
    const stripped = rel.replace(/\.(ts|js)$/, '')
    out.push({ spec: stripped, file })
  }
  return out
}
