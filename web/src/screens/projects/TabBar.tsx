import { FileCode2, FileText, FlaskConical, Package, Settings2, X } from 'lucide-react'
import { cx } from '@/components/ui'
import { t } from '@/i18n'
import { NEW_DRAFT, agentDraftKey, packageDraftKey, type AgentDraft, type PackageFileDraft, type ProjectTab } from './model'

function tabLabel(tab: ProjectTab): string {
  const name = tab.kind === 'package-file' ? '' : tab.name === NEW_DRAFT ? t('projects.newDraft') : tab.name
  switch (tab.kind) {
    case 'agent-config':
      return `${name}/config`
    case 'agent-prompt':
      return `${name}/instructions`
    case 'agent-yaml':
      return `${name}/agent.yaml`
    case 'agent-scenario':
      return `${name}/${tab.scenarioId}.yaml`
    case 'agent-loop':
      return `${name}/${tab.file}`
    case 'package-file':
      return `${tab.pkg}/${tab.file}`
  }
}

function TabIcon({ kind }: { kind: ProjectTab['kind'] }) {
  switch (kind) {
    case 'agent-config':
      return <Settings2 className="size-3.5 shrink-0" />
    case 'agent-prompt':
    case 'agent-yaml':
      return <FileText className="size-3.5 shrink-0" />
    case 'agent-scenario':
      return <FlaskConical className="size-3.5 shrink-0" />
    case 'agent-loop':
      return <FileCode2 className="size-3.5 shrink-0" />
    case 'package-file':
      return <Package className="size-3.5 shrink-0" />
  }
}

export function TabBar({
  tabs,
  activeId,
  drafts,
  pkgDrafts,
  onSelect,
  onClose,
}: {
  tabs: ProjectTab[]
  activeId: string
  drafts: Record<string, AgentDraft>
  pkgDrafts: Record<string, PackageFileDraft>
  onSelect: (id: string) => void
  onClose: (id: string) => void
}) {
  if (tabs.length === 0) return null
  return (
    <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-line bg-surface/30">
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const dirty =
          tab.kind === 'package-file'
            ? !!pkgDrafts[packageDraftKey(tab.pkg, tab.file)]?.dirty
            : tab.kind === 'agent-scenario'
              ? false
              : !!drafts[agentDraftKey(tab.name, tab.spawn)]?.dirty
        return (
          <div
            key={tab.id}
            className={cx(
              'group flex h-full shrink-0 items-center gap-1.5 border-r border-line px-3 text-xs',
              active ? 'bg-bg font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(tab.id)}
              className="flex items-center gap-1.5 focus-visible:outline-none"
            >
              <TabIcon kind={tab.kind} />
              <span className="font-mono">{tabLabel(tab)}</span>
              {dirty && <span className="size-1.5 rounded-full bg-accent" />}
            </button>
            <button
              type="button"
              onClick={() => onClose(tab.id)}
              aria-label={t('common.close')}
              className="ml-1 rounded p-0.5 text-faint opacity-60 hover:bg-hover hover:text-text group-hover:opacity-100"
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
