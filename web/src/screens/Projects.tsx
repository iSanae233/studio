// Projects Workbench: IDE-style explorer + multi-tab cross-resource editor
// for managing multi-file loops, static agents, spawn profiles, and shared packages.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EditorView } from '@codemirror/view'
import { startCompletion } from '@codemirror/autocomplete'
import { BookOpen, Check, ChevronDown, ChevronRight, FolderKanban, List, Play, Plus, RefreshCw, Save, Settings, Star } from 'lucide-react'
import { errorMessage } from '@/api/client'
import type { AgentRow, PluginsList, ScriptPackage, StudioProject } from '@/api/types'
import { AsyncView, Banner, Button, Chip, CopyButton, Dot, EmptyState, IconButton, Segmented, Select, Spinner, cx, toneText, type Option, type Tone } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { Split } from '@/components/ui/Split'
import { t, useLang } from '@/i18n'
import { SKIP_GUARD, useAsync, useDebounced, useScreenActions, useUnsavedGuard } from '@/lib/hooks'
import { isPathVisible } from '@/nav'
import { analyze, scriptSupport, type ScriptDiagnostic, type ScriptOptions, type Severity } from '@/script'
import { useCatalog, useClient, useSession } from '@/state/session'
import { confirm, toast, toastError, useUI } from '@/state/ui'
import { deleteSandclave } from './agentActions'
import { ConfigTab } from './builder/ConfigTab'
import { DocsPane } from './builder/DocsPane'
import { RunPanel, type RunPanelHandle } from './builder/RunPanel'
import { addBundleFile, convertSingleToBundle, deleteBundleFile, inferLoopEntry, relativeImportSnippet, starterModuleSource } from './builder/loopFiles'
import { buildYAML, checkLabels, effectiveCapabilities, initialForm, loopStatus, type BuilderForm } from './builder/model'
import { AgentsListView } from './projects/AgentsListView'
import {
  NewProjectDialog,
  NewResourceDialog,
  ProjectSettingsDialog,
  type NewResourceKind,
} from './projects/Dialogs'
import { Explorer } from './projects/Explorer'
import { TabBar } from './projects/TabBar'
import { TopologyView } from './projects/TopologyView'
import type { TopologyJumpTarget } from '@/lib/topology'
import {
  agentDraftKey,
  buildOrchestratorWorkerScaffold,
  closeAgentTabs,
  closeTab,
  draftFromDetail,
  openTab,
  orderDirtyDrafts,
  packageDraftKey,
  tabId,
  type AgentDraft,
  type PackageFileDraft,
  type ProjectTab,
  type ProjectTabInput,
} from './projects/model'

type Dock = '' | 'run' | 'docs'

const SEVERITY_TONE: Record<Severity, Tone> = { error: 'danger', warning: 'warning', info: 'accent', hint: 'neutral' }
const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 }

