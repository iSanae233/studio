import { loopCapabilities } from './loopMethods'
import { standardCatalog } from './standardTools.generated'
import { expandRegistrationIds, registrations } from './standardTools'
import { t as i18n } from '@/i18n'
import {
  GENERATED_EXPORTED_TYPES,
  fieldNames,
  globalNames,
  isGlobalName,
  isKnownGlobal,
  lookup,
  stdlibGlobals,
  suggest,
  unavailableGlobals,
} from './api'
import { lex, type Span } from './lexer'
import { analyzeBundleImports, parseImports, type ImportedSymbol } from './project'
import {
  RuneText,
  SeverityError,
  SeverityInfo,
  SeverityWarning,
  quote,
  trimSpace,
  type Diagnostic,
  type Position,
  type SeverityLevel,
  type Token,
} from './token'

/** What the analyzer knows about the deployment and the agent. */
export interface AnalysisContext {
  /**
   * The runtime prelude version. Zero defaults to checking against version 2
   * while still requiring the directive.
   */
  preludeVersion: number
  /**
   * The agent's effective capability list. null/undefined skips capability checks;
   * an empty list flags every capability-gated call.
   */
  capabilities?: readonly string[] | null
  /**
   * Whether the chunk must declare a top-level `loop` function. True by default;
   * false for support chunks, shared packages, and safety filters.
   */
  requireLoop?: boolean
  /** Optional multi-file bundle map and active file path for relative imports. */
  bundleFiles?: Record<string, string>
  activeFile?: string
  /** Optional shared package files keyed by package name -> file path -> source. */
  packageFiles?: Record<string, Record<string, string>>
}

export type LocalKind = 'local' | 'param' | 'loop' | 'function'

/** A name declared inside the chunk, with the scope it lives in. */
export interface Local {
  name: string
  kind: LocalKind
  start: Position
  /** {0, 0} if unclosed, otherwise closing brace or EOF position. */
  end: Position
  /** The position of the declaring identifier. */
  decl: Position
}

/** The reusable result of an analysis pass. */
export interface Model {
  source: string
  text: RuneText
  tokens: Token[]
  /** Comment spans, in code-point offsets. */
  comments: Span[]
  locals: Local[]
  globals: Set<string>
  importedSymbols?: ImportedSymbol[]
  siblingSymbols?: ImportedSymbol[]
  bundleFiles?: Record<string, string>
  activeFile?: string
  packageFiles?: Record<string, Record<string, string>>
}

/** A full analysis of one document. */
export interface AnalysisResult {
  diagnostics: Diagnostic[]
  model: Model
}

export const TS_TYPE_WORDS: ReadonlySet<string> = new Set([
  'any',
  'unknown',
  'never',
  'void',
  'string',
  'number',
  'boolean',
  'object',
  'symbol',
  'bigint',
  'Record',
  'Array',
  'ReadonlyArray',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
  'Exclude',
  'Extract',
  'NonNullable',
  'ReturnType',
  'Parameters',
  'ConstructorParameters',
  'InstanceType',
  'Awaited',
  'PropertyKey',
  'Uppercase',
  'Lowercase',
  'Capitalize',
  'Uncapitalize',
  'ThisType',
  'NoInfer',
  'Promise',
  'Iterable',
  'AgentConfig',
  'AgentInfo',
  'AgentMemoryInfo',
  'AgentMemoryStoreInfo',
  'AgentShellInfo',
  'AgentSpawnResult',
  'AgentSummary',
  'AuthRef',
  'BrowserActionOpts',
  'BrowserClickOpts',
  'BrowserContentOpts',
  'BrowserContentResult',
  'BrowserGotoOpts',
  'BrowserGotoResult',
  'BrowserLink',
  'BrowserOKResult',
  'BrowserOpenOpts',
  'BrowserPageInfo',
  'BrowserScreenshotOpts',
  'BrowserScreenshotResult',
  'BrowserTypeOpts',
  'BrowserWaitOpts',
  'ChatMessage',
  'ChatResponse',
  'CredentialResult',
  'DecisionAnswer',
  'DecisionQuestion',
  'DecisionResponse',
  'ExecResult',
  'FactWriteInput',
  'FileCheckoutResult',
  'FileCommit',
  'FileCommitOpts',
  'FileCommitResult',
  'FileEntry',
  'FileEntryResult',
  'FileGrepMatch',
  'FileGrepOpts',
  'FileGrepResult',
  'FileListResult',
  'FileManifest',
  'FilePatchEdit',
  'FilePatchInput',
  'FilePatchOpts',
  'FilePatchResult',
  'FilePutContent',
  'FilePutOpts',
  'FileReadOpts',
  'FileReadResult',
  'FlatToolSpec',
  'HTTPRequest',
  'HTTPResponse',
  'LLMChatOpts',
  'LLMDecideOpts',
  'LLMEmbedOpts',
  'LLMEmbedResult',
  'LLMForwardOpts',
  'LLMForwardParams',
  'LLMRerankItem',
  'LLMRerankOpts',
  'LLMRerankResult',
  'LLMResponseFormat',
  'LLMStream',
  'LLMThinkingLevel',
  'LLMToolChoice',
  'LLMToolSpec',
  'MailImapFetchOpts',
  'MailImapFetchResult',
  'MailImapMessage',
  'MailSmtpSendOpts',
  'MailSmtpSendResult',
  'MediaPart',
  'MemoryRecallOpts',
  'MemoryRecallQuery',
  'MemoryRecord',
  'MemoryRouteTarget',
  'Message',
  'OSDateFields',
  'OpenAIRequest',
  'OpenAIRequestParams',
  'Provenance',
  'ReplySpec',
  'RouterDeliverOp',
  'RouterGlobals',
  'RouterInboxItem',
  'RouterState',
  'RuntimeTriggersResult',
  'SSHExecOpts',
  'SSHExecResult',
  'SSHHandle',
  'SSHHandleState',
  'SSHReadResult',
  'SSHSpawnOpts',
  'SafetyEgressHook',
  'SafetyEgressInput',
  'SafetyEgressResult',
  'SafetyIngressHook',
  'SafetyIngressInput',
  'SafetyIngressResult',
  'SandboxJob',
  'SandclaveGlobals',
  'SchedulerTimerRef',
  'ScratchSaveInfo',
  'SearchEnginesResult',
  'SearchWebOpts',
  'SearchWebResponse',
  'SearchWebResult',
  'SessionSendOpts',
  'ShellJobOpts',
  'ShellPackagesOpts',
  'ShellPackagesResult',
  'StoreGetResult',
  'StorePutOpts',
  'StoreQuery',
  'StoreQueryResult',
  'StoreRecord',
  'StreamEvent',
  'TargetWriteInput',
  'ToolCallSpec',
  'ToolDefSpec',
  'ToolRunOpts',
  'ToolSpec',
  'TriggerSpec',
  'TurnFlattenOpts',
  'TurnHit',
  'TurnMessagesOpts',
  'TurnRecentOpts',
  'TurnRecord',
  'TurnSearchOpts',
  'TurnWriteInput',
  'TurnWriteOpts',
  'Usage',
  'UserCurrent',
  'UserHasCredentialResult',
  'UserIdentity',
  'UserInfo',
  'UserProfile',
  'UserUsage',
  'UserUsageDetails',
  'WorkspaceSkip',
  ...GENERATED_EXPORTED_TYPES,
])

function closeAngleDelta(lit: string): number {
  if (lit === '>') return 1
  if (lit === '>>') return 2
  if (lit === '>>>') return 3
  return 0
}

const CONTROL_HEADERS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with'])
const DIRECTIVE_RE = /^\s*\/\/\s*af-prelude-version\s*:\s*(.*)$/i
const IMPORT_RE = /^\s*\/\/\s*af-import\s*:/i

interface HeaderInfo {
  diags: Diagnostic[]
  hasImport: boolean
}

