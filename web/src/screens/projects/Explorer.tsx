import { useEffect, useState } from 'react'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  Package,
  Pencil,
  Plus,
  Settings2,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import type { AgentRow, ScriptPackage } from '@/api/types'
import { Chip, IconButton, cx } from '@/components/ui'
import { t } from '@/i18n'
import { buildFileTree, type FileTreeNode } from '../builder/loopFiles'
import { NEW_DRAFT, agentDraftKey, packageDraftKey, tabId, type AgentDraft, type PackageFileDraft, type ProjectTabInput, type ScenarioDraft } from './model'

export function Explorer({
  agents,
  spawns,
  packages,
  packagesPending,
  drafts,
  pkgDrafts,
  activeTabId,
  revealKey,
  showProjectBadge,
  canEditRawConfig,
  getScenarios,
  onNewScenario,
  onSelectTab,
  onNewAgent,
  onNewSpawn,
  onNewLoopFile,
  onSetLoopEntry,
  onDeleteLoopFile,
  onNewPackage,
  onNewPackageFile,
  onChatAgent,
  onFocusAgent,
  onDeleteAgent,
}: {
  agents: AgentRow[]
  spawns: AgentRow[]
  packages: ScriptPackage[]
  packagesPending: boolean
  drafts: Record<string, AgentDraft>
  pkgDrafts: Record<string, PackageFileDraft>
  activeTabId: string
  revealKey?: string
  showProjectBadge?: boolean
  canEditRawConfig?: boolean
  getScenarios?: (agent: string) => ScenarioDraft[]
  onNewScenario?: (agent: string) => void
  onSelectTab: (tab: ProjectTabInput) => void
  onNewAgent: () => void
  onNewSpawn: () => void
  onNewLoopFile: (name: string, spawn: boolean) => void
  onSetLoopEntry?: (name: string, spawn: boolean, file: string) => void
  onDeleteLoopFile?: (name: string, spawn: boolean, file: string) => void
  onNewPackage: () => void
  onNewPackageFile: (pkg: string) => void
  onChatAgent?: (name: string) => void
  onFocusAgent?: (name: string, spawn: boolean) => void
  onDeleteAgent?: (name: string, spawn: boolean) => void
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const toggle = (k: string) => setExpanded((prev) => ({ ...prev, [k]: !prev[k] }))
  const isOpen = (k: string, def = true) => (k in expanded ? expanded[k] : def)

  useEffect(() => {
    if (!revealKey) return
    setExpanded((prev) => (prev[revealKey] ? prev : { ...prev, [revealKey]: true }))
  }, [revealKey])

  const renderLoopTree = (
    name: string,
    spawn: boolean,
    nodes: FileTreeNode[],
    entry: string,
    fileCount: number,
    depth = 0,
  ) =>
    nodes.map((node) => {
      if (node.isDir) {
        const dirKey = `dir:${agentDraftKey(name, spawn)}:${node.path}`
        const open = isOpen(dirKey, true)
        return (
          <div key={dirKey}>
            <button
              type="button"
              onClick={() => toggle(dirKey)}
              style={{ paddingLeft: `${28 + depth * 12}px` }}
              className="flex h-6 w-full items-center gap-1 pr-2 text-left text-xs text-muted hover:bg-hover hover:text-text"
            >
              {open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
              {open ? <FolderOpen className="size-3.5 shrink-0 text-accent" /> : <Folder className="size-3.5 shrink-0 text-accent" />}
              <span className="truncate font-mono">{node.name}</span>
            </button>
            {open && node.children && renderLoopTree(name, spawn, node.children, entry, fileCount, depth + 1)}
          </div>
        )
      }
      const tid = tabId({ kind: 'agent-loop', name, spawn, file: node.path })
      const active = activeTabId === tid
      const isEntry = node.path === entry
      return (
        <div
          key={tid}
          style={{ paddingLeft: `${32 + depth * 12}px` }}
          className={cx(
            'group flex h-6 items-center gap-1 pr-1.5 text-xs',
            active ? 'bg-tone-accent/60 font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
          )}
        >
          <button
            type="button"
            onClick={() => onSelectTab({ kind: 'agent-loop', name, spawn, file: node.path })}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none"
          >
            <FileCode2 className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-mono">{node.name}</span>
          </button>
          {isEntry && (
            <span title={t('builder.entryFileBadge')} className="shrink-0 text-accent">
              <Star className="size-3 fill-current" />
            </span>
          )}
          {!isEntry && onSetLoopEntry && (
            <button
              type="button"
              onClick={() => onSetLoopEntry(name, spawn, node.path)}
              title={t('builder.setAsEntry')}
              className="hidden shrink-0 text-faint hover:text-accent group-hover:inline-flex"
            >
              <Star className="size-3" />
            </button>
          )}
          {fileCount > 1 && onDeleteLoopFile && (
            <button
              type="button"
              onClick={() => onDeleteLoopFile(name, spawn, node.path)}
              title={t('common.delete')}
              className="hidden shrink-0 text-faint hover:text-danger group-hover:inline-flex"
            >
              <Trash2 className="size-3" />
            </button>
          )}
        </div>
      )
    })

  const renderMember = (row: Pick<AgentRow, 'name' | 'project' | 'sessions'>, spawn: boolean) => {
    const key = agentDraftKey(row.name, spawn)
    const open = isOpen(key, false)
    const draft = drafts[key]
    const isNew = row.name === NEW_DRAFT
    const dirty = !!draft?.dirty
    const loopFiles = draft?.loopFiles
    const loopEntry = draft?.loopEntry || 'loop.ts'

    const cfgId = tabId({ kind: 'agent-config', name: row.name, spawn })
    const promptId = tabId({ kind: 'agent-prompt', name: row.name, spawn })

    return (
      <div key={key}>
        <div className="group flex min-h-7 items-center gap-1 px-2 hover:bg-hover">
          <button
            type="button"
            onClick={() => {
              toggle(key)
              if (!draft) onSelectTab({ kind: 'agent-loop', name: row.name, spawn, file: 'loop.ts' })
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-text focus-visible:outline-none"
          >
            {open ? <ChevronDown className="size-3 shrink-0 text-faint" /> : <ChevronRight className="size-3 shrink-0 text-faint" />}
            {spawn ? <Sparkles className="size-3.5 shrink-0 text-accent" /> : <Bot className="size-3.5 shrink-0 text-accent" />}
            <span className="truncate">{isNew ? draft?.form.name || t('projects.newDraft') : row.name}</span>
            {showProjectBadge && row.project && <Chip tone="neutral" className="max-w-[40%] shrink">{row.project}</Chip>}
            {row.sessions > 0 && (
              <span
                title={t('agents.liveSessions', { n: row.sessions })}
                className="size-1.5 shrink-0 animate-pulse rounded-full bg-success"
              />
            )}
            {dirty && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
          </button>
          <div className="flex shrink-0 items-center">
            {!isNew && !spawn && onChatAgent && (
              <span className="hidden group-hover:inline-flex">
                <IconButton
                  size="sm"
                  icon={FlaskConical}
                  label={t('agents.chatWith', { name: row.name })}
                  onClick={() => onChatAgent(row.name)}
                />
              </span>
            )}
            {onFocusAgent && (
              <span className="hidden group-hover:inline-flex">
                <IconButton
                  size="sm"
                  icon={Pencil}
                  label={t('agents.editWhat', { name: row.name })}
                  onClick={() => onFocusAgent(row.name, spawn)}
                />
              </span>
            )}
            {!isNew && onDeleteAgent && (
              <span className="hidden group-hover:inline-flex">
                <IconButton
                  size="sm"
                  icon={Trash2}
                  label={t('agents.deleteWhat', { name: row.name })}
                  tone="danger"
                  onClick={() => onDeleteAgent(row.name, spawn)}
                />
              </span>
            )}
            <IconButton
              size="sm"
              icon={Plus}
              label={t('projects.addLoopFile')}
              onClick={() => onNewLoopFile(row.name, spawn)}
            />
          </div>
        </div>
        {open && (
          <div className="pb-1">
            <button
              type="button"
              onClick={() => onSelectTab({ kind: 'agent-config', name: row.name, spawn })}
              className={cx(
                'flex h-6 w-full items-center gap-1.5 pl-7 pr-2 text-left text-xs',
                activeTabId === cfgId ? 'bg-tone-accent/60 font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
              )}
            >
              <Settings2 className="size-3.5 shrink-0" />
              <span className="truncate font-mono">{t('projects.configFile')}</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab({ kind: 'agent-prompt', name: row.name, spawn })}
              className={cx(
                'flex h-6 w-full items-center gap-1.5 pl-7 pr-2 text-left text-xs',
                activeTabId === promptId ? 'bg-tone-accent/60 font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
              )}
            >
              <FileText className="size-3.5 shrink-0" />
              <span className="truncate font-mono">{t('projects.instructionsFile')}</span>
            </button>
            {canEditRawConfig && (
              <button
                type="button"
                onClick={() => onSelectTab({ kind: 'agent-yaml', name: row.name, spawn })}
                className={cx(
                  'flex h-6 w-full items-center gap-1.5 pl-7 pr-2 text-left text-xs',
                  activeTabId === tabId({ kind: 'agent-yaml', name: row.name, spawn })
                    ? 'bg-tone-accent/60 font-medium text-text'
                    : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                <FileText className="size-3.5 shrink-0" />
                <span className="truncate font-mono">{t('projects.yamlFile')}</span>
              </button>
            )}
            {loopFiles && Object.keys(loopFiles).length > 0 ? (
              renderLoopTree(row.name, spawn, buildFileTree(loopFiles), loopEntry, Object.keys(loopFiles).length)
            ) : (
              <button
                type="button"
                onClick={() => onSelectTab({ kind: 'agent-loop', name: row.name, spawn, file: 'loop.ts' })}
                className={cx(
                  'flex h-6 w-full items-center gap-1.5 pl-7 pr-2 text-left text-xs',
                  activeTabId === tabId({ kind: 'agent-loop', name: row.name, spawn, file: 'loop.ts' })
                    ? 'bg-tone-accent/60 font-medium text-text'
                    : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                <FileCode2 className="size-3.5 shrink-0" />
                <span className="truncate font-mono">{t('projects.loopFile')}</span>
              </button>
            )}
            {!draft?.form.spawn && !spawn && getScenarios && (
              <div className="mt-0.5">
                <div className="flex h-6 items-center justify-between pl-7 pr-2 text-[10px] font-semibold uppercase tracking-wider text-faint">
                  <span>{t('projects.scenariosSection')}</span>
                  {onNewScenario && (
                    <IconButton size="sm" icon={Plus} label={t('projects.newScenario')} onClick={() => onNewScenario(row.name)} />
                  )}
                </div>
                {getScenarios(row.name).map((sc) => {
                  const sid = tabId({ kind: 'agent-scenario', name: row.name, scenarioId: sc.id })
                  return (
                    <button
                      key={sid}
                      type="button"
                      onClick={() => onSelectTab({ kind: 'agent-scenario', name: row.name, scenarioId: sc.id })}
                      className={cx(
                        'flex h-6 w-full items-center gap-1.5 pl-9 pr-2 text-left text-xs',
                        activeTabId === sid ? 'bg-tone-accent/60 font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
                      )}
                    >
                      <FlaskConical className="size-3.5 shrink-0 text-accent" />
                      <span className="min-w-0 flex-1 truncate font-mono">{sc.name}</span>
                      {sc.lastStatus === 'pass' && <span className="size-1.5 shrink-0 rounded-full bg-success" />}
                      {sc.lastStatus === 'fail' && <span className="size-1.5 shrink-0 rounded-full bg-danger" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface/30 py-2">
      {drafts[agentDraftKey(NEW_DRAFT, false)] && <div className="mb-2">
        <div className="px-2.5 py-1 text-xs text-muted">{t('projects.newDraft')}</div>
        {renderMember({ name: NEW_DRAFT, sessions: 0 }, false)}
      </div>}
      {/* Agents */}
      <div className="mb-2">
        <div className="flex min-h-7 items-center justify-between px-2.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <span>{t('projects.sectionAgents')}</span>
          <IconButton size="sm" icon={Plus} label={t('projects.newAgent')} onClick={onNewAgent} />
        </div>
        {agents.length === 0 ? (
          <div className="px-3 py-1 text-xs text-faint">{t('projects.emptySection')}</div>
        ) : (
          agents.map((a) => renderMember(a, false))
        )}
      </div>

      {/* Spawn Profiles */}
      <div className="mb-2">
        <div className="flex min-h-7 items-center justify-between px-2.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <span>{t('projects.sectionSpawns')}</span>
          <IconButton size="sm" icon={Plus} label={t('projects.newSpawn')} onClick={onNewSpawn} />
        </div>
        {spawns.length === 0 ? (
          <div className="px-3 py-1 text-xs text-faint">{t('projects.emptySection')}</div>
        ) : (
          spawns.map((s) => renderMember(s, true))
        )}
      </div>

      {/* Shared Packages */}
      <div>
        <div className="flex min-h-7 items-center justify-between px-2.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <span>{t('projects.sectionPackages')}</span>
          <IconButton size="sm" icon={Plus} label={t('projects.newPackage')} onClick={onNewPackage} />
        </div>
        {packagesPending ? null : packages.length === 0 ? (
          <div className="px-3 py-1 text-xs text-faint">{t('projects.emptySection')}</div>
        ) : (
          packages.map((pkg) => {
            const pkey = `pkg:${pkg.name}`
            const open = isOpen(pkey, false)
            return (
              <div key={pkey}>
                <div className="flex min-h-7 items-center gap-1 px-2 hover:bg-hover">
                  <button
                    type="button"
                    onClick={() => toggle(pkey)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-text focus-visible:outline-none"
                  >
                    {open ? <ChevronDown className="size-3 shrink-0 text-faint" /> : <ChevronRight className="size-3 shrink-0 text-faint" />}
                    <Package className="size-3.5 shrink-0 text-accent" />
                    <span className="truncate font-mono">{pkg.name}</span>
                  </button>
                  <IconButton size="sm" icon={Plus} label={t('projects.addPackageFile')} onClick={() => onNewPackageFile(pkg.name)} />
                </div>
                {open && (
                  <div className="pb-1">
                    {(pkg.files ?? []).map((f) => {
                      const tid = tabId({ kind: 'package-file', pkg: pkg.name, file: f.name })
                      const d = pkgDrafts[packageDraftKey(pkg.name, f.name)]
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => onSelectTab({ kind: 'package-file', pkg: pkg.name, file: f.name })}
                          className={cx(
                            'flex h-6 w-full items-center gap-1.5 pl-7 pr-2 text-left text-xs',
                            activeTabId === tid ? 'bg-tone-accent/60 font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
                          )}
                        >
                          <FileCode2 className="size-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate font-mono">{f.name}</span>
                          {d?.dirty && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
