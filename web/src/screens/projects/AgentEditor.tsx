import { useState, type ReactNode } from 'react'
import { Braces, FileCode2, FileText, PanelLeftClose, Settings } from 'lucide-react'
import { Banner, Button, IconButton, Tabs, type TabDef } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { t } from '@/i18n'
import { NEW_DRAFT, type AgentDraft, type ProjectTab, type ProjectTabInput } from './model'
import { ScenarioActions } from './ScenarioActions'
import type { useProjectsWorkspace } from './useProjectsWorkspace'

type Section = 'agent-loop' | 'agent-config' | 'agent-prompt' | 'agent-yaml'

export function AgentEditor({
  canEditRawConfig, draft, tab, workspace, compose, children, onSelect, lastFile,
}: {
  canEditRawConfig: boolean
  draft: AgentDraft
  tab: Exclude<ProjectTab, { kind: 'package-file' }>
  workspace: ReturnType<typeof useProjectsWorkspace>
  compose: { id: string; open: boolean; onCollapse: () => void; panel: ReactNode } | null
  children: ReactNode
  onSelect: (tab: ProjectTabInput) => void
  lastFile?: string
}) {
  const [mockOpen, setMockOpen] = useState(false)
  const { name, spawn, loopEntry, form } = draft
  const sections: TabDef<Section>[] = [
    { id: 'agent-config', icon: Settings, label: t('builder.tabConfig') },
    { id: 'agent-prompt', icon: FileText, label: t('builder.tabInstructions') },
  ]
  if (canEditRawConfig) sections.push({ id: 'agent-yaml', icon: Braces, label: 'YAML' })
  sections.unshift({ id: 'agent-loop', icon: FileCode2, label: t('projects.loop') })
  const select = (kind: Section) => onSelect(kind === 'agent-loop'
    ? { name, spawn, kind, file: lastFile || loopEntry }
    : { name, spawn, kind })
  const scenarios = workspace.getScenarios(name)
  const active = workspace.getActiveScenario(name)
  const scenarioValue = (s: typeof active) => s.id.startsWith('command-') ? '/' + s.id.slice(8) : s.id
  const prompt = draft.detail?.agent?.instructions_prompt
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs className="px-3" tabs={tab.kind === 'agent-scenario'
        ? [...sections, { id: 'agent-scenario', label: tab.scenarioId + '.yaml' }]
        : sections} value={tab.kind} onChange={kind => { if (kind !== 'agent-scenario') select(kind) }} />
      {tab.kind === 'agent-prompt' && prompt && <Banner tone="accent">{t('builder.instructionsPromptActive', { key: prompt })}</Banner>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @min-[44rem]:flex-row">
        {compose && (
          <aside id={compose.id} hidden={!compose.open} aria-label={t('projects.compose.button')}
            className="min-h-0 shrink-0 overflow-y-auto border-line bg-surface/60 @max-[44rem]:h-[clamp(9rem,42%,18rem)] @max-[44rem]:border-b @min-[44rem]:w-[clamp(18rem,34%,24rem)] @min-[44rem]:border-r">
            <div className="space-y-2 border-b border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 basis-full">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-semibold">{t('builder.tryTitle')}</h2>
                    <IconButton
                      size="sm" icon={PanelLeftClose} label={t('projects.compose.collapse')}
                      className="@max-[44rem]:rotate-90"
                      onClick={compose.onCollapse}
                    />
                  </div>
                  <p className="text-xs text-muted">{t('builder.tryHint')}</p>
                </div>
                {scenarios.length > 1 && (
                  <label className="flex min-w-0 items-center gap-2 text-xs text-muted">
                    {t('projects.compose.scenarioLabel')}
                    <select aria-label={t('projects.compose.mockScenario')} className="max-w-44 truncate rounded border border-line bg-bg p-1 text-text"
                      value={scenarioValue(active)} onChange={e => {
                        const selected = scenarios.find(s => scenarioValue(s) === e.target.value)
                        if (selected) workspace.selectScenario(name, selected.id)
                      }}>
                      {scenarios.map((s, i) => <option key={s.id} value={scenarioValue(s)}>
                        {i === 0 ? t('projects.compose.starterScenario') : s.id.startsWith('command-') ? scenarioValue(s) : s.name}
                      </option>)}
                    </select>
                  </label>
                )}
                <Button size="sm" aria-expanded={mockOpen} onClick={() => setMockOpen(!mockOpen)}>
                  {t('projects.compose.mockScenario')}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <button type="button" className="flex flex-wrap items-center gap-1 break-all hover:text-accent hover:underline" onClick={() => select(draft.rawDirty ? 'agent-yaml' : 'agent-config')}>
                  <Settings className="size-3" /><span className="underline underline-offset-2">{t('projects.compose.editSettings')}</span>
                  {name === NEW_DRAFT && <span>· {form.name || t('builder.newAgent')}</span>}
                  <span>· {draft.rawDirty ? 'YAML' : form.model || t('builder.defaultModel')}</span>
                </button>
              </div>
              {draft.rawDirty && draft.dirty && draft.yaml !== draft.detail?.agent_yaml && <p className="text-xs text-warning">{t('projects.draftTest.warnUnsavedConfig')}</p>}
              {(mockOpen || active.dirty) && <ScenarioActions draft={draft} scenario={active} workspace={workspace} />}
              {mockOpen && <CodeEditor key={active.id} language="yaml" value={active.yaml}
                onChange={val => workspace.updateScenarioYaml(name, active.id, val)} className="h-48 rounded border border-line" />}
            </div>
            {compose.panel}
          </aside>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col @max-[44rem]:min-h-64">{children}</div>
      </div>
    </div>
  )
}