function scanLeadingDirectives(src: string, wantVersion: number): HeaderInfo {
  const diags: Diagnostic[] = []
  const want = wantVersion > 0 ? wantVersion : 2
  const lines = src.split('\n')
  const headers: { line: number; col: number; endCol: number; valid: boolean; version: number }[] = []
  let hasImport = false
  let inBlockComment = false

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\r$/, '')
    const trimmed = trimSpace(raw)
    if (inBlockComment) {
      const closeIdx = trimmed.indexOf('*/')
      if (closeIdx < 0) continue
      inBlockComment = false
      const after = trimSpace(trimmed.slice(closeIdx + 2))
      if (after === '' || after.startsWith('//')) {
        if (IMPORT_RE.test(after)) hasImport = true
        continue
      }
      break
    }
    if (trimmed === '') continue
    if (trimmed.startsWith('/*')) {
      const closeIdx = trimmed.indexOf('*/', 2)
      if (closeIdx < 0) {
        inBlockComment = true
        continue
      }
      const after = trimSpace(trimmed.slice(closeIdx + 2))
      if (after === '' || after.startsWith('//')) {
        if (IMPORT_RE.test(after)) hasImport = true
        continue
      }
      break
    }
    if (trimmed.startsWith('//')) {
      if (IMPORT_RE.test(trimmed)) hasImport = true
      const m = DIRECTIVE_RE.exec(trimmed)
      if (m) {
        const num = Number.parseInt(trimSpace(m[1]), 10)
        const lead = raw.length - raw.trimStart().length
        headers.push({
          line: i,
          col: lead,
          endCol: raw.length,
          valid: /^\d+$/.test(trimSpace(m[1])) && num > 0,
          version: Number.isFinite(num) ? num : 0,
        })
      }
      continue
    }
    break
  }

  if (headers.length === 0) {
    const firstNonEmpty = lines.findIndex((l) => trimSpace(l) !== '')
    const line = firstNonEmpty >= 0 ? firstNonEmpty : 0
    diags.push({
      line,
      col: 0,
      endLine: line,
      endCol: Math.min(1, lines[line]?.length ?? 0),
      severity: SeverityError,
      code: 'prelude.missing-directive',
      message: i18n('script.diag.missingDirective', { want }),
    })
    return { diags, hasImport }
  }

  if (headers.length > 1) {
    for (let k = 1; k < headers.length; k++) {
      const h = headers[k]
      diags.push({
        line: h.line,
        col: h.col,
        endLine: h.line,
        endCol: h.endCol,
        severity: SeverityError,
        code: 'prelude.duplicate-directive',
        message: i18n('script.diag.duplicateDirective'),
      })
    }
  }

  const h = headers[0]
  if (!h.valid || h.version !== want) {
    diags.push({
      line: h.line,
      col: h.col,
      endLine: h.line,
      endCol: h.endCol,
      severity: SeverityError,
      code: 'prelude.version-mismatch',
      message: i18n('script.diag.versionMismatch', { got: h.version, want }),
    })
  }
  return { diags, hasImport }
}

function checkStructure(tokens: Token[]): { diags: Diagnostic[]; braceEnds: Map<number, Position> } {
  const diags: Diagnostic[] = []
  const braceEnds = new Map<number, Position>()
  const stack: { open: string; want: string; tokenIndex: number; tok: Token }[] = []
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' }
  const closers: Record<string, string> = { ')': '(', '}': '{', ']': '[' }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.kind !== 'op') continue
    const close = pairs[t.lit]
    if (close) {
      stack.push({ open: t.lit, want: close, tokenIndex: i, tok: t })
      continue
    }
    const open = closers[t.lit]
    if (!open) continue
    const matchIdx = stack.findLastIndex((entry) => entry.want === t.lit)
    if (matchIdx < 0) {
      if (stack.length === 0) {
        diags.push({
          line: t.line,
          col: t.col,
          endLine: t.endLine,
          endCol: t.endCol,
          severity: SeverityError,
          code: 'syntax.unexpected-close',
          message: i18n('script.diag.unexpectedClose', { token: quote(t.lit) }),
        })
      } else {
        const top = stack[stack.length - 1]
        diags.push({
          line: t.line,
          col: t.col,
          endLine: t.endLine,
          endCol: t.endCol,
          severity: SeverityError,
          code: 'syntax.mismatched-close',
          message: i18n('script.diag.mismatchedClose', { token: quote(t.lit), open: quote(top.open) }),
        })
      }
      continue
    }
    while (stack.length - 1 > matchIdx) {
      const unclosed = stack.pop()!
      diags.push({
        line: unclosed.tok.line,
        col: unclosed.tok.col,
        endLine: unclosed.tok.endLine,
        endCol: unclosed.tok.endCol,
        severity: SeverityError,
        code: 'syntax.unclosed-bracket',
        message: i18n('script.diag.unclosedBracket', { token: quote(unclosed.open) }),
      })
    }
    const top = stack.pop()!
    if (top.open === '{') {
      braceEnds.set(top.tokenIndex, { line: t.endLine, col: t.endCol })
    }
  }

  for (const unclosed of stack) {
    diags.push({
      line: unclosed.tok.line,
      col: unclosed.tok.col,
      endLine: unclosed.tok.endLine,
      endCol: unclosed.tok.endCol,
      severity: SeverityError,
      code: 'syntax.unclosed-bracket',
      message: i18n('script.diag.unclosedBracket', { token: quote(unclosed.open) }),
    })
  }
  return { diags, braceEnds }
}

/** Lints one TypeScript/JS loop or support chunk. */
export function analyzeSource(src: string, ctx: AnalysisContext): AnalysisResult {
  const text = new RuneText(src)
  const { tokens, diagnostics: lexDiags, comments } = lex(text)

  const header = scanLeadingDirectives(src, ctx.preludeVersion)
  const { diags: structDiags, braceEnds } = checkStructure(tokens)

  const model: Model = {
    source: src,
    text,
    tokens,
    comments,
    locals: [],
    globals: new Set(),
    bundleFiles: ctx.bundleFiles,
    activeFile: ctx.activeFile,
    packageFiles: ctx.packageFiles,
  }

  let importDiags: Diagnostic[] = []
  let allowUnknownGlobals = header.hasImport && !ctx.bundleFiles && !ctx.packageFiles
  const importedTypes = new Set<string>()
  let importedLoop = false
  if (ctx.bundleFiles || ctx.packageFiles || header.hasImport || parseImports(src).length > 0) {
    const bundleInfo = analyzeBundleImports(src, ctx.activeFile ?? '', ctx.bundleFiles, ctx.packageFiles)
    importDiags = bundleInfo.diagnostics
    model.importedSymbols = bundleInfo.importedSymbols
    model.siblingSymbols = bundleInfo.siblingSymbols
    for (const sym of bundleInfo.importedSymbols) {
      model.globals.add(sym.name)
      if (sym.kind === 'type' || sym.kind === 'class') importedTypes.add(sym.name)
      if (sym.name === 'loop') importedLoop = true
    }
    for (const sym of bundleInfo.siblingSymbols) {
      model.globals.add(sym.name)
      if (sym.kind === 'type' || sym.kind === 'class') importedTypes.add(sym.name)
      if (sym.name === 'loop') importedLoop = true
    }
    if (bundleInfo.hasUnresolvedExternalImport) {
      allowUnknownGlobals = true
    }
  }

  const analyzer = new Analyzer(tokens, braceEnds, allowUnknownGlobals, importedTypes, importedLoop, ctx, model)
  analyzer.collectDeclarations()
  analyzer.analyzeRefs()

  let diags = [...lexDiags, ...header.diags, ...structDiags, ...importDiags, ...analyzer.diags]
  if (ctx.requireLoop !== false) {
    diags.push(...analyzer.entryPointDiagnostics())
  }
  diags = dedupeDiagnostics(diags)
  diags.sort((a, b) => {
    if (a.line !== b.line) return a.line - b.line
    if (a.col !== b.col) return a.col - b.col
    return a.code.localeCompare(b.code)
  })
  return { diagnostics: diags, model }
}