export default function Projects() {
  const { project: paramProject = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const client = useClient()
  const catalog = useCatalog()
  const runtime = useSession((s) => s.runtime)
  const isVirtualCell = runtime?.cell?.mode === 'virtual'
  const canEditRawConfig = isPathVisible('/configuration/yaml', runtime)
  const lang = useLang()

  const { data: projects, error: projErr, loading: projLoad, reload: reloadProjects } = useAsync(
    (s) => client.projects(s),
    [client],
  )
  const { data: allAgents, error: agentsErr, loading: agentsLoad, reload: reloadAgents } = useAsync((s) => client.agents(s), [client])
  const credentials = useAsync(async (signal) => {
    const res = await client.credentials('', signal)
    return (res.credentials ?? []).map((c) => c.service).sort()
  }, [client])
  const credentialServices = credentials.data
  const plugins = useAsync((signal) => client.plugins(signal), [client])
  const { data: pluginsData, reload: reloadPlugins } = plugins

  const wantAgent = searchParams.get('agent') ?? ''
  const wantSpawn = searchParams.get('spawn') === 'true'
  const wantOpen = searchParams.get('open') ?? 'loop'
  const wantFile = searchParams.get('file') ?? ''
  const wantLine = Number(searchParams.get('line') ?? '') || 0
  const wantUnassigned = searchParams.get('unassigned') === '1'

  const [selectedProject, setSelectedProject] = useState<string>(paramProject || (wantUnassigned ? '__unassigned__' : '__all__'))
  useEffect(() => {
    if (paramProject) {
      setSelectedProject(paramProject)
      return
    }
    if (wantUnassigned) {
      setSelectedProject('__unassigned__')
      return
    }
    if (!wantAgent) {
      setSelectedProject('__all__')
    }
  }, [paramProject, wantAgent, wantUnassigned])

  const selectProject = useCallback(
    (p: string) => {
      setSelectedProject(p)
      navigate(p === '__all__' ? '/projects' : p === '__unassigned__' ? '/projects?unassigned=1' : '/projects/' + encodeURIComponent(p), {
        replace: true,
      })
    },
    [navigate],
  )

  const activeProjectObj = useMemo<StudioProject | null>(
    () => (projects ?? []).find((p) => p.name === selectedProject) ?? null,
    [projects, selectedProject],
  )

  const [tabs, setTabs] = useState<ProjectTab[]>([])
  const [activeTabId, setActiveTabId] = useState('')
  const [revealKey, setRevealKey] = useState('')
  const [drafts, setDrafts] = useState<Record<string, AgentDraft>>({})
  const [pkgDrafts, setPkgDrafts] = useState<Record<string, PackageFileDraft>>({})
  const [dock, setDock] = useState<Dock>('')
  const [viewMode, setViewMode] = useState<'agents' | 'editor' | 'topology'>(wantAgent ? 'editor' : 'agents')
  const [issuesOpen, setIssuesOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null)

  const [newProjOpen, setNewProjOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [newRes, setNewRes] = useState<{ open: boolean; kind: NewResourceKind; target?: string; spawn?: boolean }>({
    open: false,
    kind: 'agent',
  })

  const runPanel = useRef<RunPanelHandle>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const pendingJumpLineRef = useRef<number | null>(null)

  const applyPendingLineJump = useCallback((view: EditorView | null) => {
    const lineNum = pendingJumpLineRef.current
    if (!view || !lineNum || lineNum < 1) return
    pendingJumpLineRef.current = null
    const clamped = Math.min(Math.max(1, lineNum), view.state.doc.lines)
    const line = view.state.doc.line(clamped)
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    })
    view.focus()
  }, [])

  const dirtyCount = useMemo(() => {
    const a = Object.values(drafts).filter((d) => d.dirty).length
    const p = Object.values(pkgDrafts).filter((d) => d.dirty).length
    return a + p
  }, [drafts, pkgDrafts])

  useUnsavedGuard(dirtyCount > 0, {
    title: t('common.discardTitle'),
    message: t('projects.discardMessage'),
    confirmLabel: t('common.discard'),
    danger: true,
  })

  const refreshAll = useCallback(() => {
    reloadProjects()
    reloadAgents()
    reloadPlugins(true)
    credentials.reload(true)
  }, [reloadProjects, reloadAgents, reloadPlugins, credentials.reload])

  const { projectAgents, projectSpawns, projectPackages } = useMemo(() => {
    const rows = allAgents ?? []
    const filterFn = (r: AgentRow) =>
      selectedProject === '__all__' ? true : selectedProject === '__unassigned__' ? !r.project : r.project === selectedProject
    const matched = rows.filter(filterFn)
    const allPkgs: ScriptPackage[] = pluginsData?.packages ?? []
    const linked = activeProjectObj
      ? allPkgs.filter((p) => (activeProjectObj.packages ?? []).includes(p.name))
      : allPkgs
    return {
      projectAgents: matched.filter((r) => !r.spawn),
      projectSpawns: matched.filter((r) => r.spawn),
      projectPackages: linked,
    }
  }, [allAgents, selectedProject, activeProjectObj, pluginsData])

  const ensureAgentDraft = useCallback(
    async (name: string, spawn: boolean): Promise<AgentDraft | null> => {
      const key = agentDraftKey(name, spawn)
      if (drafts[key]) return drafts[key]
      try {
        const detail = await client.agent(name, undefined, { spawn })
        const d = draftFromDetail(detail, catalog)
        setDrafts((prev) => (prev[key] ? prev : { ...prev, [key]: d }))
        return d
      } catch (err) {
        toastError(err)
        return null
      }
    },
    [client, catalog, drafts],
  )

  const handleSelectTab = useCallback(
    async (tab: ProjectTabInput, sourceList: PluginsList | undefined = pluginsData) => {
      let resolved: ProjectTabInput = tab
      if (tab.kind === 'package-file') {
        const pkey = packageDraftKey(tab.pkg, tab.file)
        if (!pkgDrafts[pkey]) {
          const pkg = (sourceList?.packages ?? []).find((p) => p.name === tab.pkg)
          const f = (pkg?.files ?? []).find((x) => x.name === tab.file)
          if (!f?.mtime) {
            toast(t('projects.noStamp'), 'warning')
            return
          }
          setPkgDrafts((prev) => ({
            ...prev,
            [pkey]: { pkg: tab.pkg, file: tab.file, source: f.source, mtime: f.mtime, dirty: false },
          }))
        }
      } else {
        const d = await ensureAgentDraft(tab.name, tab.spawn)
        if (!d) return
        if (tab.kind === 'agent-loop' && d.loopFiles && Object.keys(d.loopFiles).length > 0 && !(tab.file in d.loopFiles)) {
          const entry = inferLoopEntry(d.loopFiles, d.loopEntry)
          resolved = { ...tab, file: entry }
        }
      }
      setViewMode('editor')
      setTabs((prev) => {
        const next = openTab(prev, resolved)
        setActiveTabId(next.activeId)
        return next.tabs
      })
    },
    [ensureAgentDraft, pkgDrafts, pluginsData],
  )

  const deepLinkRef = useRef('')
  useEffect(() => {
    if (!wantAgent || !allAgents) return
    const sig = `${paramProject}|${wantAgent}|${wantSpawn ? '1' : '0'}|${wantOpen}|${wantFile}|${wantLine}`
    if (deepLinkRef.current === sig) return
    deepLinkRef.current = sig
    let cancelled = false
    const matchedRow = allAgents.find((a) => a.name === wantAgent && Boolean(a.spawn) === wantSpawn) ?? allAgents.find((a) => a.name === wantAgent)
    const targetProject = matchedRow?.project || paramProject || '__unassigned__'
    setSelectedProject(targetProject)
    setRevealKey(agentDraftKey(wantAgent, wantSpawn))
    setViewMode('editor')

    void ensureAgentDraft(wantAgent, wantSpawn).then((d) => {
      if (cancelled || !d) return
      const entryFile = d.loopFiles && Object.keys(d.loopFiles).length > 0 ? inferLoopEntry(d.loopFiles, d.loopEntry) : 'loop.ts'
      const resolvedFile =
        wantFile && (!d.loopFiles || Object.keys(d.loopFiles).length === 0 || wantFile in d.loopFiles)
          ? wantFile
          : entryFile
      if (wantOpen === 'loop' && wantLine > 0) {
        pendingJumpLineRef.current = wantLine
      }
      const targetTab: ProjectTabInput =
        wantOpen === 'config'
          ? { kind: 'agent-config', name: wantAgent, spawn: wantSpawn }
          : wantOpen === 'prompt'
            ? { kind: 'agent-prompt', name: wantAgent, spawn: wantSpawn }
            : { kind: 'agent-loop', name: wantAgent, spawn: wantSpawn, file: resolvedFile }
      setTabs((prev) => {
        const next = openTab(prev, targetTab)
        setActiveTabId(next.activeId)
        return next.tabs
      })
      const nextParams = new URLSearchParams(searchParams)
      nextParams.delete('agent')
      nextParams.delete('spawn')
      nextParams.delete('open')
      nextParams.delete('file')
      nextParams.delete('line')
      if (targetProject === '__unassigned__' && !paramProject) {
        nextParams.set('unassigned', '1')
      }
      setSearchParams(nextParams, { replace: true, state: SKIP_GUARD })
    })
    return () => {
      cancelled = true
    }
  }, [wantAgent, wantSpawn, wantOpen, wantFile, wantLine, allAgents, paramProject, ensureAgentDraft, searchParams, setSearchParams])

  const closeEditor = (id: string) => {
    const next = closeTab(tabs, activeTabId, id)
    setTabs(next.tabs)
    setActiveTabId(next.activeId)
  }

  const handleCloseTab = async (id: string) => {
    const tab = tabs.find((item) => item.id === id)
    if (!tab || busy) return
    const pkg = tab.kind === 'package-file'
    const key = pkg ? packageDraftKey(tab.pkg, tab.file) : agentDraftKey(tab.name, tab.spawn)
    const last = pkg || !tabs.some((other) => other.id !== id && other.kind !== 'package-file' &&
      other.name === tab.name && other.spawn === tab.spawn)
    if (last) {
      const dirty = pkg ? pkgDrafts[key]?.dirty : drafts[key]?.dirty
      if (dirty && !(await confirm({
        title: t('common.discardTitle'), message: t('projects.closeDraft', { key }),
        confirmLabel: t('common.discard'), danger: true,
      }))) return
      if (pkg) setPkgDrafts(({ [key]: removed, ...rest }) => rest)
      else setDrafts(({ [key]: removed, ...rest }) => rest)
    }
    closeEditor(id)
  }

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? null, [tabs, activeTabId])

  const packageFiles = useMemo(() => {
    const out: Record<string, Record<string, string>> = {}
    for (const p of pluginsData?.packages ?? []) {
      const files: Record<string, string> = {}
      for (const f of p.files ?? []) files[f.name] = f.source
      out[p.name] = files
    }
    for (const pd of Object.values(pkgDrafts)) {
      if (!out[pd.pkg]) out[pd.pkg] = {}
      out[pd.pkg][pd.file] = pd.source
    }
    return out
  }, [pluginsData, pkgDrafts])

  const activeScriptCtx = useMemo<{ source: string; options: ScriptOptions; kind: 'agent-loop' | 'package-file' } | null>(() => {
    const preludeVersion = catalog.prelude_version > 0 ? catalog.prelude_version : 2
    if (!activeTab) return null
    if (activeTab.kind === 'package-file') {
      const pd = pkgDrafts[packageDraftKey(activeTab.pkg, activeTab.file)]
      if (!pd) return null
      return {
        kind: 'package-file',
        source: pd.source,
        options: {
          preludeVersion,
          capabilities: null,
          requireLoop: false,
          bundleFiles: packageFiles[activeTab.pkg],
          activeFile: activeTab.file,
          packageFiles,
        },
      }
    }
    if (activeTab.kind === 'agent-loop') {
      const draft = drafts[agentDraftKey(activeTab.name, activeTab.spawn)]
      if (!draft) return null
      const isMulti = !!draft.loopFiles && Object.keys(draft.loopFiles).length > 0
      const caps = effectiveCapabilities(draft.form.capabilities, catalog)
      const src = isMulti ? (draft.loopFiles![activeTab.file] ?? '') : draft.loop
      return {
        kind: 'agent-loop',
        source: src,
        options: {
          preludeVersion,
          capabilities: caps.length > 0 ? caps : null,
          requireLoop: !isMulti || activeTab.file === draft.loopEntry,
          bundleFiles: isMulti ? draft.loopFiles! : undefined,
          activeFile: isMulti ? activeTab.file : undefined,
          packageFiles,
        },
      }
    }
    return null
  }, [activeTab, catalog, drafts, pkgDrafts, packageFiles])

  const editorExtensions = useMemo(() => {
    if (!activeScriptCtx) return []
    return [scriptSupport(activeScriptCtx.options)]
  }, [activeScriptCtx])

  const debouncedScriptSource = useDebounced(activeScriptCtx?.source ?? '', 220)
  const activeAnalysis = useMemo<{ diagnostics: ScriptDiagnostic[]; failure: string }>(() => {
    if (!activeScriptCtx) return { diagnostics: [], failure: '' }
    try {
      return { diagnostics: analyze(debouncedScriptSource, activeScriptCtx.options), failure: '' }
    } catch (err) {
      return { diagnostics: [], failure: errorMessage(err) }
    }
  }, [activeScriptCtx, debouncedScriptSource, lang])

  const activeIssues = useMemo(
    () => [...activeAnalysis.diagnostics].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.from - b.from),
    [activeAnalysis.diagnostics],
  )
  const activeLoopStatus = useMemo(() => {
    if (!activeScriptCtx) return null
    return loopStatus(activeAnalysis.diagnostics, debouncedScriptSource !== activeScriptCtx.source, activeAnalysis.failure)
  }, [activeScriptCtx, activeAnalysis, debouncedScriptSource])

  const patchAgentDraft = (key: string, fn: (d: AgentDraft) => AgentDraft) => {
    setDrafts((prev) => {
      const cur = prev[key]
      if (!cur) return prev
      return { ...prev, [key]: { ...fn(cur), dirty: true } }
    })
  }

  const saving = useRef(false)
  const saveAll = async (only?: AgentDraft) => {
    if (busy || saving.current) return false
    const items = only ? orderDirtyDrafts([only], []) : orderDirtyDrafts(Object.values(drafts), Object.values(pkgDrafts))
    if (!items.length) return false
    saving.current = true
    if (only || items.length > 1) {
      const names = items.map((item) => item.kind === 'package-file'
        ? packageDraftKey(item.draft.pkg, item.draft.file)
        : agentDraftKey(item.draft.name, item.draft.spawn))
      if (!(await confirm({
        title: t(only ? 'projects.saveRun' : 'projects.saveAll'),
        message: t('projects.saveTargets', { names: names.join(', ') }),
        confirmLabel: t(only ? 'projects.saveRun' : 'projects.saveAll'),
      }))) {
        saving.current = false
        return false
      }
    }
    setBusy(true)
    setNotice(null)
    let savedCount = 0
    const inactive: string[] = []
    try {
      for (const item of items) {
        if (item.kind === 'package-file') {
          const { pkg, file, source, mtime } = item.draft
          const list = await client.savePackageFile(pkg, file, source, mtime)
          const stamp = list.packages?.find((p) => p.name === pkg)?.files?.find((f) => f.name === file)?.mtime
          if (!stamp) throw new Error(t('projects.noStamp'))
          plugins.setData(list)
          setPkgDrafts((prev) => {
            const k = packageDraftKey(pkg, file)
            return prev[k] ? { ...prev, [k]: { ...prev[k], mtime: stamp, dirty: prev[k] !== item.draft } } : prev
          })
          savedCount++
        } else {
          const d = item.draft
          const agentYaml = d.rawDirty ? d.yaml : buildYAML(d.form, d.detail)
          const res = await client.putAgent(d.name, {
            agent_yaml: agentYaml,
            loop: d.loopFiles ? (d.loopFiles[d.loopEntry] ?? d.loop) : d.loop,
            loop_files: d.loopFiles ?? undefined,
            loop_entry: d.loopFiles ? d.loopEntry : undefined,
            instructions: d.instructions,
            spawn: d.spawn,
            project: d.form.project || undefined,
            apply: true,
            persist: true,
            force: false,
            expect_mtime: d.mtime,
            expect_revision: d.revision,
          })
          if (!res.persisted || res.persist_error) {
            throw new Error(res.applied
              ? t('builder.persistFailed', { error: res.persist_error || res.note || d.name })
              : res.note || t('builder.notApplied'))
          }
          if (!res.applied) inactive.push(d.name)
          const akey = agentDraftKey(d.name, d.spawn)
          setDrafts((prev) => {
            const cur = prev[akey]
            if (!cur) return prev
            return { ...prev, [akey]: { ...cur, dirty: cur !== d, revision: res.files?.revision, mtime: res.files?.mtime ?? cur.mtime } }
          })
          savedCount++
        }
      }
      if (inactive.length) {
        setNotice({ text: t('projects.savedInactive', { names: inactive.join(', ') }), tone: 'warning' })
        return false
      }
      toast(t('projects.savedAll', { n: savedCount }), 'success')
      return true
    } catch (err) {
      const item = items[savedCount]
      const target = item.kind === 'agent' ? item.draft.name : item.draft.pkg + '/' + item.draft.file
      setNotice({ text: t('projects.partial', { target, saved: savedCount, pending: items.length - savedCount, error: errorMessage(err) }), tone: 'danger' })
      return false
    } finally {
      refreshAll()
      void useSession.getState().reloadCatalog()
      saving.current = false
      setBusy(false)
    }
  }

  const reloadActive = async () => {
    if (!activeTab || busy) return
    const tab = activeTab
    const pkg = tab.kind === 'package-file'
    const key = pkg ? packageDraftKey(tab.pkg, tab.file) : agentDraftKey(tab.name, tab.spawn)
    const before = pkg ? pkgDrafts[key] : drafts[key]
    if (!before || (before.dirty && !await confirm({
      title: t('projects.reload'), message: t('projects.closeDraft', { key }),
      confirmLabel: t('common.discard'), danger: true,
    }))) return
    setBusy(true)
    setNotice(null)
    try {
      if (pkg) {
        const list = await client.plugins()
        const file = list.packages?.find((p) => p.name === tab.pkg)?.files?.find((f) => f.name === tab.file)
        if (!file) throw new Error(t('projects.noStamp'))
        plugins.setData(list)
        setPkgDrafts((prev) => prev[key] === before ? { ...prev, [key]: {
          ...prev[key], source: file.source, mtime: file.mtime, dirty: false,
        } } : prev)
      } else {
        const fresh = draftFromDetail(await client.agent(tab.name, undefined, { spawn: tab.spawn }), catalog)
        setDrafts((prev) => prev[key] === before ? { ...prev, [key]: fresh } : prev)
      }
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  const validateActive = async () => {
    if (!activeTab) return
    setBusy(true)
    setNotice(null)
    try {
      if (activeTab.kind === 'package-file') {
        const d = pkgDrafts[packageDraftKey(activeTab.pkg, activeTab.file)]
        if (!d) return
        const errs = await client.validatePlugin({ kind: 'package', name: d.pkg, file: d.file, source: d.source })
        if (errs.length === 0) {
          setNotice({ text: t('projects.validationPassed'), tone: 'success' })
        } else {
          setNotice({ text: errs.join('\n'), tone: 'danger' })
        }
      } else {
        const d = drafts[agentDraftKey(activeTab.name, activeTab.spawn)]
        if (!d) return
        const agentYaml = d.rawDirty ? d.yaml : buildYAML(d.form, d.detail)
        const res = await client.validateAgent({
          name: d.name,
          agent_yaml: agentYaml,
          loop: d.loopFiles ? (d.loopFiles[d.loopEntry] ?? d.loop) : d.loop,
          loop_files: d.loopFiles ?? undefined,
          loop_entry: d.loopFiles ? d.loopEntry : undefined,
          instructions: d.instructions,
          spawn: d.spawn,
          project: d.form.project || undefined,
        })
        if (res.ok) {
          setNotice({ text: t('projects.validationPassed'), tone: 'success' })
        } else {
          setNotice({ text: (res.errors ?? []).join('\n'), tone: 'danger' })
        }
      }
    } catch (err) {
      setNotice({ text: errorMessage(err), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const createAgent = async (...args: Parameters<typeof client.putAgent>) => {
    const result = await client.putAgent(...args)
    if (!result.persisted || result.persist_error) throw new Error(result.persist_error || t('builder.notApplied'))
  }

  const handleCreateProject = async (name: string, description: string, scaffold: boolean) => {
    const defaultModel = catalog.models?.[0] ?? ''
    const prelude = catalog.prelude_version > 0 ? catalog.prelude_version : 2
    const pkgs: string[] = []
    if (scaffold) {
      const sc = buildOrchestratorWorkerScaffold(name, defaultModel, prelude)
      pkgs.push(sc.pkg.name)
      await client.createScriptPackage(sc.pkg.name, sc.pkg.file, sc.pkg.source)
      await client.createProject({ name, description, packages: pkgs })

      const workerForm: BuilderForm = {
        ...initialForm(sc.worker.name, null, null, catalog),
        project: name,
        spawn: true,
        model: sc.worker.model,
        capabilities: sc.worker.capabilities,
      }
      await createAgent(sc.worker.name, {
        agent_yaml: buildYAML(workerForm, null),
        loop: sc.worker.loopFiles[sc.worker.loopEntry],
        loop_files: sc.worker.loopFiles,
        loop_entry: sc.worker.loopEntry,
        instructions: sc.worker.instructions,
        spawn: true,
        project: name,
        apply: true,
        persist: true,
        force: false,
        expect_mtime: 0,
      })

      const leadForm: BuilderForm = {
        ...initialForm(sc.orchestrator.name, null, null, catalog),
        project: name,
        spawn: false,
        model: sc.orchestrator.model,
        capabilities: sc.orchestrator.capabilities,
        canContact: sc.orchestrator.canContact.join(', '),
      }
      await createAgent(sc.orchestrator.name, {
        agent_yaml: buildYAML(leadForm, null),
        loop: sc.orchestrator.loopFiles[sc.orchestrator.loopEntry],
        loop_files: sc.orchestrator.loopFiles,
        loop_entry: sc.orchestrator.loopEntry,
        instructions: sc.orchestrator.instructions,
        spawn: false,
        project: name,
        apply: true,
        persist: true,
        force: false,
        expect_mtime: 0,
      })
    } else {
      await client.createProject({ name, description, packages: [] })
    }
    setSelectedProject(name)
    navigate('/projects/' + encodeURIComponent(name), { replace: true })
    refreshAll()
    toast(t('projects.projectCreated', { name }), 'success')
  }

  const handleNewResourceSubmit = async (value: string) => {
    const kind = newRes.kind
    const prelude = catalog.prelude_version > 0 ? catalog.prelude_version : 2
    if (kind === 'agent' || kind === 'spawn') {
      const spawn = kind === 'spawn'
      const form: BuilderForm = {
        ...initialForm(value, null, null, catalog),
        project: selectedProject === '__all__' || selectedProject === '__unassigned__' ? '' : selectedProject,
        spawn,
        model: catalog.models?.[0] ?? '',
        capabilities: [...(catalog.default_capabilities ?? ['llm.chat'])],
      }
      const loopSrc = `// af-prelude-version: ${prelude}\nfunction loop() {\n  const msg = session.inbox()\n  if (!msg) return\n  session.send({ text: msg.text })\n}\n`
      await createAgent(value, {
        agent_yaml: buildYAML(form, null),
        loop: loopSrc,
        instructions: '',
        spawn,
        project: form.project || undefined,
        apply: true,
        persist: true,
        force: false,
        expect_mtime: 0,
      })
      refreshAll()
      await handleSelectTab({ kind: 'agent-loop', name: value, spawn, file: 'loop.ts' })
      return
    }
    if (kind === 'loop-file' && newRes.target !== undefined) {
      const spawn = !!newRes.spawn
      const d = await ensureAgentDraft(newRes.target, spawn)
      if (!d) return
      const base = d.loopFiles ?? convertSingleToBundle(d.loop).files
      const res = addBundleFile(base, value, starterModuleSource(value, prelude))
      if ('errorKey' in res) throw new Error(t(res.errorKey))
      const akey = agentDraftKey(d.name, spawn)
      patchAgentDraft(akey, (cur) => ({ ...cur, loopFiles: res.files }))
      await handleSelectTab({ kind: 'agent-loop', name: d.name, spawn, file: res.path })
      return
    }
    if (kind === 'package') {
      await client.createScriptPackage(value, 'helpers.ts', starterModuleSource('helpers.ts', prelude))
      if (activeProjectObj) {
        const nextPkgs = [...new Set([...(activeProjectObj.packages ?? []), value])]
        await client.putProject(activeProjectObj.name, {
          description: activeProjectObj.description,
          packages: nextPkgs,
          prompts: activeProjectObj.prompts,
        })
      }
      refreshAll()
      return
    }
    if (kind === 'package-file' && newRes.target) {
      const list = await client.savePackageFile(newRes.target, value, starterModuleSource(value, prelude))
      refreshAll()
      await handleSelectTab({ kind: 'package-file', pkg: newRes.target, file: value }, list)
    }
  }

  const projectOptions: Option[] = useMemo(() => {
    const opts: Option[] = [
      { value: '__all__', label: t('projects.allProjects') },
      ...(projects ?? []).map((p) => ({ value: p.name, label: p.name })),
      { value: '__unassigned__', label: t('projects.unassignedGroup') },
    ]
    return opts
  }, [projects, lang])

  const activeProjectName =
    selectedProject !== '__all__' && selectedProject !== '__unassigned__' ? selectedProject : ''

  const openNewAgentDialog = useCallback(() => {
    useUI.getState().setNewAgent(true, activeProjectName)
  }, [activeProjectName])

  const openNewSpawn = useCallback(() => {
    const qs = new URLSearchParams({ spawn: 'true' })
    if (activeProjectName) qs.set('project', activeProjectName)
    navigate('/new-agent?' + qs.toString())
  }, [activeProjectName, navigate])

  const handleDeleteAgent = useCallback(
    async (name: string, spawn: boolean) => {
      const gone = await deleteSandclave(client, name, spawn)
      if (!gone) return
      const next = closeAgentTabs(tabs, activeTabId, name, spawn)
      setTabs(next.tabs)
      setActiveTabId(next.activeId)
      const akey = agentDraftKey(name, spawn)
      setDrafts((prev) => {
        if (!(akey in prev)) return prev
        const copy = { ...prev }
        delete copy[akey]
        return copy
      })
      refreshAll()
    },
    [client, tabs, activeTabId, refreshAll],
  )

  const activeRunAgent = viewMode === 'editor' && activeTab && activeTab.kind !== 'package-file' && !activeTab.spawn ? activeTab.name : ''
  const runDraft = drafts[agentDraftKey(activeRunAgent, false)]
  const run = async () => {
    if (!activeRunAgent || !runDraft || busy || saving.current) return
    setDock('run')
    const panel = runPanel.current
    if (dock !== 'run' || !panel?.message.trim()) {
      requestAnimationFrame(() => runPanel.current?.focus())
      return
    }
    if (runDraft.dirty && !(await saveAll(runDraft))) return
    // React may replace the imperative handle on every render. Check the
    // actual target, thread and message before sending after an async save.
    const current = runPanel.current
    if (current?.thread === panel.thread && current.message === panel.message) current.run(activeRunAgent)
  }

  useScreenActions({
    save: () => void saveAll(),
    send: activeRunAgent ? () => void run() : undefined,
    refresh: refreshAll,
    help: () => setDock((d) => (d === 'docs' ? '' : 'docs')),
  })

  const jumpToDiagnostic = (d: ScriptDiagnostic) => {
    const v = editorViewRef.current
    if (!v) return
    const len = v.state.doc.length
    const from = Math.min(Math.max(d.from, 0), len)
    const to = Math.min(Math.max(d.to, from), len)
    v.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
    v.focus()
  }

  const insertDirectiveInActive = () => {
    if (!activeTab) return
    const preludeVersion = catalog.prelude_version > 0 ? catalog.prelude_version : 2
    const directive = `// af-prelude-version: ${preludeVersion}`
    if (activeTab.kind === 'package-file') {
      const pkey = packageDraftKey(activeTab.pkg, activeTab.file)
      setPkgDrafts((prev) => {
        const pd = prev[pkey]
        if (!pd || pd.source.split('\n').some((l) => l.trim().startsWith('// af-prelude-version:'))) return prev
        const nextSrc = pd.source === '' ? `${directive}\n` : `${directive}\n${pd.source}`
        return { ...prev, [pkey]: { ...pd, source: nextSrc, dirty: true } }
      })
      return
    }
    if (activeTab.kind === 'agent-loop') {
      const akey = agentDraftKey(activeTab.name, activeTab.spawn)
      patchAgentDraft(akey, (cur) => {
        const src = cur.loopFiles ? (cur.loopFiles[activeTab.file] ?? '') : cur.loop
        if (src.split('\n').some((l) => l.trim().startsWith('// af-prelude-version:'))) return cur
        const nextSrc = src === '' ? `${directive}\n` : `${directive}\n${src}`
        if (cur.loopFiles && Object.keys(cur.loopFiles).length > 0) {
          return {
            ...cur,
            loopFiles: { ...cur.loopFiles, [activeTab.file]: nextSrc },
            loop: activeTab.file === cur.loopEntry ? nextSrc : cur.loop,
          }
        }
        return { ...cur, loop: nextSrc }
      })
    }
  }

  const enableCapabilityInActive = (cap: string) => {
    if (!activeTab || activeTab.kind !== 'agent-loop') return
    const akey = agentDraftKey(activeTab.name, activeTab.spawn)
    patchAgentDraft(akey, (cur) => {
      const base = effectiveCapabilities(cur.form.capabilities, catalog)
      if (base.includes(cap)) return cur
      const nextSet = new Set([...base, cap])
      const allLabels = checkLabels(catalog.capabilities, [...cur.form.capabilities, cap])
      const next = allLabels.filter((l) => nextSet.has(l))
      return { ...cur, form: { ...cur.form, capabilities: next } }
    })
  }

  const handleSetLoopEntry = (name: string, spawn: boolean, file: string) => {
    const akey = agentDraftKey(name, spawn)
    patchAgentDraft(akey, (cur) => {
      if (!cur.loopFiles || !(file in cur.loopFiles)) return cur
      return { ...cur, loopEntry: file, loop: cur.loopFiles[file] ?? cur.loop }
    })
  }

  const handleDeleteLoopFile = (name: string, spawn: boolean, file: string) => {
    const akey = agentDraftKey(name, spawn)
    const cur = drafts[akey]
    if (!cur?.loopFiles) return
    const res = deleteBundleFile(cur.loopFiles, file, cur.loopEntry)
    if (!res) return
    patchAgentDraft(akey, (d) => ({
      ...d,
      loopFiles: res.files,
      loopEntry: res.entry,
      loop: res.files[res.entry] ?? d.loop,
    }))
    const closedId = tabId({ kind: 'agent-loop', name, spawn, file })
    if (tabs.some((tb) => tb.id === closedId)) {
      closeEditor(closedId)
      void handleSelectTab({ kind: 'agent-loop', name, spawn, file: res.entry })
    }
  }

  const editorBody = (() => {
    if (!activeTab) {
      return (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            title={t('projects.noTabTitle')}
            guidance={t('projects.noTabGuidance')}
            actionLabel={projects && projects.length === 0 ? t('projects.createProject') : undefined}
            onAction={projects && projects.length === 0 ? () => setNewProjOpen(true) : undefined}
          />
        </div>
      )
    }
    if (activeTab.kind === 'package-file') {
      const pkey = packageDraftKey(activeTab.pkg, activeTab.file)
      const pd = pkgDrafts[pkey]
      if (!pd) return null
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/20 px-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono text-muted">{`${activeTab.pkg}/${activeTab.file}`}</span>
              {activeLoopStatus && (
                <span className="flex min-w-0 items-center gap-1.5" role="status">
                  <Dot tone={activeLoopStatus.tone} />
                  <span className={cx('truncate', activeLoopStatus.tone === 'neutral' ? 'text-muted' : toneText(activeLoopStatus.tone))}>
                    {activeLoopStatus.text}
                  </span>
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <CopyButton text={`// af-import: ${activeTab.pkg}`} what={t('projects.copyImport')} size="sm" />
              <CopyButton text={pd.source} what={t('builder.whatLoop')} size="sm" />
              <IconButton
                icon={List}
                size="sm"
                label={t('builder.preludeApi')}
                onClick={() => {
                  const v = editorViewRef.current
                  if (!v) return
                  v.focus()
                  startCompletion(v)
                }}
              />
            </div>
          </div>
          <CodeEditor
            key={activeTab.id}
            language="typescript"
            value={pd.source}
            onChange={(val) =>
              setPkgDrafts((prev) => ({ ...prev, [pkey]: { ...prev[pkey], source: val, dirty: true } }))
            }
            extensions={editorExtensions}
            onReady={(v) => {
              editorViewRef.current = v
            }}
            className="min-h-0 flex-1"
          />
        </div>
      )
    }
    const akey = agentDraftKey(activeTab.name, activeTab.spawn)
    const draft = drafts[akey]
    if (!draft) return null

    if (activeTab.kind === 'agent-config') {
      const capLabels = checkLabels(catalog.capabilities, draft.form.capabilities)
      const skillLabels = checkLabels(catalog.tools, draft.form.skills)
      return (
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          <ConfigTab
            form={draft.form}
            patch={(p) => patchAgentDraft(akey, (cur) => ({ ...cur, form: { ...cur.form, ...p } }))}
            catalog={catalog}
            isNew={false}
            isVirtualCell={isVirtualCell}
            rawDirty={draft.rawDirty}
            capLabels={capLabels}
            skillLabels={skillLabels}
            onConfigureModel={() => navigate('/configuration/models')}
            onNavigate={(path) => navigate(path)}
            canEditRawConfig={canEditRawConfig}
            projects={projects ?? []}
            agents={allAgents ?? []}
            credentialServices={credentialServices ?? []}
          />
        </div>
      )
    }
    if (activeTab.kind === 'agent-prompt') {
      return (
        <CodeEditor
          key={activeTab.id}
          language="markdown"
          lineWrapping
          value={draft.instructions}
          onChange={(val) => patchAgentDraft(akey, (cur) => ({ ...cur, instructions: val }))}
          className="min-h-0 flex-1"
        />
      )
    }
    const isMulti = !!draft.loopFiles && Object.keys(draft.loopFiles).length > 0
    const value = isMulti ? (draft.loopFiles![activeTab.file] ?? '') : draft.loop
    const isEntry = !isMulti || activeTab.file === draft.loopEntry
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/20 px-3 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-muted">{activeTab.file}</span>
            {isEntry && (
              <Chip tone="accent">
                <Star className="mr-1 inline size-3 fill-current" />
                {t('builder.entryFileBadge')}
              </Chip>
            )}
            {activeLoopStatus && (
              <span className="flex min-w-0 items-center gap-1.5" role="status">
                <Dot tone={activeLoopStatus.tone} />
                <span className={cx('truncate', activeLoopStatus.tone === 'neutral' ? 'text-muted' : toneText(activeLoopStatus.tone))}>
                  {activeLoopStatus.text}
                </span>
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isMulti && !isEntry && (
              <CopyButton
                text={relativeImportSnippet(draft.loopEntry || 'loop.ts', activeTab.file)}
                what={t('builder.importSnippet')}
                size="sm"
              />
            )}
            <CopyButton text={value} what={t('builder.whatLoop')} size="sm" />
            <IconButton
              icon={List}
              size="sm"
              label={t('builder.preludeApi')}
              onClick={() => {
                const v = editorViewRef.current
                if (!v) return
                v.focus()
                startCompletion(v)
              }}
            />
          </div>
        </div>
        <CodeEditor
          key={activeTab.id}
          language="typescript"
          value={value}
          onChange={(val) =>
            patchAgentDraft(akey, (cur) => {
              if (cur.loopFiles && Object.keys(cur.loopFiles).length > 0) {
                const nextFiles = { ...cur.loopFiles, [activeTab.file]: val }
                return {
                  ...cur,
                  loopFiles: nextFiles,
                  loop: activeTab.file === cur.loopEntry ? val : cur.loop,
                }
              }
              return { ...cur, loop: val }
            })
          }
          extensions={editorExtensions}
          onReady={(v) => {
            editorViewRef.current = v
            applyPendingLineJump(v)
          }}
          className="min-h-0 flex-1"
        />
      </div>
    )
  })()

  const ensureDrafts = useCallback(
    async (items: { name: string; spawn: boolean }[]) => {
      await Promise.all(items.map((it) => ensureAgentDraft(it.name, it.spawn)))
    },
    [ensureAgentDraft],
  )

  useEffect(() => {
    if (viewMode === 'editor' && pendingJumpLineRef.current !== null && editorViewRef.current) {
      applyPendingLineJump(editorViewRef.current)
    }
  }, [viewMode, activeTabId, applyPendingLineJump])

  const handleTopologyJump = useCallback(
    (target: TopologyJumpTarget) => {
      if (target.kind === 'route') {
        navigate(target.path)
        return
      }
      pendingJumpLineRef.current = target.kind === 'agent-loop' ? (target.line ?? null) : null
      setViewMode('editor')
      if (target.kind === 'package-file') {
        void handleSelectTab({ kind: 'package-file', pkg: target.pkg, file: target.file })
      } else if (target.kind === 'agent-config') {
        void handleSelectTab({ kind: 'agent-config', name: target.name, spawn: target.spawn })
      } else {
        void handleSelectTab({ kind: 'agent-loop', name: target.name, spawn: target.spawn, file: target.file || 'loop.ts' })
      }
    },
    [navigate, handleSelectTab],
  )

  const center = viewMode === 'agents' ? (
    <AgentsListView
      rows={allAgents ?? null}
      loading={agentsLoad}
      error={agentsErr}
      projects={projects ?? []}
      selectedProject={selectedProject}
      onSelectProject={selectProject}
      onRetry={refreshAll}
      onEditLoop={(row, isSpawn) => void handleSelectTab({ kind: 'agent-loop', name: row.name, spawn: isSpawn, file: 'loop.ts' })}
      onChat={(name) => navigate('/playground?agent=' + encodeURIComponent(name))}
      onOpenBuilder={(name, isSpawn) => navigate('/agents/' + encodeURIComponent(name) + (isSpawn ? '?spawn=true' : ''))}
      onDeleteAgent={handleDeleteAgent}
      onNewAgent={openNewAgentDialog}
      onNewSpawn={openNewSpawn}
    />
  ) : viewMode === 'topology' ? (
    <TopologyView
      projectName={
        selectedProject === '__all__'
          ? t('projects.allProjects')
          : selectedProject === '__unassigned__'
            ? t('projects.unassignedGroup')
            : selectedProject
      }
      agents={projectAgents}
      spawns={projectSpawns}
      drafts={drafts}
      packages={projectPackages}
      client={client}
      catalog={catalog}
      initialAgent={projectAgents[0]?.name ?? ''}
      onEnsureDrafts={ensureDrafts}
      onJump={handleTopologyJump}
    />
  ) : (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
      <TabBar
        tabs={tabs}
        activeId={activeTabId}
        drafts={drafts}
        pkgDrafts={pkgDrafts}
        onSelect={setActiveTabId}
        onClose={handleCloseTab}
      />
      {editorBody}
      {activeScriptCtx && activeIssues.length > 0 && (
        <div className="shrink-0 border-t border-line bg-bg">
          <button
            type="button"
            onClick={() => setIssuesOpen((o) => !o)}
            aria-expanded={issuesOpen}
            className="flex h-7 w-full items-center gap-1.5 px-3 text-left text-xs font-semibold text-faint hover:text-text"
          >
            {issuesOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {t('builder.issues')}
            <span className="font-mono normal-case tracking-normal">{activeIssues.length}</span>
          </button>
          {issuesOpen && (
            <ul className="max-h-40 overflow-y-auto pb-1.5">
              {activeIssues.map((d, i) => (
                <li key={`${d.from}:${d.to}:${d.code ?? ''}:${i}`}>
                  <div className="flex w-full items-center gap-2 px-3 py-1 hover:bg-hover">
                    <button
                      type="button"
                      onClick={() => jumpToDiagnostic(d)}
                      title={t('builder.jumpToLine')}
                      className="flex min-w-0 flex-1 items-baseline gap-2 text-left text-xs focus-visible:outline-none"
                    >
                      <Dot tone={SEVERITY_TONE[d.severity]} className="translate-y-[-1px] self-center" />
                      <span className="w-12 shrink-0 font-mono text-xs text-faint">L{d.line}</span>
                      <span className="min-w-0 flex-1 break-words text-text">{d.message}</span>
                      {d.code && <Chip>{d.code}</Chip>}
                    </button>
                    {d.code === 'prelude.missing-directive' && (
                      <Button size="sm" icon={Plus} onClick={insertDirectiveInActive}>
                        {t('builder.insertDirective')}
                      </Button>
                    )}
                    {d.code === 'capability.missing' && d.capability && activeTab?.kind === 'agent-loop' && (
                      <Button size="sm" icon={Plus} onClick={() => enableCapabilityInActive(d.capability!)}>
                        {t('builder.enableCapability', { cap: d.capability })}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )

  const explorerPane = (
    <Explorer
      packagesPending={!plugins.data && (plugins.loading || !!plugins.error)}
      agents={projectAgents}
      spawns={projectSpawns}
      packages={projectPackages}
      drafts={drafts}
      pkgDrafts={pkgDrafts}
      activeTabId={activeTabId}
      revealKey={revealKey}
      showProjectBadge={selectedProject === '__all__'}
      onSelectTab={(tab) => void handleSelectTab(tab)}
      onNewAgent={() => setNewRes({ open: true, kind: 'agent' })}
      onNewSpawn={() => setNewRes({ open: true, kind: 'spawn' })}
      onNewLoopFile={(name, spawn) => setNewRes({ open: true, kind: 'loop-file', target: name, spawn })}
      onSetLoopEntry={handleSetLoopEntry}
      onDeleteLoopFile={handleDeleteLoopFile}
      onNewPackage={() => setNewRes({ open: true, kind: 'package' })}
      onNewPackageFile={(pkg) => setNewRes({ open: true, kind: 'package-file', target: pkg })}
      onChatAgent={(name) => navigate('/playground?agent=' + encodeURIComponent(name))}
      onOpenBuilder={(name, spawn) => navigate('/agents/' + encodeURIComponent(name) + (spawn ? '?spawn=true' : ''))}
      onDeleteAgent={(name, spawn) => void handleDeleteAgent(name, spawn)}
    />
  )

  const rightDock = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-l border-line bg-bg">
      <div className={dock === 'run' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {activeRunAgent ? (
          <RunPanel
            key={activeRunAgent}
            ref={runPanel}
            client={client}
            agent={activeRunAgent}
            onRun={() => void run()}
            hint={runDraft?.dirty ? t('projects.saveRun') : t('projects.runLive', { name: activeRunAgent })}
            onOpenPlayground={() => navigate('/playground?agent=' + encodeURIComponent(activeRunAgent))}
          />
        ) : <p className="p-3 text-muted">{t('projects.pickRun')}</p>}
      </div>
      <div className={dock === 'docs' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <DocsPane onOpenDocs={(path) => navigate(path)} />
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* Workbench Header */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-1.5">
        <FolderKanban className="size-4 shrink-0 text-accent" />
        <Select
          value={selectedProject}
          onChange={selectProject}
          options={projectOptions}
          className="min-w-0 max-w-56"
        />
        <Button size="sm" icon={Plus} onClick={() => setNewProjOpen(true)}>
          {t('projects.newProject')}
        </Button>
        {activeProjectObj && (
          <IconButton icon={Settings} label={t('projects.settings')} onClick={() => setSettingsOpen(true)} />
        )}
        <div className="flex-1" />
        {busy && <Spinner />}
        <IconButton icon={RefreshCw} label={t('projects.refreshLists')} onClick={refreshAll} disabled={busy} />
        {viewMode === 'editor' && activeTab && <Button size="sm" disabled={busy} onClick={() => void reloadActive()}>{t('projects.reload')}</Button>}
        <Button size="sm" icon={Check} onClick={() => void validateActive()} disabled={busy || !activeTab}>
          {t('builder.validate')}
        </Button>
        <Button size="sm" variant="primary" icon={Save} onClick={() => void saveAll()} disabled={busy || dirtyCount === 0}>
          {dirtyCount > 0 ? t('projects.saveAllCount', { n: dirtyCount }) : t('projects.saveAll')}
        </Button>
        <Segmented
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'agents', label: t('projects.viewAgents') },
            { value: 'editor', label: t('projects.viewEditor') },
            { value: 'topology', label: t('projects.viewTopology') },
          ]}
        />
        <Button
          size="sm"
          icon={Play}
          aria-pressed={dock === 'run'}
          onClick={() => setDock((d) => (d === 'run' ? '' : 'run'))}
        >
          {t('builder.run')}
        </Button>
        <IconButton
          icon={BookOpen}
          label={t('builder.docsButton')}
          aria-pressed={dock === 'docs'}
          onClick={() => setDock((d) => (d === 'docs' ? '' : 'docs'))}
        />
      </header>
      {notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)} className="mx-3 mt-2">
          <span className="whitespace-pre-wrap">{notice.text}</span>
        </Banner>
      )}
      {([['projects.packagesLoad', plugins], ['projects.credentialsLoad', credentials]] as const).map(([label, state]) =>
        state.error ? (
          <Banner key={label} tone="warning">
            {t(label)} · {errorMessage(state.error)}
            <Button size="sm" onClick={() => state.reload(true)}>{t('common.retry')}</Button>
          </Banner>
        ) : state.loading ? <span key={label} className="px-3 text-muted">{t(label)} · {t('projects.loading')}</span> : null)}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <AsyncView loading={projLoad} error={projErr} hasData={!!projects} retry={refreshAll} loadingText={t('projects.loading')}>
          <Split
            storageKey="projects:explorer"
            fixed="left"
            initial={240}
            min={180}
            max={380}
            minOther={400}
            left={explorerPane}
            right={
              <Split
                storageKey="projects:dock"
                fixed="right"
                initial={380}
                min={280}
                max={640}
                minOther={320}
                collapsed={dock === ''}
                left={center}
                right={rightDock}
              />
            }
          />
        </AsyncView>
      </div>

      <NewProjectDialog open={newProjOpen} onClose={() => setNewProjOpen(false)} onCreate={handleCreateProject} />
      <ProjectSettingsDialog
        key={activeProjectObj?.name ?? 'none'}
        open={settingsOpen}
        project={activeProjectObj}
        allPackages={pluginsData?.packages ?? []}
        onClose={() => setSettingsOpen(false)}
        onSave={async (name, description, packages) => {
          await client.putProject(name, { description, packages, prompts: activeProjectObj?.prompts })
          refreshAll()
          toast(t('projects.settingsSaved'), 'success')
        }}
        onDelete={async (name) => {
          await client.deleteProject(name)
          setSelectedProject('__unassigned__')
          navigate('/projects', { replace: true })
          refreshAll()
          toast(t('projects.projectDeleted', { name }), 'success')
        }}
      />
      <NewResourceDialog
        key={`${newRes.kind}:${newRes.target ?? ''}:${newRes.open ? 1 : 0}`}
        open={newRes.open}
        kind={newRes.kind}
        targetName={newRes.target}
        onClose={() => setNewRes((prev) => ({ ...prev, open: false }))}
        onSubmit={handleNewResourceSubmit}
      />
    </div>
  )
}
