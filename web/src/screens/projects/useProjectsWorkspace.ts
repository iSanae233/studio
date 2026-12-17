import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Client } from '@/api/client'
import { errorMessage } from '@/api/client'
import type { Catalog, State } from '@/api/types'
import { t } from '@/i18n'
import { defaultScenarioForSource } from '@/script/starters'
import { findLoopCommands } from '@/script/composition'
import { toast, toastError } from '@/state/ui'
import { buildYAML, initialForm, lf } from '../builder/model'
import {
  buildDraftLoopTestRequest,
  commandScenarioYaml,
  computeDraftDigest,
  supportsDraftLoopTest,
} from '../playground/draftTest'
import {
  NEW_DRAFT, tryDraftSnapshot,
  agentDraftKey,
  type AgentDraft,
  type DraftTestRun,
  type PackageFileDraft,
  type ScenarioDraft,
} from './model'

export function commandScenarioId(command: string): string {
  return `command-${command.slice(1)}`
}

export function useProjectsWorkspace({
  client,
  runtime,
  drafts,
  pkgDrafts, catalog,
}: {
  catalog: Catalog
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

  // The editor, scenario picker and digest all request the same scenario
  // during a render. Parse each immutable draft only once.
  const defaultScenarioForAgent = useMemo(() => {
    const cache = new Map<string, ScenarioDraft>()
    return (agent: string): ScenarioDraft => {
      const cached = cache.get(agent)
      if (cached) return cached
      const d = drafts[agentDraftKey(agent, false)]
      const src = d ? (d.loopFiles?.[d.loopEntry] ?? d.loop) : ''
      const starter = d?.detail?.scenarios?.find(s => s.id === 'starter')
      const scenarioYaml = catalog.templates?.find(t => t.scenario && lf(t.loop).trim() === src.trim())?.scenario
      const seeded = scenarioYaml ? { id: 'starter', yaml: lf(scenarioYaml) } : defaultScenarioForSource(src)
      const scenario = starter && (!d?.dirty || seeded.id === 'sample' || seeded.id === 'echo')
        ? { ...starter, name: starter.path.split('/').pop()! }
        : { id: seeded.id, name: `${seeded.id}.yaml`, yaml: seeded.yaml, generated: true }
      cache.set(agent, scenario)
      return scenario
    }
  }, [drafts, catalog.templates])

  const getScenarios = useCallback(
    (agent: string): ScenarioDraft[] => {
      const defaults = [defaultScenarioForAgent(agent)]
      const draft = drafts[agentDraftKey(agent, false)]
      const files = draft && (draft.loopFiles ?? { [draft.loopEntry]: draft.loop })
      if (files && draft && Object.values(files).some((source) => source.includes('onText'))) {
        const commands = findLoopCommands(files, draft.loopEntry)
        for (const { command, reply } of commands) {
          const id = commandScenarioId(command)
          if (defaults.some((scenario) => scenario.id === id)) continue
          defaults.push({ id, name: `${id}.yaml`, yaml: commandScenarioYaml(command, reply), generated: true })
        }
      }
      const saved = draft?.detail?.scenarios ?? []
      const edited = scenariosByAgent[agent] ?? []
      const combined = new Map(defaults.map((scenario) => [scenario.id, scenario]))
      for (const sc of saved) {
        if (!combined.has(sc.id) || sc.id !== 'starter') combined.set(sc.id, { ...sc, name: sc.id + '.yaml' })
      }
      for (const scenario of edited) {
        // Running a generated scenario records its status. Only a manual YAML
        // edit should detach the expected reply from its source.
        if (scenario.generated && combined.get(scenario.id)?.yaml !== scenario.yaml) continue
        combined.set(scenario.id, scenario)
      }
      return [...combined.values()]
    },
    [defaultScenarioForAgent, drafts, scenariosByAgent],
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
      const cur = prev[agent] ?? []
      const idx = cur.findIndex((s) => s.id === scenario.id)
      const next = idx >= 0 ? cur.map((s, i) => (i === idx ? scenario : s)) : [...cur, scenario]
      return { ...prev, [agent]: next }
    })
    setActiveScenarioByAgent((prev) => ({ ...prev, [agent]: scenario.id }))
  }, [])

  const addScenario = useCallback(
    (agent: string, idRaw: string, yaml?: string): ScenarioDraft => {
      const base = idRaw.trim().replace(/\.ya?ml$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-') || `scenario-${Date.now()}`
      const taken = new Set(getScenarios(agent).map(s => s.id))
      let id = base.slice(0, 64)
      for (let n = 2; taken.has(id); n++) id = base.slice(0, 58) + '-' + n
      const draft: ScenarioDraft = {
        id,
        name: `${id}.yaml`,
        yaml: yaml ?? defaultScenarioForSource('').yaml,
        dirty: true,
      }
      upsertScenario(agent, draft)
      return draft
    },
    [getScenarios, upsertScenario],
  )

  const updateScenarioYaml = useCallback((agent: string, scenarioId: string, yaml: string) => {
    const seed = getScenarios(agent).find((sc) => sc.id === scenarioId)
    if (!seed || seed.yaml === yaml) return
    setScenariosByAgent((prev) => {
      const cur = new Map((prev[agent] ?? []).map((sc) => [sc.id, sc]))
      cur.set(scenarioId, { ...seed, yaml, dirty: true, generated: false, lastStatus: undefined })
      return { ...prev, [agent]: [...cur.values()] }
    })
  }, [getScenarios])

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
      const snapshot = tryDraftSnapshot(d)
      if (!snapshot) return ''
      return computeDraftDigest({
        yaml: sc.yaml,
        loop: snapshot.request.loop,
        loopFiles: d.loopFiles ?? undefined,
        loopEntry: d.loopEntry,
        instructions: d.instructions,
        model: snapshot.model,
        agentYaml: snapshot.request.agent_yaml,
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
      const sc = scenarioId ? getScenarios(agent).find((s) => s.id === scenarioId) : getActiveScenario(agent)
      if (!sc) return { blockedReason: t('projects.draftTest.stale') }
      const snapshot = tryDraftSnapshot(d)
      if (!snapshot) return { blockedReason: t('projects.invalidConfig') }
      const base = d.detail && initialForm(d.name, d.detail, null, catalog)
      const hasOtherConfigEdits = d.rawDirty
        ? d.dirty && d.yaml !== d.detail?.agent_yaml
        : !!base && d.dirty && buildYAML({ ...d.form, model: base.model }, d.detail) !== buildYAML(base, d.detail)
      const built = buildDraftLoopTestRequest({
        agent: d.form.name,
        isNew: d.name === NEW_DRAFT,
        spawn: d.form.spawn,
        yaml: sc.yaml,
        loop: snapshot.request.loop,
        loopFiles: d.loopFiles ?? undefined,
        loopEntry: d.loopEntry,
        instructions: d.instructions,
        model: snapshot.model,
        agentYaml: snapshot.request.agent_yaml,
        savedInstructions: d.detail ? lf(d.detail.instructions) : undefined,
        savedModel: d.detail?.model ?? d.detail?.agent?.model,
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
        const cur = new Map((prev[agent] ?? []).map((item) => [item.id, item]))
        cur.set(sc.id, { ...sc, lastStatus: 'running' })
        return { ...prev, [agent]: [...cur.values()] }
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
          return { ...prev, [agent]: cur.map((item) => (item.id === sc.id && item.yaml === sc.yaml ? { ...item, lastStatus: result.ok ? 'pass' : 'fail' } : item)) }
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
          return { ...prev, [agent]: cur.map((item) => (item.id === sc.id && item.yaml === sc.yaml ? { ...item, lastStatus: 'fail' } : item)) }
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
    [client, dirtyPackages, drafts, getActiveScenario, getScenarios, runtime, catalog],
  )

  const [savingScenario, setSavingScenario] = useState(false)
  const saveScenario = async (agent: string, sc: ScenarioDraft) => {
    const identity = identityRef.current
    setSavingScenario(true)
    try {
      const saved = await client.saveScenario(agent, sc.id, sc.yaml, sc.revision)
      if (identity !== identityRef.current) return
      setScenariosByAgent(prev => {
        const current = new Map((prev[agent] ?? []).map(v => [v.id, v]))
        const latest = current.get(sc.id) ?? sc
        current.set(sc.id, {
          ...latest, path: saved.path, revision: saved.revision,
          generated: false, dirty: latest.yaml !== sc.yaml,
        })
        return { ...prev, [agent]: [...current.values()] }
      })
      toast(t('projects.scenarioSaved', { path: saved.path }), 'success')
    } catch (err) {
      if (identity === identityRef.current) toastError(err)
    } finally { setSavingScenario(false) }
  }

  const resetScenarios = (agent: string) => {
    setScenariosByAgent(prev => ({ ...prev, [agent]: [] }))
    setActiveScenarioByAgent(prev => ({ ...prev, [agent]: '' }))
    runSeqRef.current++
    setTestingAgent('')
  }

  // Keep authored mock YAML and selection on first apply. Runs from the
  // anonymous draft are not evidence about the installed definition.
  function adoptScenarios(name: string) {
    function move<T>(prev: Record<string, T>) {
      const next = { ...prev }
      if (prev[NEW_DRAFT]) next[name] = prev[NEW_DRAFT]
      else delete next[name]
      delete next[NEW_DRAFT]
      return next
    }
    setScenariosByAgent(move)
    setActiveScenarioByAgent(move)
    setDraftRunsByAgent(prev => ({ ...prev, [NEW_DRAFT]: [], [name]: [] }))
    setSelectedRunIdByAgent(prev => ({ ...prev, [NEW_DRAFT]: '', [name]: '' }))
    runSeqRef.current++
    setTestingAgent('')
  }

  return {
    saveScenario, savingScenario, resetScenarios,
    hasScenarioEdits: (name: string) => scenariosByAgent[name]?.some(s => s.dirty) ?? false,
    dirtyScenarios: Object.values(scenariosByAgent).some(list => list.some(s => s.dirty)),
    clearNewDraft: () => adoptScenarios(NEW_DRAFT),
    adoptScenarios,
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