function dedupeDiagnostics(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>()
  const out: Diagnostic[] = []
  for (const d of list) {
    const key = `${d.line}:${d.col}:${d.code}:${d.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(d)
  }
  return out
}

class Analyzer {
  private readonly tokens: Token[]
  private readonly braceEnds: Map<number, Position>
  private readonly allowUnknownGlobals: boolean
  private readonly ctx: AnalysisContext
  private readonly model: Model
  private readonly eofPos: Position
  private topLevelLoop = false
  private nestedLoopTok: Token | null = null
  private readonly typeNames = new Set<string>(TS_TYPE_WORDS)
  private readonly declTokenIndices = new Set<number>()
  private readonly funcBraces = new Set<number>()
  private readonly loopBodyBraces = new Set<number>()
  private readonly classBodyBraces = new Set<number>()
  diags: Diagnostic[] = []

  constructor(
    tokens: Token[],
    braceEnds: Map<number, Position>,
    allowUnknownGlobals: boolean,
    importedTypes: Set<string>,
    importedLoop: boolean,
    ctx: AnalysisContext,
    model: Model,
  ) {
    this.tokens = tokens
    this.braceEnds = braceEnds
    this.allowUnknownGlobals = allowUnknownGlobals
    this.topLevelLoop = importedLoop
    for (const tn of importedTypes) this.typeNames.add(tn)
    this.ctx = ctx
    this.model = model
    const last = tokens[tokens.length - 1]
    this.eofPos = last ? { line: last.line, col: last.col } : { line: 0, col: 0 }
  }

  private diag(tok: Token, severity: SeverityLevel, code: string, message: string, capability?: string) {
    this.diags.push({
      line: tok.line,
      col: tok.col,
      endLine: tok.endLine,
      endCol: tok.endCol,
      severity,
      code,
      message,
      ...(capability ? { capability } : {}),
    })
  }

  /** First pass: collect globals, locals with block scopes, function braces, and TS types. */
  collectDeclarations() {
    const toks = this.tokens
    const scopeStack: Position[] = [this.eofPos]
    const classBodyStack: boolean[] = [false]
    let pendingFuncScopeEnd: Position | null = null
    let nextLoopHeaderEnd: Position | null = null

    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]
      if (t.kind === 'eof') break

      if (t.kind === 'op' && t.lit === '{') {
        const endPos = this.braceEnds.get(i) ?? this.eofPos
        const pushEnd = pendingFuncScopeEnd ?? nextLoopHeaderEnd ?? endPos
        pendingFuncScopeEnd = null
        nextLoopHeaderEnd = null
        scopeStack.push(pushEnd)
        classBodyStack.push(this.classBodyBraces.has(i))
        continue
      }
      if (t.kind === 'op' && t.lit === '}') {
        if (scopeStack.length > 1) scopeStack.pop()
        if (classBodyStack.length > 1) classBodyStack.pop()
        continue
      }

      const depth = scopeStack.length - 1
      const currentEnd = scopeStack[scopeStack.length - 1]
      const inClassBody = classBodyStack[classBodyStack.length - 1] && !this.declTokenIndices.has(i)

      // ES `import ... from '...'` / `import '...'` at top level.
      if (depth === 0 && t.kind === 'keyword' && t.lit === 'import' && toks[i + 1]?.lit !== '(' && toks[i + 1]?.lit !== '.') {
        let j = i + 1
        if (toks[j]?.kind === 'string') {
          i = toks[j + 1]?.lit === ';' ? j + 1 : j
          continue
        }
        let isTypeOnly = false
        if (toks[j]?.kind === 'name' && toks[j].lit === 'type') {
          isTypeOnly = true
          this.declTokenIndices.add(j)
          j++
        }
        let fromIdx = -1
        let bDepth = 0
        for (let k = j; k < toks.length; k++) {
          const kt = toks[k]
          if (kt.kind === 'eof') break
          if (kt.lit === '{') bDepth++
          else if (kt.lit === '}') bDepth = Math.max(0, bDepth - 1)
          else if (bDepth === 0 && kt.kind === 'name' && kt.lit === 'from' && toks[k + 1]?.kind === 'string') {
            fromIdx = k
            break
          } else if (bDepth === 0 && kt.lit === ';') {
            break
          }
        }
        if (fromIdx >= 0) {
          this.declTokenIndices.add(fromIdx)
          let p = j
          while (p < fromIdx) {
            const pt = toks[p]
            if (pt.lit === ',' || pt.lit === '*') {
              p++
              continue
            }
            if (pt.kind === 'name' && pt.lit === 'as' && (toks[p + 1]?.kind === 'name' || toks[p + 1]?.kind === 'keyword')) {
              this.declTokenIndices.add(p)
              this.declTokenIndices.add(p + 1)
              const localName = toks[p + 1].lit
              if (isTypeOnly) this.typeNames.add(localName)
              else {
                this.model.globals.add(localName)
                if (localName === 'loop') this.topLevelLoop = true
              }
              p += 2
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
                  this.declTokenIndices.add(q)
                  q++
                }
                if (toks[q].kind === 'name' || toks[q].kind === 'keyword') {
                  this.declTokenIndices.add(q)
                  let localName = toks[q].lit
                  if (toks[q + 1]?.kind === 'name' && toks[q + 1].lit === 'as' && (toks[q + 2]?.kind === 'name' || toks[q + 2]?.kind === 'keyword')) {
                    this.declTokenIndices.add(q + 1)
                    this.declTokenIndices.add(q + 2)
                    localName = toks[q + 2].lit
                    q += 3
                  } else {
                    q++
                  }
                  if (specIsType) this.typeNames.add(localName)
                  else {
                    this.model.globals.add(localName)
                    if (localName === 'loop') this.topLevelLoop = true
                  }
                  continue
                }
                q++
              }
              p = q + 1
              continue
            }
            if (pt.kind === 'name') {
              this.declTokenIndices.add(p)
              if (isTypeOnly) this.typeNames.add(pt.lit)
              else {
                this.model.globals.add(pt.lit)
                if (pt.lit === 'loop') this.topLevelLoop = true
              }
            }
            p++
          }
          i = toks[fromIdx + 2]?.lit === ';' ? fromIdx + 2 : fromIdx + 1
          continue
        }
      }

      // ES `export [type] { a, b as c } [from '...']` at top level.
      if (
        depth === 0 &&
        t.kind === 'keyword' &&
        t.lit === 'export' &&
        (toks[i + 1]?.lit === '{' || (toks[i + 1]?.kind === 'name' && toks[i + 1].lit === 'type' && toks[i + 2]?.lit === '{'))
      ) {
        const isTypeExport = toks[i + 1]?.kind === 'name' && toks[i + 1].lit === 'type'
        if (isTypeExport) this.declTokenIndices.add(i + 1)
        const openIdx = isTypeExport ? i + 2 : i + 1
        let closeIdx = -1
        for (let k = openIdx + 1; k < toks.length; k++) {
          if (toks[k].kind === 'eof') break
          if (toks[k].lit === '}') {
            closeIdx = k
            break
          }
        }
        if (closeIdx >= 0) {
          const isReExport = toks[closeIdx + 1]?.kind === 'name' && toks[closeIdx + 1].lit === 'from' && toks[closeIdx + 2]?.kind === 'string'
          if (isReExport) {
            this.declTokenIndices.add(closeIdx + 1)
            for (let k = openIdx + 1; k < closeIdx; k++) {
              if (toks[k].kind === 'name' || toks[k].kind === 'keyword') this.declTokenIndices.add(k)
            }
            i = toks[closeIdx + 3]?.lit === ';' ? closeIdx + 3 : closeIdx + 2
          } else {
            for (let k = openIdx + 1; k < closeIdx; k++) {
              if (isTypeExport && toks[k].kind === 'name') {
                this.declTokenIndices.add(k)
                this.typeNames.add(toks[k].lit)
              }
              if (toks[k].kind === 'name' && toks[k].lit === 'as' && (toks[k + 1]?.kind === 'name' || toks[k + 1]?.kind === 'keyword')) {
                this.declTokenIndices.add(k)
                this.declTokenIndices.add(k + 1)
                if (isTypeExport) this.typeNames.add(toks[k + 1].lit)
                k++
              }
            }
            i = toks[closeIdx + 1]?.lit === ';' ? closeIdx + 1 : closeIdx
          }
          continue
        }
      }

      // TS `declare ...` ambient declarations at statement boundary.
      if (
        t.kind === 'name' &&
        t.lit === 'declare' &&
        (i === 0 || toks[i - 1].lit === ';' || toks[i - 1].lit === '{' || toks[i - 1].lit === '}' || toks[i - 1].line < t.line) &&
        toks[i + 1]
      ) {
        const nxt = toks[i + 1].lit
        const ambientTargets = new Set([
          'const',
          'let',
          'var',
          'function',
          'async',
          'class',
          'interface',
          'type',
          'enum',
          'namespace',
          'module',
          'global',
        ])
        if (ambientTargets.has(nxt)) {
          this.declTokenIndices.add(i)
          if (nxt === 'function' || (nxt === 'async' && toks[i + 2]?.lit === 'function')) {
            let fnIdx = i + 1
            if (toks[fnIdx].lit === 'async') {
              this.declTokenIndices.add(fnIdx)
              fnIdx++
            }
            this.declTokenIndices.add(fnIdx)
            const nameTok = toks[fnIdx + 1]
            let scanIdx = fnIdx + 1
            if (nameTok?.kind === 'name') {
              this.declTokenIndices.add(scanIdx)
              if (depth === 0) this.model.globals.add(nameTok.lit)
              scanIdx++
            }
            if (toks[scanIdx]?.lit === '<') scanIdx = this.skipAngles(scanIdx, true)
            while (scanIdx < toks.length && toks[scanIdx].kind !== 'eof') {
              const st = toks[scanIdx]
              if (st.lit === ';') break
              if (scanIdx > fnIdx + 1 && st.line > toks[scanIdx - 1].line && toks[scanIdx - 1].lit !== ',') break
              if (st.kind === 'name') this.declTokenIndices.add(scanIdx)
              scanIdx++
            }
            i = toks[scanIdx]?.lit === ';' ? scanIdx : scanIdx - 1
            continue
          }
          if (nxt === 'const' || nxt === 'let' || nxt === 'var') {
            this.declTokenIndices.add(i + 1)
            let scanIdx = i + 2
            if (toks[scanIdx]?.kind === 'name') {
              this.declTokenIndices.add(scanIdx)
              if (depth === 0) this.model.globals.add(toks[scanIdx].lit)
              scanIdx++
            }
            while (scanIdx < toks.length && toks[scanIdx].kind !== 'eof') {
              const st = toks[scanIdx]
              if (st.lit === ';') break
              if (scanIdx > i + 2 && st.line > toks[scanIdx - 1].line && toks[scanIdx - 1].lit !== '|') break
              if (st.kind === 'name') this.declTokenIndices.add(scanIdx)
              scanIdx++
            }
            i = toks[scanIdx]?.lit === ';' ? scanIdx : scanIdx - 1
            continue
          }
          if (nxt === 'namespace' || nxt === 'module' || nxt === 'global') {
            let scanIdx = i + 1
            while (scanIdx < toks.length && toks[scanIdx].kind !== 'eof' && toks[scanIdx].lit !== '{' && toks[scanIdx].lit !== ';') {
              if (toks[scanIdx].kind === 'name') this.declTokenIndices.add(scanIdx)
              scanIdx++
            }
            if (toks[scanIdx]?.lit === '{') {
              let bD = 0
              while (scanIdx < toks.length && toks[scanIdx].kind !== 'eof') {
                if (toks[scanIdx].lit === '{') bD++
                else if (toks[scanIdx].lit === '}') {
                  bD--
                  if (bD === 0) break
                } else if (toks[scanIdx].kind === 'name') {
                  this.declTokenIndices.add(scanIdx)
                }
                scanIdx++
              }
            }
            i = scanIdx
            continue
          }
          // `declare interface|type|class|enum`: continue so the normal handler picks up i+1.
          continue
        }
      }

      // `class Name` or `enum Name` declarations.
      if (t.kind === 'keyword' && (t.lit === 'class' || t.lit === 'enum') && toks[i + 1]?.kind === 'name') {
        const nameTok = toks[i + 1]
        this.declTokenIndices.add(i + 1)
        this.typeNames.add(nameTok.lit)
        if (depth === 0) {
          this.model.globals.add(nameTok.lit)
        } else {
          this.model.locals.push({
            name: nameTok.lit,
            kind: 'local',
            start: { line: nameTok.line, col: nameTok.col },
            end: currentEnd,
            decl: { line: nameTok.line, col: nameTok.col },
          })
        }
        if (t.lit === 'class') {
          let j = i + 2
          if (toks[j]?.lit === '<') j = this.skipAngles(j, true)
          while (j < toks.length && toks[j].kind !== 'eof' && toks[j].lit !== '{' && toks[j].lit !== ';') {
            if (toks[j].lit === 'implements') {
              this.declTokenIndices.add(j)
              j++
              while (j < toks.length && toks[j].kind !== 'eof' && toks[j].lit !== '{') {
                if (toks[j].kind === 'name') this.declTokenIndices.add(j)
                j++
              }
              break
            }
            if (toks[j].lit === '<') {
              j = this.skipAngles(j, false)
              continue
            }
            j++
          }
          if (toks[j]?.lit === '{') {
            this.classBodyBraces.add(j)
          }
        }
        if (t.lit === 'enum') {
          let open = i + 2
          while (open < toks.length && toks[open].lit !== '{' && toks[open].lit !== ';') open++
          if (toks[open]?.lit === '{') {
            let bD = 0
            for (let k = open; k < toks.length; k++) {
              if (toks[k].lit === '{') bD++
              else if (toks[k].lit === '}') {
                bD--
                if (bD === 0) break
              } else if (bD === 1 && toks[k].kind === 'name' && (toks[k - 1]?.lit === '{' || toks[k - 1]?.lit === ',')) {
                this.declTokenIndices.add(k)
              }
            }
          }
        }
        continue
      }

      // Class body fields, constructor, and methods (only at direct class body depth).
      if (inClassBody) {
        const classModifiers = new Set([
          'public',
          'private',
          'protected',
          'readonly',
          'static',
          'override',
          'abstract',
          'async',
          'get',
          'set',
        ])
        if (t.kind === 'name' && classModifiers.has(t.lit) && toks[i + 1]?.lit !== '(' && toks[i + 1]?.lit !== ':') {
          this.declTokenIndices.add(i)
          continue
        }
        if (t.kind === 'name' && (toks[i + 1]?.lit === '(' || toks[i + 1]?.lit === '<')) {
          let j = i + 1
          if (toks[j]?.lit === '<') j = this.skipAngles(j, true)
          if (toks[j]?.lit === '(') {
            const closeParen = this.findMatchingParen(j)
            const bodyOpen = closeParen >= 0 ? this.findNextOpenBrace(closeParen + 1) : -1
            if (bodyOpen >= 0) {
              this.declTokenIndices.add(i)
              this.funcBraces.add(bodyOpen)
              const bodyEnd = this.braceEnds.get(bodyOpen) ?? currentEnd
              pendingFuncScopeEnd = bodyEnd
              this.collectParamNames(j + 1, closeParen, 'param', bodyEnd)
              continue
            }
          }
        }
        if (t.kind === 'name' && (toks[i + 1]?.lit === ':' || toks[i + 1]?.lit === '?' || toks[i + 1]?.lit === '!')) {
          this.declTokenIndices.add(i)
          let k = i + 1
          if (toks[k]?.lit === '?' || toks[k]?.lit === '!') k++
          if (toks[k]?.lit === ':') {
            k++
            let bD = 0
            let pD = 0
            let brD = 0
            let aD = 0
            while (k < toks.length && toks[k].kind !== 'eof') {
              const kt = toks[k]
              if (bD === 0 && pD === 0 && brD === 0 && aD === 0) {
                if (kt.lit === ';' || kt.lit === '=' || kt.lit === '}') break
                if (k > i + 2 && kt.line > toks[k - 1].line && toks[k - 1].lit !== '|' && toks[k - 1].lit !== '&') break
              }
              if (kt.lit === '{') bD++
              else if (kt.lit === '}') bD = Math.max(0, bD - 1)
              else if (kt.lit === '(') pD++
              else if (kt.lit === ')') pD = Math.max(0, pD - 1)
              else if (kt.lit === '[') brD++
              else if (kt.lit === ']') brD = Math.max(0, brD - 1)
              else if (kt.lit === '<') aD++
              else if (aD > 0 && closeAngleDelta(kt.lit) > 0) aD = Math.max(0, aD - closeAngleDelta(kt.lit))
              if (kt.kind === 'name' || kt.lit === '=>') this.declTokenIndices.add(k)
              k++
            }
            i = k - 1
            continue
          }
        }
      }

      // TS `type Foo = ...` or `interface Foo { ... }` declarations.
      if (
        t.kind === 'name' &&
        (t.lit === 'type' || t.lit === 'interface') &&
        (i === 0 || toks[i - 1].lit !== '.') &&
        toks[i + 1]?.kind === 'name'
      ) {
        this.typeNames.add(toks[i + 1].lit)
        this.declTokenIndices.add(i)
        this.declTokenIndices.add(i + 1)
        this.markTypeDeclTokens(i + 2, t.lit === 'interface')
        continue
      }

      // `for (const x of ...)` / `for (let i = 0; ...)`
      if (t.kind === 'keyword' && t.lit === 'for' && toks[i + 1]?.lit === '(') {
        const close = this.findMatchingParen(i + 1)
        const bodyBrace = close >= 0 && toks[close + 1]?.lit === '{' ? close + 1 : -1
        if (bodyBrace >= 0) nextLoopHeaderEnd = this.braceEnds.get(bodyBrace) ?? this.eofPos
        if (close > i + 1) {
          let pDepth = 0
          let bDepth = 0
          let brDepth = 0
          for (let k = i + 2; k < close; k++) {
            const kt = toks[k]
            if (kt.lit === '(') pDepth++
            else if (kt.lit === ')') pDepth = Math.max(0, pDepth - 1)
            else if (kt.lit === '{') bDepth++
            else if (kt.lit === '}') bDepth = Math.max(0, bDepth - 1)
            else if (kt.lit === '[') brDepth++
            else if (kt.lit === ']') brDepth = Math.max(0, brDepth - 1)
            else if (pDepth === 0 && bDepth === 0 && brDepth === 0 && kt.kind === 'name' && kt.lit === 'of') {
              this.declTokenIndices.add(k)
            }
          }
        }
        continue
      }

      // `async function ...`
      if (t.kind === 'name' && t.lit === 'async' && toks[i + 1]?.kind === 'keyword' && toks[i + 1].lit === 'function') {
        this.declTokenIndices.add(i)
        continue
      }

      // `function name(a, b) { ... }` or `function (a, b) { ... }`
      if (t.kind === 'keyword' && t.lit === 'function') {
        let j = i + 1
        let funcName: Token | null = null
        if (toks[j]?.kind === 'name') {
          funcName = toks[j]
          this.declTokenIndices.add(j)
          if (funcName.lit === 'loop') {
            if (depth === 0) this.topLevelLoop = true
            else if (!this.nestedLoopTok) this.nestedLoopTok = funcName
          }
          if (depth === 0) {
            this.model.globals.add(funcName.lit)
          } else {
            this.model.locals.push({
              name: funcName.lit,
              kind: 'function',
              start: { line: funcName.line, col: funcName.col },
              end: currentEnd,
              decl: { line: funcName.line, col: funcName.col },
            })
          }
          j++
        }
        if (toks[j]?.lit === '<') j = this.skipAngles(j, true)
        if (toks[j]?.lit === '(') {
          const closeParen = this.findMatchingParen(j)
          const bodyOpen = closeParen >= 0 ? this.findNextOpenBrace(closeParen + 1) : -1
          if (bodyOpen >= 0) {
            this.funcBraces.add(bodyOpen)
            if (funcName?.lit === 'loop' && depth === 0) this.loopBodyBraces.add(bodyOpen)
          }
          const bodyEnd = bodyOpen >= 0 ? (this.braceEnds.get(bodyOpen) ?? this.eofPos) : currentEnd
          pendingFuncScopeEnd = bodyEnd
          this.collectParamNames(j + 1, closeParen, 'param', bodyEnd)
        }
        continue
      }

      // Arrow functions: `(a, b) => ...` or `(a: T): Ret => ...` or `<T,>(a: T) => ...` or `x => ...`
      if (t.kind === 'op' && t.lit === '=>' && !this.declTokenIndices.has(i)) {
        const nextTok = toks[i + 1]
        if (nextTok?.lit === '{') {
          this.funcBraces.add(i + 1)
          const bodyEnd = this.braceEnds.get(i + 1) ?? currentEnd
          pendingFuncScopeEnd = bodyEnd
          this.collectArrowParamsBefore(i, bodyEnd)
        } else {
          const exprEnd = this.findArrowExprEnd(i + 1, currentEnd)
          this.collectArrowParamsBefore(i, exprEnd)
        }
        continue
      }

      // Object method shorthand `{ handler(args) { ... } }` or `{ handler(args: T): R { ... } }`
      if (
        !inClassBody &&
        t.kind === 'name' &&
        (toks[i - 1]?.lit === '{' || toks[i - 1]?.lit === ',') &&
        !CONTROL_HEADERS.has(t.lit) &&
        toks[i + 1]?.lit === '('
      ) {
        const closeParen = this.findMatchingParen(i + 1)
        const afterParen = closeParen >= 0 ? toks[closeParen + 1]?.lit : undefined
        const bodyOpen = closeParen >= 0 && (afterParen === '{' || afterParen === ':') ? this.findNextOpenBrace(closeParen + 1) : -1
        if (bodyOpen >= 0) {
          this.declTokenIndices.add(i)
          this.funcBraces.add(bodyOpen)
          const bodyEnd = this.braceEnds.get(bodyOpen) ?? currentEnd
          pendingFuncScopeEnd = bodyEnd
          this.collectParamNames(i + 2, closeParen, 'param', bodyEnd)
        }
        continue
      }

      // `catch (err)`
      if (t.kind === 'keyword' && t.lit === 'catch' && toks[i + 1]?.lit === '(' && toks[i + 2]?.kind === 'name') {
        const paramTok = toks[i + 2]
        const brace = this.findNextOpenBrace(i + 3)
        const end = brace >= 0 ? (this.braceEnds.get(brace) ?? currentEnd) : currentEnd
        this.declTokenIndices.add(i + 2)
        this.model.locals.push({
          name: paramTok.lit,
          kind: 'local',
          start: { line: paramTok.line, col: paramTok.col },
          end,
          decl: { line: paramTok.line, col: paramTok.col },
        })
        continue
      }

      // `const | let | var ...`
      if (t.kind === 'keyword' && (t.lit === 'const' || t.lit === 'let' || t.lit === 'var')) {
        const declEnd = nextLoopHeaderEnd ?? currentEnd
        const kind: LocalKind = nextLoopHeaderEnd ? 'loop' : 'local'
        this.collectVarBindings(i + 1, kind, depth, declEnd)
        continue
      }

      // `loop = ...` or `globalThis.loop = ...` at top level
      if (depth === 0 && t.kind === 'name' && t.lit === 'loop' && toks[i + 1]?.lit === '=') {
        this.topLevelLoop = true
        this.model.globals.add('loop')
      }
      if (depth === 0 && t.kind === 'name' && t.lit === 'globalThis' && toks[i + 1]?.lit === '.' && toks[i + 2]?.lit === 'loop') {
        this.topLevelLoop = true
        this.model.globals.add('loop')
      }
    }
  }

  private findArrowExprEnd(startIdx: number, fallback: Position): Position {
    const toks = this.tokens
    let pD = 0
    let bD = 0
    let brD = 0
    for (let i = startIdx; i < toks.length; i++) {
      const t = toks[i]
      if (t.kind === 'eof') return { line: t.line, col: t.col }
      if (pD === 0 && bD === 0 && brD === 0) {
        if (t.lit === ';' || t.lit === ',' || t.lit === ')' || t.lit === ']' || t.lit === '}') {
          return { line: t.line, col: t.col }
        }
        if (i > startIdx && t.line > toks[i - 1].line && t.kind === 'keyword' && t.lit !== 'function' && t.lit !== 'new') {
          return { line: toks[i - 1].endLine, col: toks[i - 1].endCol }
        }
      }
      if (t.lit === '(') pD++
      else if (t.lit === ')') pD = Math.max(0, pD - 1)
      else if (t.lit === '{') bD++
      else if (t.lit === '}') bD = Math.max(0, bD - 1)
      else if (t.lit === '[') brD++
      else if (t.lit === ']') brD = Math.max(0, brD - 1)
    }
    return fallback
  }

  private collectArrowParamsBefore(arrowIdx: number, end: Position) {
    const toks = this.tokens
    if (arrowIdx < 1) return

    let closeParenIdx = -1
    let colonIdx = -1
    if (toks[arrowIdx - 1].lit === ')') {
      closeParenIdx = arrowIdx - 1
    } else {
      let pD = 0
      let bD = 0
      let brD = 0
      let aD = 0
      for (let k = arrowIdx - 1; k >= 1; k--) {
        const tk = toks[k]
        if (tk.lit === ')') pD++
        else if (tk.lit === '(') {
          if (pD === 0) break
          pD--
        } else if (tk.lit === '}') bD++
        else if (tk.lit === '{') {
          if (bD === 0) break
          bD--
        } else if (tk.lit === ']') brD++
        else if (tk.lit === '[') {
          if (brD === 0) break
          brD--
        } else if (closeAngleDelta(tk.lit) > 0 && tk.lit !== '=>') aD += closeAngleDelta(tk.lit)
        else if (tk.lit === '<' && aD > 0) aD--
        else if (pD === 0 && bD === 0 && brD === 0 && aD === 0) {
          if (tk.lit === ';' || tk.lit === '=' || tk.lit === '=>') break
          if (tk.lit === ':') {
            if (toks[k - 1]?.lit === ')') {
              colonIdx = k
              closeParenIdx = k - 1
            }
            break
          }
        }
      }
    }

    if (closeParenIdx >= 0) {
      if (colonIdx >= 0) {
        for (let k = colonIdx; k < arrowIdx; k++) {
          this.declTokenIndices.add(k)
        }
      }
      const open = this.findMatchingParenBack(closeParenIdx)
      if (open >= 0) {
        let headIdx = open
        if (open > 0 && toks[open - 1]?.lit === '>') {
          let aD = 0
          let genOpen = -1
          for (let k = open - 1; k >= 0; k--) {
            const gk = toks[k]
            if (closeAngleDelta(gk.lit) > 0) aD += closeAngleDelta(gk.lit)
            else if (gk.lit === '<') {
              aD--
              if (aD === 0) {
                genOpen = k
                break
              }
            } else if (gk.lit === ';' || gk.lit === '{' || gk.lit === '}' || gk.lit === '(' || gk.lit === ')') {
              break
            }
          }
          if (genOpen >= 0) {
            this.markGenericTypeParams(genOpen, open - 1)
            headIdx = genOpen
          }
        }
        if (headIdx > 0 && toks[headIdx - 1]?.kind === 'name' && toks[headIdx - 1].lit === 'async') {
          this.declTokenIndices.add(headIdx - 1)
        }
        this.collectParamNames(open + 1, closeParenIdx, 'param', end)
      }
      return
    }

    const prev = toks[arrowIdx - 1]
    if (prev.kind === 'name' && !this.declTokenIndices.has(arrowIdx - 1)) {
      this.declTokenIndices.add(arrowIdx - 1)
      if (arrowIdx >= 2 && toks[arrowIdx - 2]?.kind === 'name' && toks[arrowIdx - 2].lit === 'async') {
        this.declTokenIndices.add(arrowIdx - 2)
      }
      this.model.locals.push({
        name: prev.lit,
        kind: 'param',
        start: { line: prev.line, col: prev.col },
        end,
        decl: { line: prev.line, col: prev.col },
      })
    }
  }

  private markGenericTypeParams(openIdx: number, closeIdx: number) {
    const toks = this.tokens
    let expectingTypeParam = true
    let constraintDepth = 0
    for (let k = openIdx; k <= closeIdx; k++) {
      this.declTokenIndices.add(k)
      const tk = toks[k]
      if (k === openIdx || k === closeIdx) continue
      if (tk.lit === ',' && constraintDepth === 0) {
        expectingTypeParam = true
        continue
      }
      if (tk.lit === 'extends' || tk.lit === '=') {
        constraintDepth++
        expectingTypeParam = false
        continue
      }
      if (tk.lit === '<' || tk.lit === '(' || tk.lit === '{' || tk.lit === '[') constraintDepth++
      else if (tk.lit === '>' || tk.lit === ')' || tk.lit === '}' || tk.lit === ']') {
        constraintDepth = Math.max(0, constraintDepth - 1)
      } else if (expectingTypeParam && tk.kind === 'name') {
        this.typeNames.add(tk.lit)
        expectingTypeParam = false
      }
    }
  }

  private findMatchingParen(openIdx: number): number {
    let depth = 0
    for (let i = openIdx; i < this.tokens.length; i++) {
      const lit = this.tokens[i].lit
      if (lit === '(') depth++
      else if (lit === ')') {
        depth--
        if (depth === 0) return i
      }
    }
    return -1
  }

  private findMatchingParenBack(closeIdx: number): number {
    let depth = 0
    for (let i = closeIdx; i >= 0; i--) {
      const lit = this.tokens[i].lit
      if (lit === ')') depth++
      else if (lit === '(') {
        depth--
        if (depth === 0) return i
      }
    }
    return -1
  }

  private findNextOpenBrace(fromIdx: number): number {
    const toks = this.tokens
    if (toks[fromIdx]?.lit === ':') {
      let braceDepth = 0
      let parenDepth = 0
      let bracketDepth = 0
      let angleDepth = 0
      let expectAtom = true
      for (let i = fromIdx + 1; i < toks.length; i++) {
        const tok = toks[i]
        if (tok.kind === 'eof') return -1
        if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
          if (tok.lit === '{') {
            if (!expectAtom) return i
            braceDepth++
            expectAtom = true
            continue
          }
          if (tok.lit === ';') return -1
        }
        if (tok.kind === 'name' || tok.lit === '=>') this.declTokenIndices.add(i)
        if (tok.lit === '{') {
          braceDepth++
          expectAtom = true
        } else if (tok.lit === '}') {
          braceDepth = Math.max(0, braceDepth - 1)
          expectAtom = false
        } else if (tok.lit === '(') {
          parenDepth++
          expectAtom = true
        } else if (tok.lit === ')') {
          parenDepth = Math.max(0, parenDepth - 1)
          expectAtom = false
        } else if (tok.lit === '[') {
          bracketDepth++
          expectAtom = true
        } else if (tok.lit === ']') {
          bracketDepth = Math.max(0, bracketDepth - 1)
          expectAtom = false
        } else if (tok.lit === '<') {
          angleDepth++
          expectAtom = true
        } else if (closeAngleDelta(tok.lit) > 0) {
          angleDepth = Math.max(0, angleDepth - closeAngleDelta(tok.lit))
          expectAtom = false
        } else if (tok.lit === '|' || tok.lit === '&' || tok.lit === '=>') {
          expectAtom = true
        } else if (tok.kind === 'name' || tok.kind === 'keyword') {
          expectAtom = false
        }
      }
      return -1
    }
    for (let i = fromIdx; i < toks.length; i++) {
      const tok = toks[i]
      if (tok.lit === '{') return i
      if (tok.lit === ';') return -1
    }
    return -1
  }

  private markTypeDeclTokens(fromIdx: number, isInterface: boolean) {
    const toks = this.tokens
    let braceDepth = 0
    let parenDepth = 0
    let bracketDepth = 0
    let angleDepth = 0
    let inBody = false
    for (let i = fromIdx; i < toks.length; i++) {
      const t = toks[i]
      if (t.kind === 'eof') break
      if (t.lit === '{') {
        braceDepth++
        inBody = true
        continue
      }
      if (t.lit === '}') {
        braceDepth = Math.max(0, braceDepth - 1)
        if (isInterface && inBody && braceDepth === 0) break
        continue
      }
      if (t.lit === '(') parenDepth++
      else if (t.lit === ')') parenDepth = Math.max(0, parenDepth - 1)
      else if (t.lit === '[') bracketDepth++
      else if (t.lit === ']') bracketDepth = Math.max(0, bracketDepth - 1)
      else if (t.lit === '<') angleDepth++
      else if (closeAngleDelta(t.lit) > 0) angleDepth = Math.max(0, angleDepth - closeAngleDelta(t.lit))

      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        if (t.lit === ';') break
        if (!isInterface && t.kind === 'keyword' && t.lit !== 'null' && t.lit !== 'void') break
      }
      if (t.kind === 'name' || t.lit === '=>') this.declTokenIndices.add(i)
    }
  }

  private skipTypeExprAfterAs(fromIdx: number): number {
    const toks = this.tokens
    let i = fromIdx
    let parenDepth = 0
    let braceDepth = 0
    let bracketDepth = 0
    let angleDepth = 0
    let expectAtom = true
    while (i < toks.length) {
      const t = toks[i]
      if (t.kind === 'eof') break
      if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        if (t.lit === '{') {
          if (!expectAtom) break
          braceDepth++
          expectAtom = true
          i++
          continue
        }
        if (t.lit === '(') {
          if (!expectAtom) break
          parenDepth++
          expectAtom = true
          i++
          continue
        }
        if (t.lit === '[') {
          bracketDepth++
          expectAtom = true
          i++
          continue
        }
        if (t.lit === '<') {
          angleDepth++
          expectAtom = true
          i++
          continue
        }
        if (t.lit === '|' || t.lit === '&' || t.lit === '.') {
          expectAtom = true
          i++
          continue
        }
        if ((t.lit === 'as' || t.lit === 'satisfies') && !expectAtom) {
          expectAtom = true
          i++
          continue
        }
        if (
          expectAtom &&
          (t.lit === 'typeof' || t.lit === 'keyof' || t.lit === 'readonly' || t.lit === 'unique' || t.lit === 'infer' || t.lit === '-')
        ) {
          expectAtom = true
          i++
          continue
        }
        if (
          expectAtom &&
          (t.kind === 'name' ||
            t.kind === 'string' ||
            t.kind === 'number' ||
            t.lit === 'const' ||
            t.lit === 'void' ||
            t.lit === 'null' ||
            t.lit === 'true' ||
            t.lit === 'false')
        ) {
          expectAtom = false
          i++
          continue
        }
        break
      }
      if (t.lit === '(') parenDepth++
      else if (t.lit === ')') {
        parenDepth = Math.max(0, parenDepth - 1)
        expectAtom = false
      } else if (t.lit === '{') braceDepth++
      else if (t.lit === '}') {
        braceDepth = Math.max(0, braceDepth - 1)
        expectAtom = false
      } else if (t.lit === '[') bracketDepth++
      else if (t.lit === ']') {
        bracketDepth = Math.max(0, bracketDepth - 1)
        expectAtom = false
      } else if (t.lit === '<') angleDepth++
      else if (closeAngleDelta(t.lit) > 0) {
        angleDepth = Math.max(0, angleDepth - closeAngleDelta(t.lit))
        expectAtom = false
      }
      i++
    }
    return i - 1
  }

  private skipAngles(openIdx: number, registerTypeParams = false): number {
    let depth = 0
    for (let i = openIdx; i < this.tokens.length; i++) {
      const lit = this.tokens[i].lit
      if (lit === '<') depth++
      else if (closeAngleDelta(lit) > 0) {
        depth = Math.max(0, depth - closeAngleDelta(lit))
        if (depth === 0) {
          if (registerTypeParams) this.markGenericTypeParams(openIdx, i)
          else {
            for (let k = openIdx; k <= i; k++) this.declTokenIndices.add(k)
          }
          return i + 1
        }
      }
    }
    return openIdx
  }

  private findMatchingTypeArgsAngle(openIdx: number): number {
    const toks = this.tokens
    let depth = 0
    let pD = 0
    let bD = 0
    let brD = 0
    for (let i = openIdx; i < toks.length; i++) {
      const t = toks[i]
      if (t.kind === 'eof') return -1
      if (t.lit === '=>') continue
      if (t.lit === '(') pD++
      else if (t.lit === ')') {
        pD--
        if (pD < 0) return -1
      } else if (t.lit === '{') bD++
      else if (t.lit === '}') {
        bD--
        if (bD < 0) return -1
      } else if (t.lit === '[') brD++
      else if (t.lit === ']') {
        brD--
        if (brD < 0) return -1
      } else if (pD === 0 && bD === 0 && brD === 0 && (t.lit === ';' || t.lit === '&&' || t.lit === '||')) {
        return -1
      } else if (t.lit === '<') {
        depth++
      } else if (closeAngleDelta(t.lit) > 0) {
        depth -= closeAngleDelta(t.lit)
        if (depth <= 0) return i
      }
    }
    return -1
  }

  private collectParamNames(fromIdx: number, toIdx: number, kind: LocalKind, end: Position) {
    if (toIdx < 0) return
    const toks = this.tokens
    let expectingName = true
    let typeColonDepth = 0
    let parenDepth = 0
    let braceDepth = 0
    let bracketDepth = 0
    let angleDepth = 0
    const paramModifiers = new Set(['public', 'private', 'protected', 'readonly', 'override'])
    for (let i = fromIdx; i < toIdx; i++) {
      const t = toks[i]
      if (t.lit === '(') parenDepth++
      else if (t.lit === ')') parenDepth = Math.max(0, parenDepth - 1)
      else if (t.lit === '{') braceDepth++
      else if (t.lit === '}') braceDepth = Math.max(0, braceDepth - 1)
      else if (t.lit === '[') bracketDepth++
      else if (t.lit === ']') bracketDepth = Math.max(0, bracketDepth - 1)
      else if (t.lit === '<' && typeColonDepth > 0) angleDepth++
      else if (closeAngleDelta(t.lit) > 0 && typeColonDepth > 0 && angleDepth > 0) {
        angleDepth = Math.max(0, angleDepth - closeAngleDelta(t.lit))
      }

      if (t.lit === ':' && parenDepth === 0 && angleDepth === 0) {
        if (braceDepth === 0 && bracketDepth === 0) {
          typeColonDepth++
          expectingName = false
          continue
        }
      }
      if (t.lit === ',' && parenDepth === 0 && angleDepth === 0) {
        if (braceDepth === 0 && bracketDepth === 0) {
          expectingName = true
          typeColonDepth = 0
          continue
        }
        if (typeColonDepth === 0) {
          expectingName = true
          continue
        }
      }
      if (t.lit === '=' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        expectingName = false
        typeColonDepth = 0
        continue
      }
      if (typeColonDepth > 0) {
        if (t.kind === 'name' || t.lit === '=>') this.declTokenIndices.add(i)
        continue
      }
      if (expectingName && t.kind === 'name') {
        if (braceDepth === 0 && bracketDepth === 0 && paramModifiers.has(t.lit) && toks[i + 1]?.kind === 'name') {
          this.declTokenIndices.add(i)
          continue
        }
        if (braceDepth > 0 && toks[i + 1]?.lit === ':') {
          this.declTokenIndices.add(i)
          if (toks[i + 2]?.kind === 'name') {
            const alias = toks[i + 2]
            this.declTokenIndices.add(i + 2)
            this.model.locals.push({
              name: alias.lit,
              kind,
              start: { line: alias.line, col: alias.col },
              end,
              decl: { line: alias.line, col: alias.col },
            })
            expectingName = false
            i += 2
            continue
          }
        }
        this.declTokenIndices.add(i)
        this.model.locals.push({
          name: t.lit,
          kind,
          start: { line: t.line, col: t.col },
          end,
          decl: { line: t.line, col: t.col },
        })
        expectingName = false
      }
    }
  }

  private collectVarBindings(startIdx: number, kind: LocalKind, depth: number, scopeEnd: Position) {
    const toks = this.tokens
    let i = startIdx
    let braceDepth = 0
    let bracketDepth = 0
    let parenDepth = 0
    let angleDepth = 0
    let expectingName = true
    let inType = false

    while (i < toks.length) {
      const t = toks[i]
      if (t.kind === 'eof') break
      if (braceDepth === 0 && bracketDepth === 0 && parenDepth === 0 && angleDepth === 0) {
        if (t.lit === ';' || t.lit === '=' || t.lit === ')' || (t.kind === 'name' && (t.lit === 'in' || t.lit === 'of'))) {
          break
        }
        if (t.kind === 'keyword') break
      }
      if (t.lit === '{') braceDepth++
      else if (t.lit === '}') braceDepth = Math.max(0, braceDepth - 1)
      else if (t.lit === '[') bracketDepth++
      else if (t.lit === ']') bracketDepth = Math.max(0, bracketDepth - 1)
      else if (t.lit === '(' && inType) parenDepth++
      else if (t.lit === ')' && inType) parenDepth = Math.max(0, parenDepth - 1)
      else if (t.lit === '<' && inType) angleDepth++
      else if (closeAngleDelta(t.lit) > 0 && inType && angleDepth > 0) {
        angleDepth = Math.max(0, angleDepth - closeAngleDelta(t.lit))
      }

      if (t.lit === ':' && braceDepth === 0 && bracketDepth === 0 && parenDepth === 0 && angleDepth === 0) {
        inType = true
        expectingName = false
        i++
        continue
      }
      if (t.lit === ',' && parenDepth === 0 && angleDepth === 0) {
        if (braceDepth === 0 && bracketDepth === 0) {
          inType = false
          expectingName = true
          i++
          continue
        }
        if (!inType) {
          expectingName = true
          i++
          continue
        }
      }
      if (!inType && expectingName && t.kind === 'name') {
        if (braceDepth > 0 && toks[i + 1]?.lit === ':') {
          this.declTokenIndices.add(i)
          if (toks[i + 2]?.kind === 'name') {
            const alias = toks[i + 2]
            this.declTokenIndices.add(i + 2)
            if (depth === 0 && kind === 'local') {
              this.model.globals.add(alias.lit)
              if (alias.lit === 'loop') this.topLevelLoop = true
            }
            this.model.locals.push({
              name: alias.lit,
              kind,
              start: { line: alias.line, col: alias.col },
              end: scopeEnd,
              decl: { line: alias.line, col: alias.col },
            })
            expectingName = false
            i += 3
            continue
          }
        }
        this.declTokenIndices.add(i)
        if (depth === 0 && kind === 'local') {
          this.model.globals.add(t.lit)
          if (t.lit === 'loop') this.topLevelLoop = true
        }
        this.model.locals.push({
          name: t.lit,
          kind,
          start: { line: t.line, col: t.col },
          end: scopeEnd,
          decl: { line: t.line, col: t.col },
        })
        expectingName = braceDepth > 0 || bracketDepth > 0
      } else if (inType && (t.kind === 'name' || t.lit === '=>')) {
        this.declTokenIndices.add(i)
      }
      i++
    }
  }

  /** Second pass: validate prelude calls, capabilities, yields, return-from-loop, and globals. */
  analyzeRefs() {
    const toks = this.tokens
    let toolSites: ReturnType<typeof registrations> | undefined
    const funcDepthStack: number[] = []
    let inLoopBody = false
    const braceInLoop: boolean[] = []

    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]
      if (t.kind === 'eof') break

      if (t.lit === '{') {
        funcDepthStack.push(this.funcBraces.has(i) ? 1 : 0)
        const opensLoop = this.loopBodyBraces.has(i)
        braceInLoop.push(inLoopBody)
        if (opensLoop) inLoopBody = true
        continue
      }
      if (t.lit === '}') {
        funcDepthStack.pop()
        inLoopBody = braceInLoop.pop() ?? false
        continue
      }

      const funcDepth = funcDepthStack.reduce((sum, v) => sum + v, 0)

      if (t.kind === 'keyword' && t.lit === 'return') {
        // Warn when returning from the top-level loop() itself (funcDepth === 1 while inLoopBody).
        if (inLoopBody && funcDepth === 1) {
          this.diag(t, SeverityWarning, 'api.return-loop', i18n('script.diag.returnFromLoop'))
        }
        continue
      }

      if (t.kind !== 'name' || this.declTokenIndices.has(i)) continue

      // Property access after `.` or `?.`: handled from its root identifier.
      const prev = i > 0 ? toks[i - 1] : null
      if (prev && (prev.lit === '.' || prev.lit === '?.')) continue

      // Object literal key `{ foo: bar }` or TS annotation `: Type`.
      const next = toks[i + 1]
      if ((prev?.lit === '{' || prev?.lit === ',') && (next?.lit === ':' || next?.lit === '?:')) continue
      if (prev?.lit === ':' && this.typeNames.has(t.lit)) continue

      // TypeScript `expr as Type` / `expr as const` / `expr satisfies Type`
      if (
        (t.lit === 'as' || t.lit === 'satisfies') &&
        prev &&
        prev.lit !== '.' &&
        prev.lit !== '?.' &&
        (prev.kind === 'name' ||
          (prev.kind === 'string' && !prev.lit.endsWith('${')) ||
          prev.kind === 'number' ||
          prev.lit === ')' ||
          prev.lit === ']' ||
          prev.lit === '}' ||
          prev.lit === 'true' ||
          prev.lit === 'false' ||
          prev.lit === 'null' ||
          prev.lit === 'this' ||
          prev.lit === '!') &&
        !this.localInScope(t.lit, t.line, t.col) &&
        next &&
        (next.kind === 'name' ||
          next.kind === 'string' ||
          next.kind === 'number' ||
          next.lit === '{' ||
          next.lit === '[' ||
          next.lit === '(' ||
          next.lit === 'const' ||
          next.lit === 'void' ||
          next.lit === 'null' ||
          next.lit === 'true' ||
          next.lit === 'false' ||
          next.lit === 'typeof' ||
          next.lit === 'keyof' ||
          next.lit === 'readonly' ||
          next.lit === 'unique' ||
          next.lit === '-')
      ) {
        i = this.skipTypeExprAfterAs(i + 1)
        continue
      }

      const rootName = t.lit
      const local = this.localInScope(rootName, t.line, t.col)

      const parts: Token[] = [t]
      let endIdx = i
      while (
        endIdx + 2 < toks.length &&
        (toks[endIdx + 1].lit === '.' || toks[endIdx + 1].lit === '?.') &&
        toks[endIdx + 2].kind === 'name'
      ) {
        parts.push(toks[endIdx + 2])
        endIdx += 2
      }
      let callCheckIdx = endIdx + 1
      if (toks[callCheckIdx]?.lit === '<') {
        const closeAngle = this.findMatchingTypeArgsAngle(callCheckIdx)
        if (closeAngle >= 0) {
          const afterAngle = toks[closeAngle + 1]
          if (afterAngle?.lit === '(' || afterAngle?.kind === 'string') {
            endIdx = closeAngle
            callCheckIdx = closeAngle + 1
          }
        }
      }
      const afterChain = toks[callCheckIdx]
      const isCall = afterChain?.lit === '('

      if (local) {
        i = endIdx
        continue
      }

      const unavailKey = unavailableGlobals.get(rootName)
      if (unavailKey && !this.model.globals.has(rootName)) {
        this.diag(t, SeverityWarning, 'sandbox.unavailable', i18n(unavailKey))
        i = endIdx
        continue
      }

      if (isGlobalName(rootName)) {
        this.checkPreludeChain(parts, funcDepth, isCall)
        if (isCall && parts.length === 2 && rootName === 'tool' && parts[1].lit === 'set') {
          toolSites ??= registrations(this.model.source)
          const end = this.findMatchingParen(callCheckIdx)
          const seen = new Set<string>()
          for (let k = callCheckIdx + 1; k < end; k++) {
            const tok = toks[k]
            if (tok.kind !== 'string') continue
            const at = this.model.text.toUtf16(tok.start)
            // Nested tool.builtin calls are checked separately below.
            const item = toolSites.find((r) => r.kind === 'set' && r.from === at)
            if (!item?.id) continue
            for (const id of expandRegistrationIds(item.id, item.options) ?? []) {
              const cap = standardCatalog.tools[id].capability
              if (cap === 'tools' || seen.has(cap) || !this.missingCapability(cap)) continue
              seen.add(cap)
              this.diag(tok, SeverityWarning, 'capability.missing',
                i18n('script.diag.capabilityMissing', { path: item.id, capability: quote(cap) }), cap)
            }
          }
        }
        if (isCall && parts.length === 2 && rootName === 'tool' && ['use', 'builtin'].includes(parts[1].lit)) {
          const arg = toks[callCheckIdx + 1]
          const name = arg?.kind === 'string' && /^["'][a-z_.]+["']$/.test(arg.lit) ? arg.lit.slice(1, -1) : ''
          if (name) {
            toolSites ??= registrations(this.model.source)
            const at = this.model.text.toUtf16(arg.start)
            const matchingReg = toolSites.find((r) => r.id === name && r.from <= at && r.to > at)
            const expanded = matchingReg ? expandRegistrationIds(matchingReg.id, matchingReg.options) : null
            const entries = expanded
              ? expanded.map((id) => standardCatalog.tools[id])
              : name in standardCatalog.tools
                ? [standardCatalog.tools[name as keyof typeof standardCatalog.tools]]
                : []
            for (const cap of new Set(entries.map((spec) => spec.capability))) {
              if (cap !== 'tools' && this.missingCapability(cap)) {
                this.diag(arg, SeverityWarning, 'capability.missing',
                  i18n('script.diag.capabilityMissing', { path: name, capability: quote(cap) }), cap)
              }
            }
          }
        }
        if (isCall && parts.length === 2 && parts[0].lit === 'session' && parts[1].lit === 'send') {
          this.checkSessionSendCall(parts, i, callCheckIdx)
        }
        i = endIdx
        continue
      }

      if (
        isCall &&
        parts.length === 2 &&
        this.model.importedSymbols?.some((s) => s.name === rootName && s.fromFile === 'package:sandclave:loops/v1')
      ) {
        for (const cap of loopCapabilities(parts[1].lit)) {
          if (this.missingCapability(cap)) {
            this.diag(parts[1], SeverityWarning, 'capability.missing',
              i18n('script.diag.capabilityMissing', { path: rootName + '.' + parts[1].lit, capability: quote(cap) }), cap)
          }
        }
        // Check if options object includes non-empty tools array: tools: ["..."]
        let depth = 1
        for (let k = callCheckIdx + 1; k < toks.length && depth > 0; k++) {
          const tk = toks[k]
          if (tk.lit === '(') depth++
          else if (tk.lit === ')') depth--
          else if (
            depth === 1 &&
            tk.kind === 'name' &&
            tk.lit === 'tools' &&
            toks[k + 1]?.lit === ':' &&
            toks[k + 2]?.lit === '[' &&
            toks[k + 3]?.lit !== ']'
          ) {
            if (this.missingCapability('tools')) {
              this.diag(tk, SeverityWarning, 'capability.missing',
                i18n('script.diag.capabilityMissing', { path: `${rootName}.${parts[1].lit}`, capability: quote('tools') }), 'tools')
            }
            break
          }
        }
      }

      if (!isKnownGlobal(rootName) && !this.model.globals.has(rootName) && !this.typeNames.has(rootName)) {
        if (!this.allowUnknownGlobals) {
          const candidates = [...globalNames(), ...stdlibGlobals, ...this.model.globals, ...this.localNamesAt(t.line, t.col)]
          const s = suggest(rootName, candidates)
          this.diag(
            t,
            SeverityWarning,
            'global.unknown',
            s
              ? i18n('script.diag.unknownGlobalSuggest', { name: quote(rootName), suggestion: quote(s) })
              : i18n('script.diag.unknownGlobal', { name: quote(rootName) }),
          )
        }
      }
      i = endIdx
    }
  }

  private checkSessionSendCall(parts: Token[], startIdx: number, openParenIdx: number) {
    const toks = this.tokens
    const firstArg = toks[openParenIdx + 1]
    if (firstArg?.lit === '{') {
      this.diag(firstArg, SeverityError, 'api.send-object', i18n('script.diag.sendObject'))
    }
    const closeParenIdx = this.findCallCloseParen(openParenIdx)
    if (closeParenIdx < 0) return
    const prev = startIdx > 0 ? toks[startIdx - 1] : undefined
    const next = toks[closeParenIdx + 1]
    const cmpOps = new Set(['!==', '===', '!=', '==', '<', '>', '<=', '>='])
    const captured =
      prev?.lit === '=' ||
      prev?.lit === '!' ||
      prev?.lit === 'return' ||
      (prev !== undefined && cmpOps.has(prev.lit)) ||
      (next !== undefined && cmpOps.has(next.lit))
    if (captured) {
      this.diag(parts[parts.length - 1], SeverityWarning, 'api.void-return', i18n('script.diag.voidReturn'))
    }
  }

  private findCallCloseParen(openIdx: number): number {
    let depth = 0
    for (let j = openIdx; j < this.tokens.length; j++) {
      const lit = this.tokens[j].lit
      if (lit === '(') depth++
      else if (lit === ')') {
        depth--
        if (depth === 0) return j
      }
    }
    return -1
  }

  private checkPreludeChain(parts: Token[], funcDepth: number, isCall: boolean) {
    const rootTok = parts[0]
    let matchedPath = rootTok.lit
    let entry = lookup(matchedPath)

    for (let k = 1; k < parts.length; k++) {
      const nextPath = `${matchedPath}.${parts[k].lit}`
      const candidate = lookup(nextPath)
      if (!candidate) {
        if (entry?.kind === 'table') {
          const parentTok = parts[k]
          const s = suggest(parts[k].lit, fieldNames(matchedPath))
          const msg = s
            ? i18n('script.diag.unknownFieldSuggest', {
                field: quote(parts[k].lit),
                parent: quote(matchedPath),
                suggestion: quote(s),
              })
            : i18n('script.diag.unknownField', { field: quote(parts[k].lit), parent: quote(matchedPath) })
          this.diag(parentTok, SeverityWarning, 'field.unknown', msg)
          return
        }
        break
      }
      matchedPath = nextPath
      entry = candidate
    }

    if (!entry) return
    if (matchedPath === 'af.op') {
      this.diag(rootTok, SeverityInfo, 'api.af-op', i18n('script.diag.afOp'))
    }
    if (entry.maintenance) {
      this.diag(rootTok, SeverityWarning, 'api.maintenance-only', i18n('script.diag.maintenanceOnly', { path: matchedPath }))
    }
    if (entry.capability && this.missingCapability(entry.capability)) {
      this.diag(
        rootTok,
        SeverityWarning,
        'capability.missing',
        i18n('script.diag.capabilityMissing', { path: matchedPath, capability: quote(entry.capability) }),
        entry.capability,
      )
    }
    if (entry.yields && isCall && funcDepth === 0) {
      this.diag(rootTok, SeverityError, 'api.top-level-yield', i18n('script.diag.topLevelYield', { path: matchedPath }))
    }
  }

  private missingCapability(cap: string): boolean {
    if (!this.ctx.capabilities) return false
    return !this.ctx.capabilities.includes(cap)
  }

  private localInScope(name: string, line: number, col: number): Local | undefined {
    const pos = { line, col }
    for (let i = this.model.locals.length - 1; i >= 0; i--) {
      const l = this.model.locals[i]
      if (l.name !== name) continue
      if (pos.line < l.start.line || (pos.line === l.start.line && pos.col < l.start.col)) continue
      if (pos.line > l.end.line || (pos.line === l.end.line && pos.col > l.end.col)) continue
      return l
    }
    return undefined
  }

  private localNamesAt(line: number, col: number): string[] {
    const out: string[] = []
    for (const l of this.model.locals) {
      if (line < l.start.line || (line === l.start.line && col < l.start.col)) continue
      if (line > l.end.line || (line === l.end.line && col > l.end.col)) continue
      out.push(l.name)
    }
    return out
  }

  entryPointDiagnostics(): Diagnostic[] {
    if (this.topLevelLoop) return []
    if (this.nestedLoopTok) {
      return [
        {
          line: this.nestedLoopTok.line,
          col: this.nestedLoopTok.col,
          endLine: this.nestedLoopTok.endLine,
          endCol: this.nestedLoopTok.endCol,
          severity: SeverityWarning,
          code: 'entry.local-loop',
          message: i18n('script.diag.localLoop'),
        },
      ]
    }
    return [
      {
        line: this.eofPos.line,
        col: this.eofPos.col,
        endLine: this.eofPos.line,
        endCol: this.eofPos.col,
        severity: SeverityError,
        code: 'entry.missing-loop',
        message: i18n('script.diag.missingLoop'),
      },
    ]
  }
}
