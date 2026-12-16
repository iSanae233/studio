import { useCallback, useEffect, useRef, useState } from 'react'
import type { Client } from '@/api/client'
import { errorMessage } from '@/api/client'
import type { State } from '@/api/types'
import { t } from '@/i18n'
import { defaultEchoScenarioYaml, defaultScenarioForSource } from '@/script/starters'
import { lf } from '../builder/model'
import {
  buildDraftLoopTestRequest,
  computeDraftDigest,
  supportsDraftLoopTest,
} from '../playground/draftTest'
import {
  agentDraftKey,
  type AgentDraft,
  type DraftTestRun,
  type PackageFileDraft,
  type ScenarioDraft,
} from './model'

const DEFAULT_SCENARIO_ID = 'echo'

export function useProjectsWorkspace({
  client,
  runtime,
  drafts,
  pkgDrafts,
}: {
  client: Client
  runtime: State | null
  drafts: Record<string, AgentDraft>
  pkgDrafts: Record<string, PackageFileDraft>
}) {
  const [scenariosByAgent, setScenariosByAgent] = useState<Record<string, ScenarioDraft[]>>({})
  const [activeScenarioByAgent, setActiveScenarioByAgent] = useState<Record<string, string>>({})
  const [draftRunsByAgent, setDraftRunsByAgent] = useState<Record<string, DraftTestRun[]>>({})
  const [selectedRunIdByAgent, setSelectedRunIdByAgent] = useState<Record<string, string>>({})
  const [testingAgent, setTestingAgent] = useState<string>('')
  const identityRef = useRef(`${client.displayURL}|${runtime?.cell?.id ?? ''}`)
  const runSeqRef = useRef(0)

  // Clear in-memory scenario & test runs cleanly when connection or cell identity changes.
  useEffect(() => {
    const nextIdentity = `${client.displayURL}|${runtime?.cell?.id ?? ''}`
    if (identityRef.current !== nextIdentity) {
      identityRef.current = nextIdentity
      setScenariosByAgent({})
      setActiveScenarioByAgent({})
      setDraftRunsByAgent({})
      setSelectedRunIdByAgent({})
      setTestingAgent('')
    }
  }, [client.displayURL, runtime?.cell?.id])

  const defaultScenarioForAgent = useCallback(
    (agent: string): ScenarioDraft => {
      const d = drafts[agentDraftKey(agent, false)]
      const src = d ? (d.loopFiles?.[d.loopEntry] ?? d.loop) : ''
      const seeded = defaultScenarioForSource(src)
      return { id: seeded.id, name: `${seeded.id}.yaml`, yaml: seeded.yaml }
    },
    [drafts],
  )

  const getScenarios = useCallback(
    (agent: string): ScenarioDraft[] => {
      const list = scenariosByAgent[agent]
      if (list && list.length > 0) return list
      return [defaultScenarioForAgent(agent)]
    },
    [defaultScenarioForAgent, scenariosByAgent],
  )

  const getActiveScenario = useCallback(
    (agent: string): ScenarioDraft => {
      const list = getScenarios(agent)
      const activeId = activeScenarioByAgent[agent]
      return list.find((s) => s.id === activeId) ?? list[0]
    },
    [activeScenarioByAgent, getScenarios],
  )

  const selectScenario = useCallback((agent: string, scenarioId: string) => {
    setActiveScenarioByAgent((prev) => ({ ...prev, [agent]: scenarioId }))
  }, [])

  const upsertScenario = useCallback((agent: string, scenario: ScenarioDraft) => {
    setScenariosByAgent((prev) => {
      const cur = prev[agent]?.length ? prev[agent] : [defaultScenarioForAgent(agent)]
      const idx = cur.findIndex((s) => s.id === scenario.id)
      const next = idx >= 0 ? cur.map((s, i) => (i === idx ? scenario : s)) : [...cur, scenario]
      return { ...prev, [agent]: next }
    })
    setActiveScenarioByAgent((prev) => ({ ...prev, [agent]: scenario.id }))
  }, [])

  const addScenario = useCallback(
    (agent: string, idRaw: string, yaml?: string): ScenarioDraft => {
      const id = idRaw.trim().replace(/\.ya?ml$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-') || `scenario-${Date.now()}`
      const draft: ScenarioDraft = {
        id,
        name: `${id}.yaml`,
        yaml: yaml ?? defaultEchoScenarioYaml(),
      }
      upsertScenario(agent, draft)
      return draft
    },
    [upsertScenario],
  )

  const updateScenarioYaml = useCallback((agent: string, scenarioId: string, yaml: string) => {
    setScenariosByAgent((prev) => {
      const cur = prev[agent]?.length
        ? prev[agent]
        : [{ id: DEFAULT_SCENARIO_ID, name: `${DEFAULT_SCENARIO_ID}.yaml`, yaml: defaultEchoScenarioYaml() }]
      return {
        ...prev,
        [agent]: cur.map((s) => (s.id === scenarioId ? { ...s, yaml } : s)),
      }
    })
  }, [])

  const dirtyPackages = Object.values(pkgDrafts)
    .filter((p) => p.dirty)
    .map((p) => p.pkg)

  const digestForAgent = useCallback(
    (agent: string, scenarioId?: string): string => {
      const d = drafts[agentDraftKey(agent, false)]
      const sc = scenarioId
        ? getScenarios(agent).find((s) => s.id === scenarioId) ?? getActiveScenario(agent)
        : getActiveScenario(agent)
      if (!d) return ''
      return computeDraftDigest({
        yaml: sc.yaml,
        loop: d.loop,
        loopFiles: d.loopFiles ?? undefined,
        loopEntry: d.loopEntry,
        instructions: d.instructions,
        model: d.form.model,
      })
    },
    [drafts, getActiveScenario, getScenarios],
  )

  const runDraftTest = useCallback(
    async (agent: string, scenarioId?: string): Promise<DraftTestRun | { blockedReason: string }> => {
      if (!supportsDraftLoopTest(runtime)) {
        return { blockedReason: t('projects.draftTest.unsupportedRuntime') }
      }
      const d = drafts[agentDraftKey(agent, false)]
      if (!d) {
        return { blockedReason: t('projects.draftTest.noDraft') }
      }
      const sc = scenarioId ? getScenarios(agent).find((s) => s.id === scenarioId) ?? getActiveScenario(agent) : getActiveScenario(agent)
      const hasOtherConfigEdits = (() => {
        if (d.rawDirty) return true
        if (!d.dirty || !d.detail) return false
        const base = d.detail
        return (
          JSON.stringify(d.form.capabilities) !== JSON.stringify(base.capabilities ?? []) ||
          JSON.stringify(d.form.skills) !== JSON.stringify(base.skills ?? []) ||
          d.form.safety !== (base.agent?.safety ?? '') ||
          d.form.memory !== (base.agent?.memory ?? '') ||
          d.form.shell !== (base.agent?.shell ?? '') ||
          d.form.ssh !== (base.agent?.ssh ?? '') ||
          d.form.net !== (base.agent?.net ?? '') ||
          d.form.project !== (base.project ?? '') ||
          d.form.history !== String(base.agent?.history_budget ?? '')
        )
      })()

      const built = buildDraftLoopTestRequest({
        agent: d.name,
        spawn: d.spawn,
        yaml: sc.yaml,
        loop: d.loop,
        loopFiles: d.loopFiles ?? undefined,
        loopEntry: d.loopEntry,
        instructions: d.instructions,
        model: d.form.model,
        savedInstructions: lf(d.detail?.instructions ?? ''),
        savedModel: d.detail?.model ?? '',
        dirtyPackages,
        hasUnsavedConfig: hasOtherConfigEdits,
      })

      if (!built.ok) {
        return { blockedReason: t(built.blockedReason) }
      }

      const startIdentity = `${client.displayURL}|${runtime?.cell?.id ?? ''}`
      const seq = ++runSeqRef.current
      setTestingAgent(agent)
      setScenariosByAgent((prev) => {
        const cur = prev[agent]?.length ? prev[agent] : [sc]
        return { ...prev, [agent]: cur.map((item) => (item.id === sc.id ? { ...item, lastStatus: 'running' } : item)) }
      })
      try {
        const result = await client.runLoopTest(built.request)
        if (identityRef.current !== startIdentity || runSeqRef.current !== seq) {
          return { blockedReason: t('projects.draftTest.stale') }
        }
        const run: DraftTestRun = {
          id: `draft-${Date.now()}`,
          agent,
          scenarioId: sc.id,
          scenarioName: sc.name,
          digest: built.info.digest,
          sourceInfo: built.info,
          result,
          createdAt: new Date().toISOString(),
        }
        setScenariosByAgent((prev) => {
          const cur = prev[agent]?.length ? prev[agent] : [sc]
          return { ...prev, [agent]: cur.map((item) => (item.id === sc.id ? { ...item, lastStatus: result.ok ? 'pass' : 'fail' } : item)) }
        })
        setDraftRunsByAgent((prev) => ({
          ...prev,
          [agent]: [run, ...(prev[agent] ?? [])].slice(0, 10),
        }))
        setSelectedRunIdByAgent((prev) => ({ ...prev, [agent]: run.id }))
        return run
      } catch (err) {
        if (identityRef.current !== startIdentity || runSeqRef.current !== seq) {
          return { blockedReason: t('projects.draftTest.stale') }
        }
        const run: DraftTestRun = {
          id: `draft-${Date.now()}`,
          agent,
          scenarioId: sc.id,
          scenarioName: sc.name,
          digest: built.info.digest,
          sourceInfo: built.info,
          result: null,
          error: errorMessage(err),
          createdAt: new Date().toISOString(),
        }
        setScenariosByAgent((prev) => {
          const cur = prev[agent]?.length ? prev[agent] : [sc]
          return { ...prev, [agent]: cur.map((item) => (item.id === sc.id ? { ...item, lastStatus: 'fail' } : item)) }
        })
        setDraftRunsByAgent((prev) => ({
          ...prev,
          [agent]: [run, ...(prev[agent] ?? [])].slice(0, 10),
        }))
        setSelectedRunIdByAgent((prev) => ({ ...prev, [agent]: run.id }))
        return run
      } finally {
        if (runSeqRef.current === seq) setTestingAgent('')
      }
    },
    [client, dirtyPackages, drafts, getActiveScenario, getScenarios, runtime],
  )

  return {
    getScenarios,
    getActiveScenario,
    selectScenario,
    upsertScenario,
    addScenario,
    updateScenarioYaml,
    draftRunsByAgent,
    selectedRunIdByAgent,
    setSelectedRunIdByAgent,
    testingAgent,
    digestForAgent,
    runDraftTest,
  }
}
