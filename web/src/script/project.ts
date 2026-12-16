import { t as i18n } from '@/i18n'
import { lex } from './lexer'
import { RuneText, SeverityError, type Diagnostic, type Token } from './token'

export interface ImportedSymbol {
  name: string
  kind: 'function' | 'variable' | 'class' | 'type'
  detail: string
  fromFile: string
}

export interface BundleImportInfo {
  diagnostics: Diagnostic[]
  importedSymbols: ImportedSymbol[]
  siblingSymbols: ImportedSymbol[]
  hasUnresolvedExternalImport: boolean
}

export interface ImportBinding {
  orig: string
  local: string
  isType: boolean
  kind: 'named' | 'default' | 'namespace'
}

export interface ParsedImport {
  spec: string
  isTypeOnly: boolean
  bindings: ImportBinding[]
  aliases: { orig: string; alias: string }[]
  line: number
  col: number
  endCol: number
}

const AF_IMPORT_RE = /^[ \t]*\/\/[ \t]*af-import:[ \t]*(\S+)[ \t]*$/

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
    `${joined}.tsx`,
    `${joined}.js`,
    `${joined}.mjs`,
    `${joined}.mts`,
    `${joined}/index.ts`,
    `${joined}/index.js`,
  ]
  for (const c of candidates) {
    if (c in bundleFiles) return { target: c }
  }
  return {}
}

function unquoteStringLit(lit: string): string {
  if (lit.length >= 2 && (lit[0] === "'" || lit[0] === '"')) {
    return lit.slice(1, -1)
  }
  return lit
}

function isScriptFilePath(name: string): boolean {
  if (name.endsWith('.d.ts')) return false
  return name.endsWith('.ts') || name.endsWith('.tsx') || name.endsWith('.js') || name.endsWith('.mjs') || name.endsWith('.mts')
}

export function parseImports(source: string): ParsedImport[] {
  const out: ParsedImport[] = []
  const lines = source.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const afm = AF_IMPORT_RE.exec(lines[i])
    if (afm) {
      const spec = afm[1].trim()
      const col = Math.max(0, lines[i].indexOf(spec))
      out.push({
        spec,
        isTypeOnly: false,
        bindings: [],
        aliases: [],
        line: i,
        col,
        endCol: col + spec.length,
      })
    }
  }

  const { tokens: toks } = lex(new RuneText(source))
  let depth = 0
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.kind === 'eof') break
    if (t.lit === '{') {
      depth++
      continue
    }
    if (t.lit === '}') {
      if (depth > 0) depth--
      continue
    }
    if (depth !== 0 || t.kind !== 'keyword' || t.lit !== 'import') continue
    const nxt = toks[i + 1]
    if (!nxt || nxt.kind === 'eof' || nxt.lit === '(' || nxt.lit === '.') continue

    // Bare side-effect import: `import './foo'`
    if (nxt.kind === 'string') {
      const spec = unquoteStringLit(nxt.lit).trim()
      out.push({
        spec,
        isTypeOnly: false,
        bindings: [],
        aliases: [],
        line: nxt.line,
        col: nxt.col + 1,
        endCol: Math.max(nxt.col + 1, nxt.endCol - 1),
      })
      i++
      continue
    }

    let j = i + 1
    let isTypeOnly = false
    if (toks[j]?.kind === 'name' && toks[j].lit === 'type') {
      isTypeOnly = true
      j++
    }

    const bindings: ImportBinding[] = []
    const aliases: { orig: string; alias: string }[] = []

    // Parse clause up to `from` keyword/name followed by string literal.
    let fromIdx = -1
    let braceDepth = 0
    for (let k = j; k < toks.length; k++) {
      const kt = toks[k]
      if (kt.kind === 'eof') break
      if (kt.lit === '{') braceDepth++
      else if (kt.lit === '}') braceDepth = Math.max(0, braceDepth - 1)
      else if (braceDepth === 0 && kt.kind === 'name' && kt.lit === 'from' && toks[k + 1]?.kind === 'string') {
        fromIdx = k
        break
      } else if (braceDepth === 0 && kt.lit === ';') {
        break
      }
    }
    if (fromIdx < 0) continue

    const specTok = toks[fromIdx + 1]
    const spec = unquoteStringLit(specTok.lit).trim()

    let p = j
    while (p < fromIdx) {
      const pt = toks[p]
      if (pt.lit === ',' || pt.lit === ' ') {
        p++
        continue
      }
      if (pt.lit === '*') {
        if (toks[p + 1]?.kind === 'name' && toks[p + 1].lit === 'as' && toks[p + 2]?.kind === 'name') {
          const nsName = toks[p + 2].lit
          bindings.push({ orig: '*', local: nsName, isType: isTypeOnly, kind: 'namespace' })
          p += 3
          continue
        }
        p++
        continue
      }
      if (pt.lit === '{') {
        let q = p + 1
        while (q < fromIdx && toks[q].lit !== '}') {
          if (toks[q].lit === ',') {
            q++
            continue
          }
          let specIsType = isTypeOnly
          if (toks[q].kind === 'name' && toks[q].lit === 'type' && toks[q + 1]?.kind === 'name' && toks[q + 1].lit !== 'as') {
            specIsType = true
            q++
          }
          if (toks[q].kind === 'name' || toks[q].kind === 'keyword') {
            const orig = toks[q].lit
            let local = orig
            if (toks[q + 1]?.kind === 'name' && toks[q + 1].lit === 'as' && (toks[q + 2]?.kind === 'name' || toks[q + 2]?.kind === 'keyword')) {
              local = toks[q + 2].lit
              q += 3
            } else {
              q++
            }
            bindings.push({ orig, local, isType: specIsType, kind: 'named' })
            if (orig !== local) aliases.push({ orig, alias: local })
            continue
          }
          q++
        }
        p = q + 1
        continue
      }
      if (pt.kind === 'name') {
        bindings.push({ orig: 'default', local: pt.lit, isType: isTypeOnly, kind: 'default' })
        p++
        continue
      }
      p++
    }

    out.push({
      spec,
      isTypeOnly,
      bindings,
      aliases,
      line: specTok.line,
      col: specTok.col + 1,
      endCol: Math.max(specTok.col + 1, specTok.endCol - 1),
    })
    i = fromIdx + 1
  }

  return out
}

