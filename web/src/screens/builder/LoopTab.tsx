// The Loop tab: the TypeScript/JS editor with language intelligence, optional
// multi-file folder explorer, a one-line verdict beside the title, and issues
// as a clickable list that jumps to the line.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { startCompletion } from '@codemirror/autocomplete'
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  List,
  Plus,
  Star,
  Trash2,
} from 'lucide-react'
import { Button, Chip, CopyButton, Dot, IconButton, Input, cx, toneText, type Tone } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { t } from '@/i18n'
import type { ScriptDiagnostic, Severity } from '@/script'
import { EditorFrame } from './EditorFrame'
import {
  addBundleFile,
  buildFileTree,
  convertSingleToBundle,
  deleteBundleFile,
  relativeImportSnippet,
  type FileTreeNode,
} from './loopFiles'
import { loopStatus } from './model'

const SEVERITY_TONE: Record<Severity, Tone> = { error: 'danger', warning: 'warning', info: 'accent', hint: 'neutral' }
const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 }

export function LoopTab({
  source,
  onChange,
  extensions,
  diagnostics,
  checking,
  failure,
  active,
  onInsertDirective,
  onEnableCapability,
  loopFiles,
  loopEntry,
  activeFile,
  onSelectFile,
  onChangeFiles,
  onChangeEntry,
}: {
  source: string
  onChange: (text: string) => void
  extensions: Extension[]
  diagnostics: ScriptDiagnostic[]
  /** True while an edit is waiting for the next analysis pass. */
  checking: boolean
  /** Set when the analyzer itself failed. */
  failure: string
  /** Whether this tab is the visible one. */
  active: boolean
  onInsertDirective?: () => void
  onEnableCapability?: (capability: string) => void
  loopFiles?: Record<string, string> | null
  loopEntry?: string
  activeFile?: string
  onSelectFile?: (file: string) => void
  onChangeFiles?: (files: Record<string, string> | null, nextActive?: string, nextEntry?: string) => void
  onChangeEntry?: (entry: string) => void
}) {
  const view = useRef<EditorView | null>(null)
  const [open, setOpen] = useState(true)
  const [addingFile, setAddingFile] = useState(false)
  const [newFilePath, setNewFilePath] = useState('')
  const [newFileErr, setNewFileErr] = useState('')
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({})
  const status = loopStatus(diagnostics, checking, failure)

  const multi = !!loopFiles && Object.keys(loopFiles).length > 0
  const currentFile = multi ? (activeFile && activeFile in loopFiles! ? activeFile : loopEntry || Object.keys(loopFiles!).sort()[0]) : 'loop.ts'
  const currentSource = multi ? (loopFiles![currentFile] ?? '') : source
  const tree = useMemo(() => (multi ? buildFileTree(loopFiles!) : []), [multi, loopFiles])

  // Selecting the tab puts the caret back in the loop, as the desktop does.
  useEffect(() => {
    if (!active) return
    const v = view.current
    if (!v) return
    v.requestMeasure()
    v.focus()
  }, [active, currentFile])

  const jump = (d: ScriptDiagnostic) => {
    const v = view.current
    if (!v) return
    const len = v.state.doc.length
    const from = Math.min(Math.max(d.from, 0), len)
    const to = Math.min(Math.max(d.to, from), len)
    v.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
    v.focus()
  }

  const handleEditorChange = (text: string) => {
    if (multi && onChangeFiles) {
      onChangeFiles({ ...loopFiles!, [currentFile]: text }, currentFile, loopEntry)
    } else {
      onChange(text)
    }
  }

  const handleStartAddFile = () => {
    setNewFilePath('lib/helpers.ts')
    setNewFileErr('')
    setAddingFile(true)
  }

  const handleConfirmAddFile = () => {
    if (!onChangeFiles) return
    const base = multi ? loopFiles! : convertSingleToBundle(source).files
    const entry = multi ? (loopEntry || 'loop.ts') : 'loop.ts'
    const res = addBundleFile(base, newFilePath)
    if ('errorKey' in res) {
      setNewFileErr(t(res.errorKey))
      return
    }
    setAddingFile(false)
    setNewFileErr('')
    onChangeFiles(res.files, res.path, entry)
    onSelectFile?.(res.path)
  }

  const handleDeleteFile = (file: string) => {
    if (!multi || !onChangeFiles) return
    const res = deleteBundleFile(loopFiles!, file, loopEntry || '')
    if (!res) return
    onChangeFiles(res.files, res.nextActive, res.entry)
    onSelectFile?.(res.nextActive)
  }

  const handleCollapseToSingle = () => {
    if (!multi || !onChangeFiles) return
    const keys = Object.keys(loopFiles!)
    if (keys.length !== 1) return
    onChange(loopFiles![keys[0]] ?? '')
    onChangeFiles(null)
  }

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.isDir) {
        const collapsed = !!collapsedDirs[node.path]
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => setCollapsedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="flex h-6 w-full items-center gap-1 pr-2 text-left text-xs text-muted hover:bg-hover hover:text-text"
            >
              {collapsed ? <ChevronRight className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
              {collapsed ? <Folder className="size-3.5 shrink-0 text-accent" /> : <FolderOpen className="size-3.5 shrink-0 text-accent" />}
              <span className="truncate font-mono">{node.name}</span>
            </button>
            {!collapsed && node.children && renderTreeNodes(node.children, depth + 1)}
          </div>
        )
      }
      const isSelected = node.path === currentFile
      const isEntry = node.path === loopEntry
      return (
        <div
          key={node.path}
          style={{ paddingLeft: `${12 + depth * 12}px` }}
          className={cx(
            'group flex h-6 items-center gap-1 pr-1 text-xs',
            isSelected ? 'bg-tone-accent/60 text-text font-medium' : 'text-muted hover:bg-hover hover:text-text',
          )}
        >
          <button
            type="button"
            onClick={() => onSelectFile?.(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none"
          >
            <FileCode2 className="size-3.5 shrink-0" />
            <span className="truncate font-mono">{node.name}</span>
          </button>
          {isEntry && (
            <span title={t('builder.entryFileBadge')} className="shrink-0 text-accent">
              <Star className="size-3 fill-current" />
            </span>
          )}
          {!isEntry && onChangeEntry && (
            <button
              type="button"
              onClick={() => onChangeEntry(node.path)}
              title={t('builder.setAsEntry')}
              className="hidden shrink-0 text-faint hover:text-accent group-hover:inline-flex"
            >
              <Star className="size-3" />
            </button>
          )}
          {Object.keys(loopFiles!).length > 1 && (
            <button
              type="button"
              onClick={() => handleDeleteFile(node.path)}
              title={t('common.delete')}
              className="hidden shrink-0 text-faint hover:text-danger group-hover:inline-flex"
            >
              <Trash2 className="size-3" />
            </button>
          )}
        </div>
      )
    })

  const issues = [...diagnostics].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.from - b.from)

  return (
    <EditorFrame
      title={t('builder.loopTitle')}
      hint={t('builder.loopHint')}
      actions={
        <>
          <span className="mr-1 flex min-w-0 items-center gap-1.5" role="status">
            <Dot tone={status.tone} />
            <span className={cx('truncate text-xs', status.tone === 'neutral' ? 'text-muted' : toneText(status.tone))}>{status.text}</span>
          </span>
          {onChangeFiles && (
            <Button size="sm" icon={Plus} onClick={handleStartAddFile}>
              {t('builder.addLoopFile')}
            </Button>
          )}
          <CopyButton text={currentSource} what={t('builder.whatLoop')} size="md" />
          <IconButton
            icon={List}
            label={t('builder.preludeApi')}
            onClick={() => {
              const v = view.current
              if (!v) return
              v.focus()
              startCompletion(v)
            }}
          />
        </>
      }
      footer={
        issues.length > 0 ? (
          <div className="shrink-0 border-t border-line">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="flex h-7 w-full items-center gap-1.5 px-3 text-left text-xs font-semibold text-faint hover:text-text"
            >
              {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              {t('builder.issues')}
              <span className="font-mono normal-case tracking-normal">{issues.length}</span>
            </button>
            {open && (
              <ul className="max-h-40 overflow-y-auto pb-1.5">
                {issues.map((d, i) => (
                  <li key={`${d.from}:${d.to}:${d.code ?? ''}:${i}`}>
                    <div className="flex w-full items-center gap-2 px-3 py-1 hover:bg-hover">
                      <button
                        type="button"
                        onClick={() => jump(d)}
                        title={t('builder.jumpToLine')}
                        className="flex min-w-0 flex-1 items-baseline gap-2 text-left text-xs focus-visible:outline-none"
                      >
                        <Dot tone={SEVERITY_TONE[d.severity]} className="translate-y-[-1px] self-center" />
                        <span className="w-12 shrink-0 font-mono text-xs text-faint">L{d.line}</span>
                        <span className="min-w-0 flex-1 break-words text-text">{d.message}</span>
                        {d.code && <Chip>{d.code}</Chip>}
                      </button>
                      {d.code === 'prelude.missing-directive' && onInsertDirective && (
                        <Button size="sm" icon={Plus} onClick={onInsertDirective}>
                          {t('builder.insertDirective')}
                        </Button>
                      )}
                      {d.code === 'capability.missing' && d.capability && onEnableCapability && (
                        <Button size="sm" icon={Plus} onClick={() => onEnableCapability(d.capability!)}>
                          {t('builder.enableCapability', { cap: d.capability })}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {(multi || addingFile) && (
          <div className="flex w-52 shrink-0 flex-col border-r border-line bg-surface/40">
            <div className="flex h-8 items-center justify-between border-b border-line px-2.5 text-xs font-semibold text-faint">
              <span>{t('builder.loopFilesHeader')}</span>
              {multi && Object.keys(loopFiles!).length === 1 && onChangeFiles && (
                <button
                  type="button"
                  onClick={handleCollapseToSingle}
                  className="text-[11px] font-normal text-accent hover:underline"
                >
                  {t('builder.singleFileMode')}
                </button>
              )}
            </div>
            {addingFile && (
              <div className="border-b border-line p-2">
                <Input
                  mono
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder={t('builder.newFilePlaceholder')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmAddFile()
                    if (e.key === 'Escape') setAddingFile(false)
                  }}
                />
                {newFileErr && <div className="mt-1 text-[11px] text-danger">{newFileErr}</div>}
                <div className="mt-1.5 flex justify-end gap-1">
                  <Button size="sm" onClick={() => setAddingFile(false)}>
                    {t('common.cancel')}
                  </Button>
                  <Button size="sm" variant="primary" onClick={handleConfirmAddFile}>
                    {t('common.add')}
                  </Button>
                </div>
              </div>
            )}
            <div className="flex-1 overflow-y-auto py-1">{multi && renderTreeNodes(tree)}</div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {multi && (
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-line bg-surface/20 px-3 text-xs">
              <div className="flex items-center gap-2 font-mono text-muted">
                <span>{currentFile}</span>
                {currentFile === loopEntry && <Chip tone="accent">{t('builder.entryFileBadge')}</Chip>}
              </div>
              {currentFile !== loopEntry && (
                <CopyButton
                  text={relativeImportSnippet(loopEntry || 'loop.ts', currentFile)}
                  what={t('builder.importSnippet')}
                  size="sm"
                />
              )}
            </div>
          )}
          <CodeEditor
            language="typescript"
            value={currentSource}
            onChange={handleEditorChange}
            extensions={extensions}
            autoFocus
            onReady={(v) => {
              view.current = v
            }}
            className="flex-1"
          />
        </div>
      </div>
    </EditorFrame>
  )
}
