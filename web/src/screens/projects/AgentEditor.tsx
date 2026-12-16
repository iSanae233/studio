import { useState, type ReactNode } from 'react'
import { Braces, Code2, FileCode2, FileText, FlaskConical, Settings } from 'lucide-react'
import { cx, Banner, Button, Chip, Tabs, type TabDef } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { t } from '@/i18n'
import { NEW_DRAFT, type AgentDraft, type ProjectTab, type ProjectTabInput } from './model'
import type { useProjectsWorkspace } from './useProjectsWorkspace'

type Section = 'agent-loop' | 'agent-config' | 'agent-prompt' | 'agent-yaml'

// A smaller layout over the workspace's active tab. It owns no document,
// history, composition plan, test results or persistence state.
export function AgentEditor({
  focused, canEditRawConfig, draft, tab, workspace, compose, children, sourceOpen, onSource, onSelect, onTest, undo, lastFile,
}: {
  focused: boolean
  canEditRawConfig: boolean
  draft: AgentDraft
  tab: Exclude<ProjectTab, { kind: 'package-file' }>
  workspace: ReturnType<typeof useProjectsWorkspace>
  compose: ReactNode
  children: ReactNode
  sourceOpen: boolean
  onSource: (open: boolean) => void
  onSelect: (tab: ProjectTabInput) => void
  onTest: () => void
  undo: ReactNode
  lastFile?: string
}) {
  const [mockOpen, setMockOpen] = useState(false)
  const { name, spawn, loopEntry, form } = draft
  const sections: TabDef<Section>[] = [
    { id: 'agent-config', icon: Settings, label: t('builder.tabConfig') },
    { id: 'agent-prompt', icon: FileText, label: t('builder.tabInstructions') },
  ]
  if (canEditRawConfig) sections.push({ id: 'agent-yaml', icon: Braces, label: 'YAML' })
  sections.unshift({ id: 'agent-loop', icon: FileCode2, label: form.spawn ? t('builder.whatLoop') : t('projects.compose.button') })
  const select = (kind: Section) => onSelect(kind === 'agent-loop'
    ? { name, spawn, kind, file: lastFile || loopEntry }
    : { name, spawn, kind })
  const scenarios = focused ? workspace.getScenarios(name) : []
  const active = focused ? workspace.getActiveScenario(name) : { id: '', yaml: '', name: '' }
  const runs = workspace.draftRunsByAgent[name] ?? []
  const run = runs.find(item => item.id === workspace.selectedRunIdByAgent[name]) ?? runs[0]
  const stale = focused && run && (active.id !== run.scenarioId || run.digest !== workspace.digestForAgent(name))
  const passed = run?.result?.ok
  const unasserted = passed && !run.result?.assertions?.length
  const scenarioValue = (s: typeof active) => s.id.startsWith('command-') ? '/' + s.id.slice(8) : s.id
  const files = Object.keys(draft.loopFiles ?? {})
  const prompt = draft.detail?.agent?.instructions_prompt
  // Keep the same CodeMirror instance when expanding so selection, undo
  // history and scroll position survive a layout change.
  const fill = 'flex min-h-0 flex-1 flex-col'
  return (
    <div className={cx("flex min-h-0 min-w-0 flex-1 flex-col", focused && "px-4 pb-3")}>
      {focused && <Tabs tabs={sections} value={tab.kind === 'agent-scenario' ? 'agent-loop' : tab.kind} onChange={select} />}
      {tab.kind === 'agent-prompt' && prompt && <Banner tone="accent">{t('builder.instructionsPromptActive', { key: prompt })}</Banner>}
      {tab.kind !== 'agent-loop' || form.spawn ? children : (
        <div className={focused ? "@container min-h-0 flex-1 overflow-y-auto py-3" : fill}>
          <div className={focused ? cx('rounded-card border border-line bg-surface/60',
            sourceOpen && 'grid min-h-full grid-cols-1 @min-[46rem]:h-full @min-[46rem]:grid-cols-[minmax(19rem,36%)_minmax(0,1fr)] @min-[46rem]:grid-rows-[auto_minmax(18rem,1fr)]',
          ) : fill}>
            {focused && <div className="col-span-full min-w-0 space-y-2 rounded-t-card border-b border-line bg-surface px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-60">
                  <h2 className="font-semibold">{t('builder.tryTitle')}</h2>
                  <p className="text-sm text-muted">{t('builder.tryHint')}</p>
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
                <Button icon={FlaskConical} variant="primary" loading={workspace.testingAgent === name} onClick={onTest}>
                  {t('projects.testDraft')}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                <button type="button" className="flex flex-wrap items-center gap-1 break-all hover:text-accent hover:underline" onClick={() => select(draft.rawDirty ? 'agent-yaml' : 'agent-config')}>
                  <Settings className="size-3" /><span className="underline underline-offset-2">{t('projects.compose.editSettings')}</span>
                  {name === NEW_DRAFT && <span>· {form.name || t('builder.newAgent')}</span>}
                  <span>· {draft.rawDirty ? 'YAML' : form.model || t('builder.defaultModel')}</span>
                </button>
              </div>
              {draft.rawDirty && <p className="text-xs text-warning">{t('projects.draftTest.warnUnsavedConfig')}</p>}
              {mockOpen && <CodeEditor key={active.id} language="yaml" value={active.yaml}
                onChange={val => workspace.updateScenarioYaml(name, active.id, val)} className="h-48 rounded border border-line" />}
              {run && (
                <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
                  <Chip tone={stale || unasserted ? 'warning' : passed ? 'success' : 'danger'}>
                    {stale ? t('projects.draftTest.stale') : unasserted ? t('projects.draftTest.unasserted') : passed ? t('projects.draftTest.passed') : t('projects.draftTest.failed')}
                  </Chip>
                  <Chip tone="neutral">{t('projects.draftTest.mocked')}</Chip>
                  <Chip tone="accent">{t('projects.draftTest.source.draft')}</Chip>
                  {stale ? <span className="text-muted">{t('projects.compose.staleHelp')}</span> :
                    <span className="max-h-20 min-w-0 overflow-auto break-words">{run.error || run.result?.error || run.result?.sends?.join(' · ')}</span>}
                </div>
              )}
            </div>}
            {focused && <div className={cx('flex min-h-0 min-w-0 flex-col', sourceOpen && '@max-[46rem]:row-start-3')}>{compose}</div>}
            <div className={focused ? cx('min-w-0 space-y-2 border-line p-3', sourceOpen
              ? 'flex min-h-0 flex-col @min-[46rem]:border-l @max-[46rem]:row-start-2 @max-[46rem]:border-b'
              : 'border-t') : fill}>
              {focused && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Code2 className="size-4 text-accent" />
                {!sourceOpen && <span className="font-medium text-text">{t('projects.compose.preview')}</span>}
                {sourceOpen && files.length > 1 ?
                  <select aria-label={t('projects.compose.sourceFile')} className="rounded border border-line bg-bg p-1 text-text"
                    value={tab.file} onChange={e => onSelect({ ...tab, file: e.target.value })}>
                    {files.sort().map(file => <option key={file}>{file}</option>)}
                  </select> : <span>{sourceOpen ? tab.file : loopEntry}</span>}
                <div className="flex-1" />
                {undo}
                <Button size="sm" aria-expanded={sourceOpen} onClick={() => onSource(!sourceOpen)}>
                  {t(sourceOpen ? 'projects.compose.hideEditor' : 'projects.compose.editDraftSource')}
                </Button>
              </div>}
              {!focused || sourceOpen ? <div className={focused ? "flex h-72 min-h-0 flex-col overflow-hidden rounded border border-line @min-[46rem]:h-auto @min-[46rem]:flex-1" : fill}>{children}</div> :
                <pre className="max-h-36 overflow-auto rounded border border-line bg-bg p-2 font-mono text-xs">{draft.loopFiles?.[loopEntry] ?? draft.loop}</pre>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