export function parseImportLines(source: string): ParsedImport[] {
  return parseImports(source)
}

function skipBalanced(toks: Token[], openIdx: number, openLit: string, closeLit: string): number {
  let depth = 0
  for (let i = openIdx; i < toks.length; i++) {
    const lit = toks[i].lit
    if (lit === openLit) depth++
    else if (lit === closeLit) {
      depth--
      if (depth === 0) return i
    }
  }
  return toks.length - 1
}

function closeAngleDelta(lit: string): number {
  if (lit === '>') return 1
  if (lit === '>>') return 2
  if (lit === '>>>') return 3
  return 0
}

function skipTypeParams(toks: Token[], openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < toks.length; i++) {
    const lit = toks[i].lit
    if (lit === '<') depth++
    else if (closeAngleDelta(lit) > 0) {
      depth = Math.max(0, depth - closeAngleDelta(lit))
      if (depth === 0) return i + 1
    } else if (lit === '{' || lit === ';' || lit === '(') {
      return openIdx
    }
  }
  return openIdx
}

function formatSliceSingleLine(text: RuneText, start: number, end: number): string {
  return text.slice(start, end).replace(/\s+/g, ' ').trim()
}

function initLooksLikeFunction(toks: Token[], eqIdx: number): boolean {
  let k = eqIdx + 1
  if (toks[k]?.kind === 'name' && toks[k].lit === 'async') k++
  if (toks[k]?.kind === 'keyword' && toks[k].lit === 'function') return true
  if (toks[k]?.kind === 'name' && toks[k + 1]?.lit === '=>') return true
  if (toks[k]?.lit === '<') k = skipTypeParams(toks, k)
  if (toks[k]?.lit === '(') {
    const closeParen = skipBalanced(toks, k, '(', ')')
    let after = closeParen + 1
    if (toks[after]?.lit === ':') {
      let pDepth = 0
      let bDepth = 0
      let aDepth = 0
      after++
      while (after < toks.length) {
        const t = toks[after]
        if (t.kind === 'eof') break
        if (pDepth === 0 && bDepth === 0 && aDepth === 0 && (t.lit === '=>' || t.lit === ';' || t.lit === '=')) break
        if (t.lit === '(') pDepth++
        else if (t.lit === ')') pDepth = Math.max(0, pDepth - 1)
        else if (t.lit === '{') bDepth++
        else if (t.lit === '}') bDepth = Math.max(0, bDepth - 1)
        else if (t.lit === '<') aDepth++
        else if (closeAngleDelta(t.lit) > 0) aDepth = Math.max(0, aDepth - closeAngleDelta(t.lit))
        after++
      }
    }
    if (toks[after]?.lit === '=>') return true
  }
  return false
}

