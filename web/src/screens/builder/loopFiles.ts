// Pure helpers for managing multi-file loop bundles in Builder and Projects.
import { extractTopLevelSymbols } from '@/script/project'

export interface FileTreeNode {
  name: string
  path: string
  isDir: boolean
  children?: FileTreeNode[]
}

const VALID_PATH_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.(?:ts|js)$/
const WELL_KNOWN_ENTRY_NAMES = ['loop.ts', 'index.ts', 'main.ts', 'loop.js', 'index.js', 'main.js']
const ENTRY_BASE_RE = /(?:^|[_-])(loop|main|index)\.(ts|js)$/i

function fileDefinesLoop(source: string): boolean {
  return extractTopLevelSymbols(source, '').some((s) => s.name === 'loop' && (s.kind === 'function' || s.kind === 'variable'))
}

function looksLikeEntryName(filePath: string): boolean {
  const base = filePath.split('/').pop() ?? filePath
  return ENTRY_BASE_RE.test(base)
}

/**
 * Infers the entry loop file of a multi-file bundle, preferring files that
 * actually declare `loop()` and well-known entry names (e.g. `loop.ts`,
 * `90_loop.ts`) over an alphabetical-first fallback like `00_types.ts`.
 */
export function inferLoopEntry(files: Record<string, string>, reportedEntry?: string): string {
  const keys = Object.keys(files).sort()
  if (keys.length === 0) return reportedEntry || 'loop.ts'

  const pickBest = (): string => {
    const loopKeys = keys.filter((k) => fileDefinesLoop(files[k] ?? ''))
    if (loopKeys.length > 0) {
      for (const candidate of WELL_KNOWN_ENTRY_NAMES) {
        if (loopKeys.includes(candidate)) return candidate
      }
      for (let i = loopKeys.length - 1; i >= 0; i--) {
        if (looksLikeEntryName(loopKeys[i])) return loopKeys[i]
      }
      return loopKeys[loopKeys.length - 1]
    }
    for (const candidate of WELL_KNOWN_ENTRY_NAMES) {
      if (candidate in files) return candidate
    }
    for (let i = keys.length - 1; i >= 0; i--) {
      if (looksLikeEntryName(keys[i])) return keys[i]
    }
    return keys[keys.length - 1]
  }

  if (reportedEntry && reportedEntry in files) {
    if (fileDefinesLoop(files[reportedEntry] ?? '')) return reportedEntry
    const looksLikeOldFallback =
      reportedEntry === keys[0] &&
      keys.length > 1 &&
      !WELL_KNOWN_ENTRY_NAMES.includes(reportedEntry)
    if (looksLikeOldFallback) {
      const best = pickBest()
      if (best !== reportedEntry && (fileDefinesLoop(files[best] ?? '') || looksLikeEntryName(best))) {
        return best
      }
    }
    return reportedEntry
  }

  return pickBest()
}

export function normalizeRelPath(raw: string): string {
  return raw
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/')
}

export function validateRelPath(raw: string, existing?: Record<string, string>): string | null {
  const p = normalizeRelPath(raw)
  if (!p) return 'builder.loopFilePathRequired'
  if (p.startsWith('/') || p.includes('..') || p === 'manifest.yaml' || p === 'manifest.yml') {
    return 'builder.loopFilePathInvalid'
  }
  if (p.endsWith('.d.ts') || !VALID_PATH_RE.test(p)) {
    return 'builder.loopFilePathExt'
  }
  if (existing && p in existing) {
    return 'builder.loopFileExists'
  }
  return null
}

export function starterModuleSource(filePath: string, preludeVersion = 2): string {
  const stem = filePath.split('/').pop()?.replace(/\.(ts|js)$/, '') || 'helper'
  const fnName = stem.replace(/[^A-Za-z0-9_$]/g, '_') || 'helper'
  return `// af-prelude-version: ${preludeVersion}\nexport function ${fnName}(input: string): string {\n  return input\n}\n`
}

export function convertSingleToBundle(
  singleSrc: string,
  entryName = 'loop.ts',
): { files: Record<string, string>; entry: string } {
  return {
    files: { [entryName]: singleSrc },
    entry: entryName,
  }
}

export function addBundleFile(
  files: Record<string, string>,
  rawPath: string,
  content?: string,
): { files: Record<string, string>; path: string } | { errorKey: string } {
  const path = normalizeRelPath(rawPath)
  const err = validateRelPath(path, files)
  if (err) return { errorKey: err }
  return {
    files: { ...files, [path]: content ?? starterModuleSource(path) },
    path,
  }
}

export function renameBundleFile(
  files: Record<string, string>,
  oldPath: string,
  rawNewPath: string,
  entry: string,
): { files: Record<string, string>; entry: string; newPath: string } | { errorKey: string } {
  const newPath = normalizeRelPath(rawNewPath)
  if (newPath === oldPath) return { files, entry, newPath }
  const err = validateRelPath(newPath, files)
  if (err) return { errorKey: err }
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(files)) {
    next[k === oldPath ? newPath : k] = v
  }
  return {
    files: next,
    entry: entry === oldPath ? newPath : entry,
    newPath,
  }
}

export function deleteBundleFile(
  files: Record<string, string>,
  targetPath: string,
  entry: string,
): { files: Record<string, string>; entry: string; nextActive: string } | null {
  const keys = Object.keys(files).filter((k) => k !== targetPath).sort()
  if (keys.length === 0) return null
  const next: Record<string, string> = {}
  for (const k of keys) next[k] = files[k]
  const nextEntry = entry === targetPath ? inferLoopEntry(next) : entry
  return { files: next, entry: nextEntry, nextActive: nextEntry }
}

export function buildFileTree(files: Record<string, string>): FileTreeNode[] {
  const root: FileTreeNode[] = []
  const dirMap = new Map<string, FileTreeNode>()

  const ensureDir = (dirPath: string): FileTreeNode[] => {
    if (!dirPath) return root
    const existing = dirMap.get(dirPath)
    if (existing) return existing.children!
    const parts = dirPath.split('/')
    const name = parts[parts.length - 1]
    const parentPath = parts.slice(0, -1).join('/')
    const parentChildren = ensureDir(parentPath)
    const node: FileTreeNode = { name, path: dirPath, isDir: true, children: [] }
    dirMap.set(dirPath, node)
    parentChildren.push(node)
    return node.children!
  }

  for (const filePath of Object.keys(files).sort()) {
    const parts = filePath.split('/')
    const name = parts[parts.length - 1]
    const dirPath = parts.slice(0, -1).join('/')
    const parentChildren = ensureDir(dirPath)
    parentChildren.push({ name, path: filePath, isDir: false })
  }

  const sortNodes = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const n of nodes) {
      if (n.children) sortNodes(n.children)
    }
  }
  sortNodes(root)
  return root
}

export function relativeImportSnippet(fromFile: string, toFile: string): string {
  const fromParts = fromFile.split('/').slice(0, -1)
  const toParts = toFile.split('/')
  let common = 0
  while (common < fromParts.length && common < toParts.length - 1 && fromParts[common] === toParts[common]) {
    common++
  }
  const ups = fromParts.length - common
  const prefix = ups === 0 ? './' : '../'.repeat(ups)
  const rel = (prefix + toParts.slice(common).join('/')).replace(/\.(ts|js)$/, '')
  return `// af-import: ${rel}`
}
