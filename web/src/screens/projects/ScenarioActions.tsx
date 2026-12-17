import { Button } from '@/components/ui'
import { t } from '@/i18n'
import { downloadText } from '@/lib/format'
import type { AgentDraft, ScenarioDraft } from './model'
import type { useProjectsWorkspace } from './useProjectsWorkspace'

export function ScenarioActions({ draft, scenario, workspace }: {
  draft: AgentDraft
  scenario: ScenarioDraft
  workspace: ReturnType<typeof useProjectsWorkspace>
}) {
  const supported = !!draft.detail?.scenarios
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
      <span className="truncate" title={scenario.path}>{scenario.path ?? scenario.name}</span>
      {scenario.dirty && <span className="text-warning">{t('projects.scenarioDirty')}</span>}
      {supported && (
        <Button size="sm" loading={workspace.savingScenario}
          disabled={!scenario.dirty && !!scenario.revision}
          onClick={() => void workspace.saveScenario(draft.name, scenario)}>
          {t('projects.scenarioSave')}
        </Button>
      )}
      <Button size="sm" onClick={() => void downloadText(scenario.name, scenario.yaml, 'application/yaml')}>
        {t('projects.scenarioExport')}
      </Button>
    </div>
  )
}