export function extractTopLevelSymbols(file: string, source: string): ImportedSymbol[] {
  const out: ImportedSymbol[] = []
  const byName = new Map<string, ImportedSymbol>()
  const addSym = (sym: ImportedSymbol) => {
    if (!sym.name || byName.has(sym.name)) return
    byName.set(sym.name, sym)
    out.push(sym)
  }

  const text = new RuneText(source)
  const { tokens: toks } = lex(text)
  let depth = 0

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.kind === 'eof') break
    if (t.lit === '{') {
      depth++
      continue
    }
    if (t.lit === '}') {
      if (depth > 0) depth--
      continue
    }
    if (depth !== 0) continue

    // Skip `import ...` statements at top level.
    if (t.kind === 'keyword' && t.lit === 'import' && toks[i + 1]?.lit !== '(' && toks[i + 1]?.lit !== '.') {
      let bDepth = 0
      let j = i + 1
      while (j < toks.length) {
        const jt = toks[j]
        if (jt.kind === 'eof') break
        if (jt.lit === '{') bDepth++
        else if (jt.lit === '}') bDepth = Math.max(0, bDepth - 1)
        else if (bDepth === 0 && jt.kind === 'string') {
          i = toks[j + 1]?.lit === ';' ? j + 1 : j
          break
        }
        j++
      }
      continue
    }

    let j = i
    let sawExport = false
    if (toks[j].kind === 'keyword' && toks[j].lit === 'export') {
      sawExport = true
      j++
      if (toks[j]?.kind === 'keyword' && toks[j].lit === 'default') j++
    }
    const cur = toks[j]
    if (!cur || cur.kind === 'eof') continue

    // `export [type] { a, b as c }` (without `from '...'`)
    const isTypeExport = sawExport && cur.kind === 'name' && cur.lit === 'type' && toks[j + 1]?.lit === '{'
    const exportBraceIdx = isTypeExport ? j + 1 : j
    if (sawExport && toks[exportBraceIdx]?.lit === '{') {
      const closeIdx = skipBalanced(toks, exportBraceIdx, '{', '}')
      const after = toks[closeIdx + 1]
      if (!(after?.kind === 'name' && after.lit === 'from')) {
        let k = exportBraceIdx + 1
        while (k < closeIdx) {
          if (toks[k].lit === ',') {
            k++
            continue
          }
          if (toks[k].kind === 'name' || toks[k].kind === 'keyword') {
            const localName = toks[k].lit
            let expName = localName
            if (toks[k + 1]?.kind === 'name' && toks[k + 1].lit === 'as' && (toks[k + 2]?.kind === 'name' || toks[k + 2]?.kind === 'keyword')) {
              expName = toks[k + 2].lit
              k += 3
            } else {
              k++
            }
            const existing = byName.get(localName)
            addSym(
              existing
                ? { ...existing, name: expName }
                : {
                    name: expName,
                    kind: isTypeExport ? 'type' : 'variable',
                    detail: isTypeExport ? `type ${expName}` : `export ${expName}`,
                    fromFile: file,
                  },
            )
            continue
          }
          k++
        }
      }
      i = closeIdx
      continue
    }

    // `[export] [default] [async] function [*] name(...)`
    let fnIdx = j
    if (toks[fnIdx]?.kind === 'name' && toks[fnIdx].lit === 'async') fnIdx++
    if (toks[fnIdx]?.kind === 'keyword' && toks[fnIdx].lit === 'function') {
      let nameIdx = fnIdx + 1
      if (toks[nameIdx]?.lit === '*') nameIdx++
      const nameTok = toks[nameIdx]
      if (nameTok?.kind === 'name') {
        let sigStartIdx = nameIdx + 1
        if (toks[sigStartIdx]?.lit === '<') sigStartIdx = skipTypeParams(toks, sigStartIdx)
        let detail = `function ${nameTok.lit}`
        if (toks[sigStartIdx]?.lit === '(') {
          const closeParen = skipBalanced(toks, sigStartIdx, '(', ')')
          let sigEndTok = toks[closeParen]
          let retIdx = closeParen + 1
          if (toks[retIdx]?.lit === ':') {
            let pD = 0
            let bD = 0
            let aD = 0
            retIdx++
            while (retIdx < toks.length) {
              const rt = toks[retIdx]
              if (rt.kind === 'eof') break
              if (pD === 0 && bD === 0 && aD === 0 && (rt.lit === '{' || rt.lit === ';')) break
              if (rt.lit === '(') pD++
              else if (rt.lit === ')') pD = Math.max(0, pD - 1)
              else if (rt.lit === '{') bD++
              else if (rt.lit === '}') bD = Math.max(0, bD - 1)
              else if (rt.lit === '<') aD++
              else if (closeAngleDelta(rt.lit) > 0) aD = Math.max(0, aD - closeAngleDelta(rt.lit))
              sigEndTok = rt
              retIdx++
            }
          }
          detail = `function ${nameTok.lit}${formatSliceSingleLine(text, toks[sigStartIdx].start, sigEndTok.end)}`
        }
        addSym({ name: nameTok.lit, kind: 'function', detail, fromFile: file })
        i = nameIdx
        continue
      }
    }

    // `[export] [default] class Name`
    if (cur.kind === 'keyword' && cur.lit === 'class' && toks[j + 1]?.kind === 'name') {
      const name = toks[j + 1].lit
      addSym({ name, kind: 'class', detail: `class ${name}`, fromFile: file })
      i = j + 1
      continue
    }

    // `[export] interface|type Name`
    if (cur.kind === 'name' && (cur.lit === 'interface' || cur.lit === 'type') && toks[j + 1]?.kind === 'name') {
      const name = toks[j + 1].lit
      addSym({ name, kind: 'type', detail: `${cur.lit} ${name}`, fromFile: file })
      i = j + 1
      continue
    }

    // `[export] enum Name`
    if (cur.kind === 'keyword' && cur.lit === 'enum' && toks[j + 1]?.kind === 'name') {
      const name = toks[j + 1].lit
      addSym({ name, kind: 'variable', detail: `enum ${name}`, fromFile: file })
      i = j + 1
      continue
    }

    // `[export] const|let|var ...`
    if (cur.kind === 'keyword' && (cur.lit === 'const' || cur.lit === 'let' || cur.lit === 'var')) {
      let k = j + 1
      let bD = 0
      let brD = 0
      let pD = 0
      let aD = 0
      let expectingName = true
      let inType = false
      let inInit = false
      let lastDeclared: ImportedSymbol | null = null

      while (k < toks.length) {
        const kt = toks[k]
        if (kt.kind === 'eof') break
        if (bD === 0 && brD === 0 && pD === 0 && aD === 0) {
          if (kt.lit === ';') break
          if (kt.line > cur.line && inInit && kt.kind === 'keyword' && kt.lit !== 'function' && kt.lit !== 'new') break
        }
        if (kt.lit === '{') bD++
        else if (kt.lit === '}') bD = Math.max(0, bD - 1)
        else if (kt.lit === '[') brD++
        else if (kt.lit === ']') brD = Math.max(0, brD - 1)
        else if (kt.lit === '(') pD++
        else if (kt.lit === ')') pD = Math.max(0, pD - 1)
        else if (kt.lit === '<' && inType) aD++
        else if (closeAngleDelta(kt.lit) > 0 && inType && aD > 0) aD = Math.max(0, aD - closeAngleDelta(kt.lit))

        if (bD === 0 && brD === 0 && pD === 0 && aD === 0) {
          if (kt.lit === ':' && !inInit) {
            inType = true
            expectingName = false
            k++
            continue
          }
          if (kt.lit === '=' && !inInit) {
            inType = false
            inInit = true
            expectingName = false
            if (lastDeclared && initLooksLikeFunction(toks, k)) {
              lastDeclared.kind = 'function'
              lastDeclared.detail = `function ${lastDeclared.name}(...)`
            }
            k++
            continue
          }
          if (kt.lit === ',') {
            inType = false
            inInit = false
            expectingName = true
            lastDeclared = null
            k++
            continue
          }
        }

        if (!inInit && !inType && kt.kind === 'name') {
          if (bD > 0) {
            // Object destructuring: `{ a, b: alias }`
            const after = toks[k + 1]
            if (after?.lit === ':') {
              if (toks[k + 2]?.kind === 'name') {
                const sym: ImportedSymbol = {
                  name: toks[k + 2].lit,
                  kind: 'variable',
                  detail: `${cur.lit} ${toks[k + 2].lit}`,
                  fromFile: file,
                }
                addSym(sym)
                k += 3
                continue
              }
            } else if (expectingName) {
              const sym: ImportedSymbol = { name: kt.lit, kind: 'variable', detail: `${cur.lit} ${kt.lit}`, fromFile: file }
              addSym(sym)
            }
          } else if (expectingName) {
            const sym: ImportedSymbol = { name: kt.lit, kind: 'variable', detail: `${cur.lit} ${kt.lit}`, fromFile: file }
            addSym(sym)
            lastDeclared = sym
            expectingName = brD > 0
          }
        }
        k++
      }
      i = k
    }
  }
  return out
}

export function analyzeBundleImports(
  source: string,
  activeFile: string,
  bundleFiles?: Record<string, string>,
  packageFiles?: Record<string, Record<string, string>>,
): BundleImportInfo {
  const diagnostics: Diagnostic[] = []
  const importedSymbols: ImportedSymbol[] = []
  const siblingSymbols: ImportedSymbol[] = []
  const seenSym = new Set<string>()
  const visitedFiles = new Set<string>()
  const visitedPkgs = new Set<string>()
  let hasUnresolvedExternalImport = false

  const pushImported = (sym: ImportedSymbol) => {
    if (!seenSym.has(sym.name)) {
      seenSym.add(sym.name)
      importedSymbols.push(sym)
    }
  }

  const visitPackage = (pkgName: string, pkgStack: string[]): boolean => {
    if (pkgStack.includes(pkgName)) return true
    if (visitedPkgs.has(pkgName)) return false
    const pkgMap = packageFiles?.[pkgName]
    if (pkgName === 'sandclave:loops/v1') {
      if (pkgMap) {
        diagnostics.push({
          line: 0,
          col: 0,
          endLine: 0,
          endCol: 1,
          severity: SeverityError,
          code: 'import.conflict',
          message: `Configured package "${pkgName}" conflicts with built-in standard loops package`,
        })
        return false
      }
      visitedPkgs.add(pkgName)
      pushImported({ name: 'loops', kind: 'variable', detail: 'sandclave:loops/v1 standard loops', fromFile: 'package:sandclave:loops/v1' })
      return false
    }
    if (pkgName.startsWith('sandclave:loops/') && !pkgMap) {
      diagnostics.push({
        line: 0,
        col: 0,
        endLine: 0,
        endCol: 1,
        severity: SeverityError,
        code: 'import.unsupported',
        message: `Unsupported standard loops package "${pkgName}" (supported: sandclave:loops/v1)`,
      })
      return false
    }
    if (!pkgMap && pkgName === 'standard_tools') {
      pushImported({ name: 'standardTools', kind: 'variable', detail: 'Standard tool factories', fromFile: 'package:standard_tools' })
      return false
    }
    if (!pkgMap) {
      hasUnresolvedExternalImport = true
      return false
    }
    visitedPkgs.add(pkgName)
    for (const fileName of Object.keys(pkgMap).sort()) {
      if (!isScriptFilePath(fileName)) continue
      const content = pkgMap[fileName]
      const imports = parseImports(content)
      for (const imp of imports) {
        if (isRelative(imp.spec)) continue
        if (visitPackage(imp.spec, [...pkgStack, pkgName])) return true
      }
      for (const sym of extractTopLevelSymbols(`package:${pkgName}/${fileName}`, content)) {
        pushImported(sym)
      }
    }
    return false
  }

  const checkCyclesFrom = (file: string, stack: string[]): boolean => {
    if (stack.includes(file)) return true
    if (visitedFiles.has(file)) return false
    visitedFiles.add(file)
    const content = bundleFiles?.[file]
    if (content === undefined) return false
    const imports = parseImports(content)
    for (const imp of imports) {
      if (isRelative(imp.spec)) {
        if (bundleFiles) {
          const res = resolveRelativeImport(file, imp.spec, bundleFiles)
          if (res.target && checkCyclesFrom(res.target, [...stack, file])) {
            return true
          }
        }
      } else {
        visitPackage(imp.spec, [])
      }
    }
    for (const sym of extractTopLevelSymbols(file, content)) {
      pushImported(sym)
    }
    return false
  }

  const directImports = parseImports(source)
  for (const imp of directImports) {
    if (isRelative(imp.spec)) {
      if (!bundleFiles) {
        hasUnresolvedExternalImport = true
        continue
      }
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
      if (checkCyclesFrom(res.target, activeFile ? [activeFile] : [])) {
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
    } else {
      visitPackage(imp.spec, [])
    }

    if (imp.spec === 'sandclave:loops/v1') {
      const hasUnsupportedBinding = imp.bindings.length === 0 || imp.bindings.some((b) => b.kind !== 'named')
      if (hasUnsupportedBinding) {
        diagnostics.push({
          line: imp.line,
          col: imp.col,
          endLine: imp.line,
          endCol: imp.endCol,
          severity: SeverityError,
          code: 'import.syntax',
          message: 'Use named import: import { loops } from "sandclave:loops/v1"',
        })
        continue
      }
      for (const b of imp.bindings) {
        if (b.isType) continue
        if (b.orig !== 'loops') {
          diagnostics.push({
            line: imp.line,
            col: imp.col,
            endLine: imp.line,
            endCol: imp.endCol,
            severity: SeverityError,
            code: 'import.unknownExport',
            message: `"sandclave:loops/v1" does not export "${b.orig}"`,
          })
          continue
        }
        pushImported({
          name: b.local,
          kind: 'variable',
          detail: 'sandclave:loops/v1 standard loops',
          fromFile: 'package:sandclave:loops/v1',
        })
      }
      continue
    }
    if (imp.spec.startsWith('sandclave:loops/')) {
      continue
    }

    for (const b of imp.bindings) {
      if (b.kind === 'named') {
        const baseSym = importedSymbols.find((s) => s.name === b.orig)
        if (baseSym) {
          pushImported({ ...baseSym, name: b.local })
        } else if (!isRelative(imp.spec) && (!packageFiles || !(imp.spec in packageFiles))) {
          pushImported({
            name: b.local,
            kind: b.isType ? 'type' : 'function',
            detail: b.isType ? `type ${b.local}` : `imported ${b.local}`,
            fromFile: imp.spec,
          })
        }
      } else {
        pushImported({
          name: b.local,
          kind: b.isType ? 'type' : 'variable',
          detail: `${b.kind} import ${b.local}`,
          fromFile: imp.spec,
        })
      }
    }
  }

  // Expose symbols from unimported sibling files in the same bundle (shared QuickJS scope).
  if (bundleFiles) {
    const seenSibling = new Set<string>()
    for (const file of Object.keys(bundleFiles).sort()) {
      if (file === activeFile || visitedFiles.has(file) || !isScriptFilePath(file)) continue
      for (const sym of extractTopLevelSymbols(file, bundleFiles[file])) {
        if (!seenSym.has(sym.name) && !seenSibling.has(sym.name)) {
          seenSibling.add(sym.name)
          siblingSymbols.push(sym)
        }
      }
    }
  }

  return { diagnostics, importedSymbols, siblingSymbols, hasUnresolvedExternalImport }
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
    const stripped = rel.replace(/\.(ts|tsx|js|mjs|mts)$/, '')
    out.push({ spec: stripped, file })
  }
  return out
}
