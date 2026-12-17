// Projects Workbench: IDE-style explorer + multi-tab cross-resource editor
// for managing multi-file loops, static agents, spawn profiles, and shared packages.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EditorView } from '@codemirror/view'
import { startCompletion } from '@codemirror/autocomplete'
import { Cable, X, PanelLeft, Trash2, BookOpen, Check, ChevronDown, ChevronRight, FilePlus2, FlaskConical, FolderKanban, Info, List, Play, Plus, RefreshCw, RotateCcw, Save, Search, Settings, SlidersHorizontal, Sparkles, Star } from 'lucide-react'
import { ApiError, errorMessage } from '@/api/client'
import type { AgentRow, PluginsList, ScriptPackage, StudioProject } from '@/api/types'
import { SplitButton, AsyncView, Banner, Button, Chip, CopyButton, Dot, EmptyState, IconButton, Segmented, Select, Spinner, cx, toneText, type Option, type Tone } from '@/components/ui'
import { CodeEditor, applyEditorEdits } from '@/components/ui/CodeEditor'
import { Split } from '@/components/ui/Split'
import { t, useLang } from '@/i18n'
import { SKIP_GUARD, useAsync, useDebounced, useScreenActions, useStored, useUnsavedGuard } from '@/lib/hooks'
import { isPathVisible } from '@/nav'
import { analyze, scriptSupport, type ScriptDiagnostic, type ScriptOptions, type Severity } from '@/script'
import { extractTopLevelSymbols } from '@/script/project'
import { createSemanticProvider } from '@/script/semantic'
import { declaredStandardNames } from '@/script/standardTools'
import { resetProjectsLayout, useEditorPrefs } from '@/state/editorPrefs'
import { useCatalog, useClient, useSession } from '@/state/session'
import { confirm, toast, toastError, useUI } from '@/state/ui'
import { deleteSandclave } from './agentActions'
import { visibleTemplates } from './NewAgentDialog'
import { preferredTemplate } from './projects/templates'
import { AgentEditor } from './projects/AgentEditor'
import { ConfigTab } from './builder/ConfigTab'
import { DocsPane } from './builder/DocsPane'
import { RunPanel, type RunPanelHandle } from './builder/RunPanel'
import { addBundleFile, convertSingleToBundle, deleteBundleFile, inferLoopEntry, relativeImportSnippet, starterModuleSource } from './builder/loopFiles'
import { nameError, buildYAML, checkLabels, effectiveCapabilities, initialForm, loopHasToolDefs, loopStatus, type BuilderForm } from './builder/model'
import { AgentsListView } from './projects/AgentsListView'
import {
  NewProjectDialog,
  NewResourceDialog,
  ProjectSettingsDialog,
  type NewResourceKind,
} from './projects/Dialogs'
import { Explorer } from './projects/Explorer'
import { ExtractHelperDialog } from './projects/ExtractHelperDialog'
import { InspectorPane } from './projects/InspectorPane'
import {
  analyzeComposition,
  applyCompositionEdit,
  computeCompositionSnapshotDigest,
  planCompositionEdit,
  type CompositionIntent,
  type CompositionPlan,
  type CompositionSnapshot,
} from '@/script/composition'
import { ComposeDiffDialog } from './projects/ComposeDiffDialog'
import { ComposePanel } from './projects/ComposePanel'
import { QuickOpenDialog, type QuickOpenItem } from './projects/QuickOpenDialog'
import { StandardToolsDialog } from './projects/StandardToolsDialog'
import { ScenarioActions } from './projects/ScenarioActions'
import { RecipesDialog } from './projects/RecipesDialog'
import { ResultsDrawer, type DrawerTab } from './projects/ResultsDrawer'
import { TabBar } from './projects/TabBar'
import { TopologyView } from './projects/TopologyView'
import { commandScenarioId, useProjectsWorkspace } from './projects/useProjectsWorkspace'
import type { TopologyJumpTarget } from '@/lib/topology'
import {
  NEW_DRAFT, newAgentDraft, adoptTab, draftSnapshot, tryDraftSnapshot, loopSaveChange,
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

type Dock = '' | 'run' | 'docs' | 'inspector'

const SEVERITY_TONE: Record<Severity, Tone> = { error: 'danger', warning: 'warning', info: 'accent', hint: 'neutral' }
const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 }

export default function Projects() {
  const { project: paramProject = '', name: routeAgent } = useParams()
  const location = useLocation()
  const creating = location.pathname === '/new-agent'
  const composeId = useId()
  const composeToggle = useRef<HTMLButtonElement>(null)
  const [composeOpen, setComposeOpen] = useStored('sandclave-studio:projects.composeOpen', true)
  const [filesPreference, setFilesPreference] = useState<boolean>()
  const [persist, setPersist] = useStored('sandclave-studio:builder.persist', true)
  const [conflictKey, setConflictKey] = useState('')
  const [loadFailure, setLoadFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const client = useClient()
  const catalog = useCatalog()
  const runtime = useSession((s) => s.runtime)
  const isVirtualCell = runtime?.cell?.mode === 'virtual'
  const canEditRawConfig = isPathVisible('/configuration/yaml', runtime)
  const lang = useLang()
  const semanticAssist = useEditorPrefs((s) => s.semanticAssist)
  const setSemanticAssist = useEditorPrefs((s) => s.setSemanticAssist)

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

  const wantAgent = routeAgent || (creating ? NEW_DRAFT : searchParams.get('agent') ?? '')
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
  const [issuesOpen, setIssuesOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('problems')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null)

  const [newProjOpen, setNewProjOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [standardOpen, setStandardOpen] = useState(false)
  const [recipesOpen, setRecipesOpen] = useState(false)
  const [extractOpen, setExtractOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [layoutTick, setLayoutTick] = useState(0)
  const [width, setWidth] = useState(() => window.innerWidth)
  const filesOpen = filesPreference ?? width >= (viewMode === 'editor' && activeTabId ? 1480 : 960)
  const [newRes, setNewRes] = useState<{ open: boolean; kind: NewResourceKind; target?: string; spawn?: boolean }>({
    open: false,
    kind: 'loop-file',
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const workspace = useProjectsWorkspace({ client, runtime, drafts, pkgDrafts, catalog })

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
    const a = Object.values(drafts).filter(d => d.dirty || d.liveOnly).length
    const p = Object.values(pkgDrafts).filter((d) => d.dirty).length
    return a + p
  }, [drafts, pkgDrafts])

  useUnsavedGuard(dirtyCount > 0 || workspace.dirtyScenarios, {
    title: t('common.discardTitle'),
    message: t(workspace.dirtyScenarios ? 'projects.scenarioDiscard' : 'projects.discardMessage'),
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
    async (tab: ProjectTabInput, options: { sourceList?: PluginsList; createdFile?: boolean; openEntry?: boolean } = {}) => {
      const { sourceList = pluginsData, createdFile, openEntry } = options
      let resolved: ProjectTabInput = tab
      let entryFile: string | undefined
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
        const d = await ensureAgentDraft(tab.name, !!tab.spawn)
        if (!d) return
        entryFile = d.loopEntry
        if (tab.kind === 'agent-loop' && (openEntry || (!createdFile && !d.loopFiles))) resolved = { ...tab, file: d.loopEntry }
        else if (!createdFile && tab.kind === 'agent-loop' && d.loopFiles && Object.keys(d.loopFiles).length > 0 && !(tab.file in d.loopFiles)) {
          const entry = inferLoopEntry(d.loopFiles, d.loopEntry)
          resolved = { ...tab, file: entry }
        }
      }
      if (openEntry && tab.kind !== 'package-file') {
        setDock('')
        setRevealKey(agentDraftKey(tab.name, !!tab.spawn))
      }
      setViewMode('editor')
      setTabs((prev) => {
        const next = openTab(prev, resolved, entryFile)
        setActiveTabId(next.activeId)
        return next.tabs
      })
    },
    [ensureAgentDraft, pkgDrafts, pluginsData],
  )

  const adopted = useRef('')
  const [openedRoute, setOpenedRoute] = useState('')
  const routeKey = JSON.stringify([location.key, location.pathname, location.search, retry])
  useEffect(() => {
    if (!creating && !routeAgent) {
      setOpenedRoute('')
      return
    }
    const key = routeKey
    if (openedRoute === key) return
    if (routeAgent && adopted.current === agentDraftKey(routeAgent, wantSpawn)) {
      adopted.current = ''
      setOpenedRoute(key)
      return
    }
    let cancelled = false
    setLoadFailure('')
    setViewMode('editor')
    setDock('')
    const open = (draft: AgentDraft) => {
      if (cancelled) return
      setOpenedRoute(key)
      const { name, spawn, loopEntry, form } = draft
      const akey = agentDraftKey(name, spawn)
      setDrafts(prev => ({ ...prev, [akey]: draft }))
      setSelectedProject(form.project || '__unassigned__')
      setRevealKey(akey)
      const tab = openTab(tabs.filter(tab => tab.kind === 'package-file' || tab.name !== NEW_DRAFT || !creating), form.spawn ? { kind: 'agent-config', name, spawn }
        : { kind: 'agent-loop', name, spawn, file: loopEntry }, loopEntry)
      setTabs(tab.tabs)
      setActiveTabId(tab.activeId)
    }
    if (creating) {
      workspace.clearNewDraft()
      setComposeUndo(null)
      setComposeSelection(null)
      const id = searchParams.get('template')
      const seed = id ? visibleTemplates(catalog.templates).find(tpl => tpl.name === id)
        : !wantSpawn ? preferredTemplate(catalog) : undefined
      setNotice(id && id !== 'blank' && !seed ? { tone: 'warning', text: t('builder.missingTemplate', { name: id }) } : null)
      open({ ...newAgentDraft(catalog, seed ?? null, searchParams.get('project') ?? '', wantSpawn), runKey: key })
    } else if (routeAgent) {
      const saved = drafts[agentDraftKey(routeAgent, wantSpawn)]
      if (saved) open(saved)
      else void client.agent(routeAgent, undefined, { spawn: wantSpawn }).then(detail => {
        if (!cancelled) open(draftFromDetail(detail, catalog))
      }).catch(err => { if (!cancelled) setLoadFailure(errorMessage(err)) })
    }
    return () => { cancelled = true }
  }, [openedRoute, routeKey, routeAgent, creating, searchParams, wantSpawn, catalog, client, drafts])

  const deepLinkRef = useRef('')
  useEffect(() => {
    if (creating || routeAgent || !wantAgent || !allAgents) return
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
      const entryFile = d.loopFiles && Object.keys(d.loopFiles).length > 0 ? inferLoopEntry(d.loopFiles, d.loopEntry) : d.loopEntry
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
        const next = openTab(prev, targetTab, entryFile)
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
    const key = pkg ? packageDraftKey(tab.pkg, tab.file) : agentDraftKey(tab.name, !!tab.spawn)
    const last = pkg || !tabs.some((other) => other.id !== id && other.kind !== 'package-file' &&
      other.name === tab.name && other.spawn === tab.spawn)
    if (last) {
      const dirty = pkg ? pkgDrafts[key]?.dirty : drafts[key]?.dirty || drafts[key]?.liveOnly || (!tab.spawn && workspace.hasScenarioEdits(tab.name))
      if (dirty && !(await confirm({
        title: t('common.discardTitle'), message: t('projects.closeDraft', { key }),
        confirmLabel: t('common.discard'), danger: true,
      }))) return
      if (pkg) setPkgDrafts(({ [key]: removed, ...rest }) => rest)
      else {
        if (!tab.spawn) workspace.resetScenarios(tab.name)
        setDrafts(({ [key]: removed, ...rest }) => rest)
      }
    }
    closeEditor(id)
    if (tabs.length === 1) backToAgents()
  }

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? null, [tabs, activeTabId])

  const routeOpened = openedRoute === routeKey
  // A deep link names one agent. Once another resource is active, keep
  // the open tabs but stop showing the original agent in the breadcrumb.
  useEffect(() => {
    if (!routeOpened || (!routeAgent && !creating) || !activeTab || adopted.current) return
    if (activeTab.kind !== 'package-file' && activeTab.name === wantAgent && (!!activeTab.spawn === wantSpawn || creating)) return
    const path = selectedProject === '__all__' ? '/projects' : selectedProject === '__unassigned__'
      ? '/projects?unassigned=1' : '/projects/' + encodeURIComponent(selectedProject)
    navigate(path, { replace: true, state: SKIP_GUARD })
  }, [activeTab, creating, navigate, selectedProject, routeAgent, routeOpened, wantAgent, wantSpawn])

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
      const snapshot = tryDraftSnapshot(draft)
      const caps = snapshot ? effectiveCapabilities(snapshot.capabilities, catalog) : []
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

  const semanticProvider = useMemo(() => {
    if (!semanticAssist) return undefined
    return createSemanticProvider((loc) => {
      if (!activeTab || activeTab.kind !== 'agent-loop') return
      pendingJumpLineRef.current = loc.line
      void handleSelectTab({ kind: 'agent-loop', name: activeTab.name, spawn: !!activeTab.spawn, file: loc.file })
    })
  }, [semanticAssist, activeTab?.kind, activeTab && 'name' in activeTab ? activeTab.name : ''])

  useEffect(() => {
    return () => {
      semanticProvider?.dispose()
    }
  }, [semanticProvider])

  const editorExtensions = useMemo(() => {
    if (!activeScriptCtx) return []
    return [scriptSupport({ ...activeScriptCtx.options, semanticProvider })]
  }, [activeScriptCtx, semanticProvider])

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
  const saveAll = async (only?: AgentDraft, intent: 'save' | 'run' | 'live' | 'force' = 'save') => {
    if (busy || saving.current) return false
    const items = only ? [{ kind: 'agent' as const, draft: only }] : orderDirtyDrafts(Object.values(drafts), Object.values(pkgDrafts))
    if (!items.length) return false
    saving.current = true
    if (intent === 'run' || items.length > 1) {
      const names = items.map((item) => item.kind === 'package-file'
        ? packageDraftKey(item.draft.pkg, item.draft.file)
        : agentDraftKey(item.draft.form.name, item.draft.form.spawn))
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
    setConflictKey('')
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
          const snapshot = draftSnapshot(d)
          if (!snapshot) throw new Error(t('projects.invalidConfig'))
          const first = d.name === NEW_DRAFT
          const name = first ? d.form.name.trim() : d.name
          const spawn = d.form.spawn
          const bad = nameError(name)
          if (bad) {
            void handleSelectTab({ kind: 'agent-config', name: d.name, spawn: d.spawn })
            throw new Error(t(bad))
          }
          const akey = agentDraftKey(d.name, d.spawn)
          const dest = agentDraftKey(name, spawn)
          if (first && (drafts[dest]?.dirty || drafts[dest]?.liveOnly)) throw new Error(t('projects.pendingName', { name }))
          if (first && intent !== 'force' && (drafts[dest] || runtime?.agents?.some(a => a.name === name) ||
              allAgents?.some(a => a.name === name && !!a.spawn === spawn))) {
            if (!await confirm({ title: t('builder.overwriteTitle'), message: t('builder.overwriteMessage', { name }),
              confirmLabel: t('builder.forceSave'), danger: true })) return false
          }
          const change = intent === 'live' ? null : loopSaveChange(d.detail, snapshot.request)
          if (change && !await confirm({
            title: t(change.kind === 'copy' ? 'projects.moveSource' : 'projects.replaceSource'),
            message: (
              <div className="flex flex-col gap-3">
                <p>{change.kind === 'copy' ? t('projects.moveHelp', { name }) :
                  t(change.kind === 'file' ? 'projects.toFile' : 'projects.toFolder')}</p>
                <dl>
                  <dt className="text-xs text-muted">{t('projects.currentSource')}</dt>
                  <dd className="break-all font-mono text-sm" title={change.source}>{change.current}</dd>
                  <dt className="mt-2 text-xs text-muted">{t('projects.savedSource')}</dt>
                  <dd className="break-all font-mono text-sm" title={change.destination}>{change.next}</dd>
                </dl>
              </div>
            ),
            confirmLabel: t(change.kind === 'copy' ? 'projects.moveConfirm' : 'projects.replaceConfirm'),
          })) return false
          const grants = effectiveCapabilities(snapshot.capabilities, catalog)
          const files = snapshot.request.loop_files
          const entry = snapshot.request.loop_entry ?? 'loop.ts'
          const missing = new Set<string>()
          for (const [file, source] of Object.entries(files ?? { [entry]: snapshot.request.loop })) {
            const issues = analyze(source, {
              preludeVersion: catalog.prelude_version || 2, capabilities: grants,
              requireLoop: file === entry, bundleFiles: files, activeFile: files ? file : undefined, packageFiles,
            })
            for (const issue of issues) {
              if (issue.code === 'capability.missing' && issue.capability) missing.add(issue.capability)
            }
          }
          if (missing.size && !await confirm({
            title: t('projects.grantsTitle'),
            message: t('projects.grantsWarning', { name, grants: [...missing].sort().join(', ') }),
            confirmLabel: t('projects.applyAnyway'),
          })) return false
          const res = await client.putAgent(name, {
            ...snapshot.request,
            apply: true,
            persist: intent !== 'live',
            force: intent === 'force',
            expect_mtime: d.mtime,
            expect_revision: d.revision,
          })
          if (intent === 'live' && !res.applied) throw new Error(res.note || t('builder.notApplied'))
          const persistFailed = intent !== 'live' && (!res.persisted || !!res.persist_error)
          if (persistFailed && !res.applied) throw new Error(res.note || t('builder.notApplied'))
          if (!res.applied) inactive.push(name)
          const detail = first || d.rawDirty || d.detail?.source_path ? await client.agent(name, undefined, { spawn }).catch(() => null) : null
          setDrafts(prev => {
            const cur = prev[akey]
            if (!cur) return prev
            const next = { ...prev }
            delete next[akey]
            next[dest] = {
              ...cur, name, spawn, form: { ...cur.form, name, spawn },
              detail: detail ?? (cur.detail && { ...cur.detail, instructions: d.instructions,
                model: snapshot.model, persisted: !!res.persisted, agent_yaml: snapshot.request.agent_yaml }),
              dirty: cur !== d, liveOnly: persistFailed || !res.persisted,
              revision: res.persisted ? res.files?.revision ?? detail?.files?.revision : cur.revision,
              mtime: res.persisted ? res.files?.mtime ?? detail?.files?.mtime ?? cur.mtime : cur.mtime,
            }
            return next
          })
          if (first) {
            if (spawn) workspace.clearNewDraft()
            else workspace.adoptScenarios(name)
            setTabs(prev => prev.filter(tab => tab.kind === 'package-file' ||
              (!(spawn && tab.kind === 'agent-scenario' && tab.name === NEW_DRAFT) && (tab.name !== name || !!tab.spawn !== spawn)))
              .map(tab => adoptTab(tab, name, spawn)))
            setActiveTabId(id => id.startsWith(akey + ':') ? dest + id.slice(akey.length) : id)
            setRevealKey(dest)
            if (creating) {
              adopted.current = dest
              navigate('/agents/' + encodeURIComponent(name) + (spawn ? '?spawn=true' : ''), { replace: true, state: SKIP_GUARD })
            }
          }
          if (persistFailed) throw new Error(t('builder.persistFailed', { error: res.persist_error || res.note || name }))
          savedCount++
        }
      }
      if (inactive.length) {
        setNotice({ text: t('projects.savedInactive', { names: inactive.join(', ') }), tone: 'warning' })
        return false
      }
      toast(intent === 'live' ? t('builder.appliedLive') : t('projects.savedAll', { n: savedCount }), 'success')
      return true
    } catch (err) {
      const item = items[savedCount]
      if (item.kind === 'agent' && err instanceof ApiError && err.status === 409) {
        setConflictKey(agentDraftKey(item.draft.name, item.draft.spawn))
      }
      const target = item.kind === 'agent' ? item.draft.form.name : item.draft.pkg + '/' + item.draft.file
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
    const key = pkg ? packageDraftKey(tab.pkg, tab.file) : agentDraftKey(tab.name, !!tab.spawn)
    const before = pkg ? pkgDrafts[key] : drafts[key]
    if (!before || (((!pkg && !tab.spawn && workspace.hasScenarioEdits(tab.name)) || before.dirty || ('liveOnly' in before && before.liveOnly)) && !await confirm({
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
        const fresh = draftFromDetail(await client.agent(tab.name, undefined, { spawn: !!tab.spawn }), catalog)
        if (!tab.spawn) workspace.resetScenarios(tab.name)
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
        const d = drafts[agentDraftKey(activeTab.name, !!activeTab.spawn)]
        if (!d) return
        const snapshot = draftSnapshot(d)
        if (!snapshot) throw new Error(t('projects.invalidConfig'))
        const invalid = nameError(d.form.name)
        if (invalid) {
          void handleSelectTab({ kind: 'agent-config', name: d.name, spawn: d.spawn })
          throw new Error(t(invalid))
        }
        const res = await client.validateAgent({
          name: d.form.name.trim(),
          ...snapshot.request,
        })
        if (res.ok) {
          setNotice(res.warnings?.length ? { text: res.warnings.join('\n'), tone: 'warning' } :
            { text: t('projects.validationPassed'), tone: 'success' })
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
    if (kind === 'loop-file' && newRes.target !== undefined) {
      const spawn = !!newRes.spawn
      const d = await ensureAgentDraft(newRes.target, spawn)
      if (!d) return
      const base = d.loopFiles ?? convertSingleToBundle(d.loop, d.loopEntry).files
      const res = addBundleFile(base, value, starterModuleSource(value, prelude))
      if ('errorKey' in res) throw new Error(t(res.errorKey))
      const akey = agentDraftKey(d.name, spawn)
      patchAgentDraft(akey, (cur) => ({ ...cur, loopFiles: res.files }))
      await handleSelectTab({ kind: 'agent-loop', name: d.name, spawn, file: res.path }, { createdFile: true })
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
      await handleSelectTab({ kind: 'package-file', pkg: newRes.target, file: value }, { sourceList: list })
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
      if (viewMode === 'editor' && activeTab && activeTab.kind !== 'package-file' && activeTab.name === name && !!activeTab.spawn === spawn) backToAgents()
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
    [client, tabs, activeTabId, refreshAll, activeTab, viewMode, routeAgent, creating, activeProjectName],
  )

  const activeStaticAgent =
    viewMode === 'editor' &&
    activeTab &&
    activeTab.kind !== 'package-file' &&
    !drafts[agentDraftKey(activeTab.name, !!activeTab.spawn)]?.form.spawn && !activeTab.spawn
      ? activeTab.name
      : ''
  const activeRunAgent = activeStaticAgent
  const activeAgentDraft = activeStaticAgent ? drafts[agentDraftKey(activeStaticAgent, false)] : undefined
  const activeAgentRuns = activeStaticAgent ? (workspace.draftRunsByAgent[activeStaticAgent] ?? []) : []
  const activeSelectedRunId = activeStaticAgent ? (workspace.selectedRunIdByAgent[activeStaticAgent] ?? activeAgentRuns[0]?.id ?? '') : ''
  const activeSelectedRun = activeAgentRuns.find((r) => r.id === activeSelectedRunId) ?? activeAgentRuns[0] ?? null
  const activeAgentLoopFiles = useMemo(() => {
    if (!activeAgentDraft) return {}
    if (activeAgentDraft.loopFiles && Object.keys(activeAgentDraft.loopFiles).length > 0) {
      return activeAgentDraft.loopFiles
    }
    return activeAgentDraft.loop ? { [activeAgentDraft.loopEntry]: activeAgentDraft.loop } : {}
  }, [activeAgentDraft])

  const handleTestDraft = useCallback(
    async (agentName: string, scenarioId?: string) => {
      setIssuesOpen(true)
      setDrawerTab('tests')
      const res = await workspace.runDraftTest(agentName, scenarioId)
      if ('blockedReason' in res) {
        setNotice({ text: res.blockedReason, tone: 'warning' })
      }
    },
    [workspace],
  )

  const handleExtractHelper = useCallback(
    (filePath: string, fnName: string) => {
      if (!activeTab || activeTab.kind !== 'agent-loop') return
      const akey = agentDraftKey(activeTab.name, !!activeTab.spawn)
      const draft = drafts[akey]
      if (!draft) return
      const v = editorViewRef.current
      const sel = v ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : ''
      const helperSrc = `// af-prelude-version: ${catalog.prelude_version > 0 ? catalog.prelude_version : 2}\nexport function ${fnName}(): void {\n  ${sel.trim() || '// ...'}\n}\n`
      const importLine = `import { ${fnName} } from './${filePath.replace(/\.ts$/i, '')}'\n`
      patchAgentDraft(akey, (cur) => {
        const baseFiles =
          cur.loopFiles && Object.keys(cur.loopFiles).length > 0
            ? { ...cur.loopFiles }
            : convertSingleToBundle(cur.loop, cur.loopEntry).files
        const targetFile = activeTab.file
        const prevSrc = baseFiles[targetFile] ?? cur.loop
        const nextSrc = prevSrc.replace(/^(\/\/\s*af-prelude-version:[^\n]*\n)/i, `$1${importLine}`)
        return {
          ...cur,
          loopFiles: { ...baseFiles, [filePath]: helperSrc, [targetFile]: nextSrc },
          loopEntry: cur.loopEntry || 'loop.ts',
          loop: targetFile === (cur.loopEntry || 'loop.ts') ? nextSrc : cur.loop,
        }
      })
      void handleSelectTab({ kind: 'agent-loop', name: activeTab.name, spawn: activeTab.spawn, file: filePath }, { createdFile: true })
    },
    [activeTab, catalog.prelude_version, drafts, handleSelectTab],
  )

  const [composePlan, setComposePlan] = useState<Extract<CompositionPlan, { ok: true }> | null>(null)
  const [lastComposeIntent, setLastComposeIntent] = useState<CompositionIntent | null>(null)
  const [composeUndo, setComposeUndo] = useState<{ akey: string; snapshot: string; inverseFiles: Record<string, string>; prevCaps: string[]; prevSkills: string[]; prevMemory: string; prevYaml: string; nextYaml: string } | null>(null)
  const [composeSelection, setComposeSelection] = useState<{ agent: string; id: string } | null>(null)
  const [toolTarget, setToolTarget] = useState<{ agent: string; id?: string } | null>(null)


  const composeTargetKey = activeTab && activeTab.kind !== 'package-file' ? agentDraftKey(activeTab.name, !!activeTab.spawn) : ''
  const composeCallId = composeSelection?.agent === composeTargetKey ? composeSelection.id : undefined
  const composeDraft = composeTargetKey ? drafts[composeTargetKey] : undefined
  const isNew = composeDraft?.name === NEW_DRAFT
  const composeFiles = useMemo(() => {
    if (!composeDraft) return {}
    return composeDraft.loopFiles && Object.keys(composeDraft.loopFiles).length > 0
      ? composeDraft.loopFiles
      : { [composeDraft.loopEntry || 'loop.ts']: composeDraft.loop }
  }, [composeDraft])
  const composeEntry = composeDraft?.loopEntry || 'loop.ts'
  const composeSnapshot = useMemo<CompositionSnapshot | null>(() => {
    if (!composeDraft) return null
    return {
      endpoint: client.displayURL,
      cellId: runtime?.cell?.id ?? '',
      agent: composeDraft.name,
      spawn: composeDraft.form.spawn,
      entry: composeEntry,
      files: composeFiles,
      rawDirty: composeDraft.rawDirty,
      configSource: composeDraft.rawDirty ? composeDraft.yaml : undefined,
      memory: composeDraft.form.memory,
      capabilities: tryDraftSnapshot(composeDraft)?.capabilities ?? [],
      skills: composeDraft.form.skills,
      defaultCapabilities: catalog.default_capabilities ?? [],
      catalogLoopsDigest: catalog.standard_loops_digest,
      catalogToolsDigest: catalog.standard_tools_digest,
      preludeVersion: catalog.prelude_version > 0 ? catalog.prelude_version : 2,
      configuredPackages: (pluginsData?.packages ?? []).map((p) => p.name),
      catalogTools: catalog.tools ?? [],
      catalogCapabilities: catalog.capabilities ?? [],
    }
  }, [catalog, client.displayURL, composeDraft, composeEntry, composeFiles, pluginsData?.packages, runtime?.cell?.id])
  const composeAnalysis = useMemo(() => {
    if (!composeDraft) return null
    return analyzeComposition(
      composeFiles,
      composeEntry,
      { memory: composeDraft.form.memory, capabilities: tryDraftSnapshot(composeDraft)?.capabilities ?? [], skills: composeDraft.form.skills, rawDirty: composeDraft.rawDirty },
      catalog,
      (pluginsData?.packages ?? []).map((p) => p.name),
      composeCallId,
    )
  }, [catalog, composeDraft, composeEntry, composeFiles, pluginsData?.packages, composeCallId])

  const handlePlanCompose = (intent: CompositionIntent) => {
    if (!composeSnapshot) return
    const plan = planCompositionEdit(composeSnapshot, intent)
    if (!plan.ok) {
      setNotice({ tone: 'warning', text: plan.reason })
      return
    }
    setLastComposeIntent(intent)
    setComposePlan(plan)
  }

  const handleAcceptCompose = (applyConfig: boolean) => {
    if (!composeSnapshot || !composePlan || !composeTargetKey || !composeDraft) return
    const applied = applyCompositionEdit(composeSnapshot, composePlan, applyConfig)
    if (!applied.ok) {
      setNotice({ tone: 'warning', text: t('projects.compose.stalePreview') })
      return
    }
    const prevCaps = [...composeDraft.form.capabilities]
    const prevSkills = [...composeDraft.form.skills]
    const nextForm = {
      ...composeDraft.form,
      memory: applied.memory ?? composeDraft.form.memory,
      capabilities: applied.capabilities ?? prevCaps,
      skills: applied.skills ?? prevSkills,
    }
    let nextYaml = composeDraft.yaml
    if (!composeDraft.rawDirty && (applied.memory || applied.capabilities || applied.skills)) {
      try {
        nextYaml = buildYAML(nextForm, composeDraft.detail)
      } catch (err) {
        toastError(err)
        return
      }
    }
    patchAgentDraft(composeTargetKey, (cur) => {
      return {
        ...cur,
        form: nextForm,
        yaml: nextYaml,
        ...(cur.loopFiles && Object.keys(cur.loopFiles).length > 0
          ? { loopFiles: applied.files, loop: applied.files[composeEntry] ?? cur.loop }
          : { loop: applied.files[composeEntry] ?? cur.loop }),
      }
    })
    const afterSnap = computeCompositionSnapshotDigest({
      ...composeSnapshot,
      files: applied.files,
      memory: applied.memory ?? composeDraft.form.memory,
      capabilities: applied.capabilities ?? prevCaps,
      skills: applied.skills ?? prevSkills,
    })
    setComposeUndo({
      akey: composeTargetKey, snapshot: afterSnap, inverseFiles: applied.inverseFiles,
      prevCaps, prevSkills, prevMemory: composeDraft.form.memory, prevYaml: composeDraft.yaml, nextYaml,
    })
    if (lastComposeIntent?.kind === 'set-behavior' && !composeDraft.form.spawn) {
      workspace.selectScenario(composeDraft.name, '')
      setComposeSelection(null)
    }
    if ((lastComposeIntent?.kind === 'add-command' || lastComposeIntent?.kind === 'edit-command') && !composeDraft.form.spawn) {
      workspace.selectScenario(composeDraft.name, commandScenarioId(lastComposeIntent.command))
    }
    if (lastComposeIntent?.kind === 'customize-reply' || lastComposeIntent?.kind === 'expand-chat') {
      const edit = composePlan.edits[0]
      pendingJumpLineRef.current = applied.files[edit.file].slice(0, edit.from).split('\n').length +
        (lastComposeIntent.kind === 'customize-reply' ? 1 : 0)
      if (activeTab?.kind !== 'agent-loop' || activeTab.file !== edit.file) {
        void handleSelectTab({ kind: 'agent-loop', name: composeDraft.name, spawn: composeDraft.spawn, file: edit.file })
      }
    }
    setComposePlan(null)
  }

  const handleUndoCompose = () => {
    if (!composeUndo || !composeSnapshot) return
    if (computeCompositionSnapshotDigest(composeSnapshot) !== composeUndo.snapshot || composeDraft?.yaml !== composeUndo.nextYaml) {
      setNotice({ tone: 'warning', text: t('projects.compose.stalePreview') })
      setComposeUndo(null)
      return
    }
    patchAgentDraft(composeUndo.akey, (cur) => {
      const nextFiles = { ...(cur.loopFiles ?? {}), ...composeUndo.inverseFiles }
      const nextForm = { ...cur.form, memory: composeUndo.prevMemory, capabilities: composeUndo.prevCaps, skills: composeUndo.prevSkills }
      return {
        ...cur,
        form: nextForm,
        yaml: composeUndo.prevYaml,
        ...(cur.loopFiles && Object.keys(cur.loopFiles).length > 0
          ? { loopFiles: nextFiles, loop: nextFiles[composeEntry] ?? cur.loop }
          : { loop: composeUndo.inverseFiles[composeEntry] ?? cur.loop }),
      }
    })
    setComposeUndo(null)
  }

  const quickOpenItems = useMemo<QuickOpenItem[]>(() => {
    const items: QuickOpenItem[] = []
    if (activeStaticAgent) {
      const label = activeStaticAgent === NEW_DRAFT ? t('projects.newDraft') : activeStaticAgent
      for (const file of Object.keys(activeAgentLoopFiles).sort()) {
        items.push({
          id: `file:${file}`,
          kind: 'file',
          label: file,
          detail: label,
          onSelect: () => void handleSelectTab({ kind: 'agent-loop', name: activeStaticAgent, spawn: false, file }),
        })
        for (const sym of extractTopLevelSymbols(file, activeAgentLoopFiles[file] ?? '')) {
          const fileLines = (activeAgentLoopFiles[file] ?? '').split('\n')
          const symIdx = fileLines.findIndex((l) => new RegExp(`\\b${sym.name}\\b`).test(l))
          const symLine = symIdx >= 0 ? symIdx + 1 : 1
          items.push({
            id: `sym:${file}:${sym.name}`,
            kind: 'symbol',
            label: sym.name,
            detail: `${file}:${symLine}`,
            onSelect: () => {
              pendingJumpLineRef.current = symLine
              void handleSelectTab({ kind: 'agent-loop', name: activeStaticAgent, spawn: false, file })
            },
          })
        }
      }
      for (const sc of workspace.getScenarios(activeStaticAgent)) {
        items.push({
          id: `sc:${sc.id}`,
          kind: 'scenario',
          label: sc.name,
          detail: label,
          onSelect: () => void handleSelectTab({ kind: 'agent-scenario', name: activeStaticAgent, scenarioId: sc.id }),
        })
      }
      items.push({
        id: 'cmd:test-draft',
        kind: 'command',
        label: t('projects.testDraft'),
        detail: activeStaticAgent,
        onSelect: () => void handleTestDraft(activeStaticAgent),
      })
      items.push({
        id: 'cmd:compose',
        kind: 'command',
        label: t('projects.compose.button'),
        detail: activeStaticAgent,
        onSelect: () => {
          setComposeOpen(true)
          if (activeTab?.kind !== 'agent-loop') void handleSelectTab({ kind: 'agent-loop', name: activeStaticAgent, spawn: false, file: composeEntry })
        },
      })
    }
    return items
  }, [activeAgentLoopFiles, activeStaticAgent, activeTab, composeEntry, handleSelectTab, handleTestDraft, workspace])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        setQuickOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const runDraft = drafts[agentDraftKey(activeRunAgent, false)]
  const run = async (apply = false) => {
    if (!activeRunAgent || !runDraft || busy || saving.current) return
    setDock('run')
    const panel = runPanel.current
    if (dock !== 'run' || !panel?.message.trim()) {
      requestAnimationFrame(() => runPanel.current?.focus())
      return
    }
    if ((apply || runDraft.name === NEW_DRAFT) && !(await saveAll(runDraft, 'run'))) return
    // React may replace the imperative handle on every render. Check the
    // actual target, thread and message before sending after an async save.
    const current = runPanel.current
    if (current?.thread === panel.thread && current.message === panel.message) current.run(activeRunAgent === NEW_DRAFT ? runDraft.form.name.trim() : activeRunAgent)
  }

  useScreenActions({
    save: () => {
      if (viewMode === 'editor' && composeDraft) void saveAll(composeDraft, isVirtualCell || persist ? 'save' : 'live')
      else void saveAll()
    },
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
      const akey = agentDraftKey(activeTab.name, !!activeTab.spawn)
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
    const akey = agentDraftKey(activeTab.name, !!activeTab.spawn)
    if (drafts[akey]?.rawDirty) {
      void handleSelectTab({ kind: 'agent-yaml', name: activeTab.name, spawn: activeTab.spawn })
      return
    }
    if (!catalog.capabilities?.includes(cap)) {
      setNotice({ tone: 'warning', text: t('projects.unavailableGrant', { cap }) })
      return
    }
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
          <div className="flex min-h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/20 px-3 py-1 text-xs">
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
    const akey = agentDraftKey(activeTab.name, !!activeTab.spawn)
    const draft = drafts[akey]
    if (!draft) return null

    if (activeTab.kind === 'agent-config') {
      const capLabels = checkLabels(catalog.capabilities, draft.form.capabilities)
      const names = declaredStandardNames(draft.loopFiles ? Object.values(draft.loopFiles) : [draft.loop])
      const skillLabels = checkLabels(catalog.tools, [...draft.form.skills, ...names])
      return (
        <div className="mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-y-auto px-5">
          <ConfigTab
            form={draft.form}
            patch={(p) =>
              patchAgentDraft(akey, (cur) => {
                const nextForm = { ...cur.form, ...p }
                let nextYaml = cur.yaml
                if (!cur.rawDirty) {
                  try {
                    nextYaml = buildYAML(nextForm, cur.detail)
                  } catch {
                    /* keep prior yaml */
                  }
                }
                return { ...cur, form: nextForm, yaml: nextYaml }
              })
            }
            catalog={catalog}
            isNew={draft.name === NEW_DRAFT}
            isVirtualCell={isVirtualCell}
            rawDirty={draft.rawDirty}
            onRebuild={() =>
              patchAgentDraft(akey, (cur) => {
                try {
                  return { ...cur, yaml: buildYAML(cur.form, cur.detail), rawDirty: false }
                } catch {
                  return cur
                }
              })
            }
            loopSummary={{
              path: draft.detail?.source_path || draft.detail?.files?.loop_path || draft.detail?.agent?.loop || draft.loopEntry,
              fileCount: Object.keys(composeFiles).length,
            }}
            hasToolDefs={Object.values(composeFiles).some(src => loopHasToolDefs(src))}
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
    if (activeTab.kind === 'agent-yaml') {
      return (
        <CodeEditor
          key={activeTab.id}
          language="yaml"
          value={draft.yaml}
          onChange={(val) => patchAgentDraft(akey, (cur) => ({ ...cur, yaml: val, rawDirty: true }))}
          className="min-h-0 flex-1"
        />
      )
    }
    if (activeTab.kind === 'agent-scenario') {
      const sc = workspace.getScenarios(activeTab.name).find((s) => s.id === activeTab.scenarioId)
      return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/20 px-3 text-xs">
            {sc && <ScenarioActions draft={draft} scenario={sc} workspace={workspace} />}
          </div>
          <CodeEditor
            key={activeTab.id}
            language="yaml"
            value={sc?.yaml ?? ''}
            onChange={(val) => workspace.updateScenarioYaml(activeTab.name, activeTab.scenarioId, val)}
            className="min-h-0 flex-1"
          />
        </div>
      )
    }
    const files = Object.keys(draft.loopFiles ?? {}).sort()
    const hasBundle = files.length > 0
    const value = hasBundle ? (draft.loopFiles![activeTab.file] ?? '') : draft.loop
    const isEntry = !hasBundle || activeTab.file === draft.loopEntry
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-1 border-b border-line bg-surface/20 px-3 py-1 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            {files.length > 1 ? (
              <Select aria-label={t('projects.compose.sourceFile')} title={activeTab.file}
                className="w-44 max-w-[40vw]" mono options={files} value={activeTab.file}
                onChange={file => void handleSelectTab({ ...activeTab, file })} />
            ) : <span title={activeTab.file} className="truncate font-mono text-muted">{activeTab.file}</span>}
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
          <div className="flex max-w-full items-center gap-1 overflow-x-auto">
            {hasBundle && !isEntry && (
              <CopyButton
                text={relativeImportSnippet(draft.loopEntry || 'loop.ts', activeTab.file)}
                what={t('builder.importSnippet')}
                size="sm"
              />
            )}
            <CopyButton text={value} what={t('builder.whatLoop')} size="sm" />
            <Button size="sm" onClick={() => setStandardOpen(true)}>{t('projects.standard.title')}</Button>
            <Button size="sm" icon={Sparkles} onClick={() => setRecipesOpen(true)}>
              {t('projects.recipesButton')}
            </Button>
            <Button size="sm" icon={FilePlus2} onClick={() => setExtractOpen(true)}>
              {t('projects.extractButton')}
            </Button>
            <Button
              size="sm"
              aria-pressed={semanticAssist}
              onClick={() => setSemanticAssist(!semanticAssist)}
              className={cx(!semanticAssist && 'text-muted hover:text-text')}
            >
              <span
                aria-hidden
                className={cx(
                  'size-1.5 shrink-0 rounded-full transition-colors duration-100',
                  semanticAssist ? 'bg-success' : 'border border-faint bg-transparent',
                )}
              />
              {t('projects.semanticAssistBeta')}
            </Button>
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
          onChange={(val) => {
            if (val === value) return
            setComposeSelection(null)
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
          }}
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
  }, [viewMode, activeTabId, activeScriptCtx?.source, applyPendingLineJump])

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

  const composePanel = composeDraft && composeAnalysis ? (
    <ComposePanel
      key={composeTargetKey}
      analysis={composeAnalysis}
      contacts={composeDraft.form.canContact}
      persistent={composeDraft.form.persistent}
      entry={composeEntry}
      activeFile={activeTab?.kind === 'agent-loop' ? activeTab.file : undefined}
      targetId={composeCallId}
      onSelectTarget={(id) => setComposeSelection({ agent: composeTargetKey, id })}
      onOpenEntry={() =>
        void handleSelectTab({ kind: 'agent-loop', name: composeDraft.name, spawn: composeDraft.spawn, file: composeEntry })
      }
      onAddTools={(id) => {
        setToolTarget({ agent: composeTargetKey, id })
        setStandardOpen(true)
      }}
      onPlanIntent={handlePlanCompose}
      testing={workspace.testingAgent === composeDraft.name}
      onTestCommand={composeDraft.form.spawn ? undefined : command => {
        const id = commandScenarioId(command)
        workspace.selectScenario(composeDraft.name, id)
        void handleTestDraft(composeDraft.name, id)
      }}
      onJumpToSource={(file, line) => {
        pendingJumpLineRef.current = line
        if (width < 960) setDock('')
        if (activeTab?.kind === 'agent-loop' && activeTab.file === file) applyPendingLineJump(editorViewRef.current)
        else void handleSelectTab({ kind: 'agent-loop', name: composeDraft.name, spawn: composeDraft.spawn, file })
      }}
      onJumpToConfig={() =>
        void handleSelectTab({ kind: composeDraft.rawDirty ? 'agent-yaml' : 'agent-config', name: composeDraft.name, spawn: composeDraft.spawn })
      }
    />
  ) : null

  const lastFile = useRef(new Map<string, string>())
  useEffect(() => {
    if (activeTab?.kind === 'agent-loop') lastFile.current.set(composeTargetKey, activeTab.file)
  }, [activeTab, composeTargetKey])
  const recent = lastFile.current.get(composeTargetKey)
  const file = recent && Object.hasOwn(composeFiles, recent) ? recent : composeEntry
  const openAgent = async (name: string, spawn: boolean) => {
    await handleSelectTab(spawn ? { kind: 'agent-config', name, spawn } : { kind: 'agent-loop', name, spawn, file: 'loop.ts' }, { openEntry: true })
  }
  const undo = composeUndo?.akey === composeTargetKey && composeSnapshot &&
    composeUndo.snapshot === computeCompositionSnapshotDigest(composeSnapshot) && composeDraft?.yaml === composeUndo.nextYaml
    ? <Button size="sm" onClick={handleUndoCompose}>{t('projects.compose.undo')}</Button> : null
  const missingModel = useMemo(() => {
    const snapshot = composeDraft && tryDraftSnapshot(composeDraft)
    if (!snapshot || !catalog.models || catalog.models.includes(snapshot.model || 'default')) return false
    const { loop, loop_files } = snapshot.request
    return Object.values(loop_files ?? { loop }).some(source =>
      analyze(source, { capabilities: [], requireLoop: false, preludeVersion: catalog.prelude_version || 2 })
        .some(issue => issue.code === 'capability.missing' && issue.capability === 'llm.chat'))
  }, [composeDraft, catalog.models, catalog.prelude_version])
  const compose = activeStaticAgent && activeTab?.kind === 'agent-loop' && composeDraft ? {
    id: composeId,
    open: composeOpen,
    panel: composePanel,
    onCollapse: () => {
      composeToggle.current?.focus()
      setComposeOpen(false)
    },
  } : null
  const agentBody = composeDraft && activeTab && activeTab.kind !== 'package-file' ? (
    <AgentEditor canEditRawConfig={canEditRawConfig} key={composeTargetKey} draft={composeDraft} tab={activeTab} workspace={workspace}
      compose={compose} lastFile={file}
      onSelect={tab => void handleSelectTab(tab)}>
      {editorBody}
    </AgentEditor>
  ) : null

  const center = viewMode === 'agents' ? (
    <AgentsListView
      rows={allAgents ?? null}
      loading={agentsLoad}
      error={agentsErr}
      projects={projects ?? []}
      selectedProject={selectedProject}
      onSelectProject={selectProject}
      onRetry={refreshAll}
      onEditLoop={(row, isSpawn) => void handleSelectTab({ kind: 'agent-loop', name: row.name, spawn: isSpawn, file: 'loop.ts' }, { openEntry: true })}
      onChat={(name) => navigate('/playground?agent=' + encodeURIComponent(name))}
      onOpenAgent={openAgent}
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
      {(tabs.length > 1 || !composeDraft) && <TabBar
        tabs={tabs}
        activeId={activeTabId}
        drafts={drafts}
        pkgDrafts={pkgDrafts}
        onSelect={setActiveTabId}
        onClose={handleCloseTab}
      />}
      {missingModel && composeDraft && <Banner tone="warning">
        {t('projects.needsModel')}{' '}
        {catalog.models?.length
          ? <Button size="sm" onClick={() => void handleSelectTab({ kind: composeDraft.rawDirty ? 'agent-yaml' : 'agent-config', name: composeDraft.name, spawn: composeDraft.spawn })}>{t('projects.chooseModel')}</Button>
          : <Button size="sm" onClick={() => navigate('/configuration/models')}>{t('projects.addModel')}</Button>}
      </Banner>}
      {agentBody ?? editorBody}
      <ResultsDrawer
        open={issuesOpen}
        onToggleOpen={() => setIssuesOpen((o) => !o)}
        tab={drawerTab}
        onTab={setDrawerTab}
        diagnostics={activeIssues}
        activeIsLoop={activeTab?.kind === 'agent-loop'}
        hasDirectiveDiag={activeIssues.some((d) => d.code === 'prelude.missing-directive')}
        missingCaps={Array.from(new Set(activeIssues.filter((d) => d.code === 'capability.missing' && d.capability).map((d) => d.capability!)))}
        onJumpDiagnostic={jumpToDiagnostic}
        onFixDirective={insertDirectiveInActive}
        onEnableCapability={enableCapabilityInActive}
        activeAgent={activeStaticAgent}
        runs={activeAgentRuns}
        selectedRunId={activeSelectedRunId}
        onSelectRun={(id) => activeStaticAgent && workspace.setSelectedRunIdByAgent((prev) => ({ ...prev, [activeStaticAgent]: id }))}
        currentDigest={activeStaticAgent ? workspace.digestForAgent(activeStaticAgent, activeTab?.kind === 'agent-scenario' ? activeTab.scenarioId : undefined) : ''}
        loopFiles={activeAgentLoopFiles}
        testing={workspace.testingAgent === activeStaticAgent && !!activeStaticAgent}
        onRerunDraft={() => {
          if (!activeStaticAgent || !activeSelectedRun) return
          workspace.selectScenario(activeStaticAgent, activeSelectedRun.scenarioId)
          void handleTestDraft(activeStaticAgent, activeSelectedRun.scenarioId)
        }}
        onEditMock={(scenarioId) => {
          if (!activeStaticAgent) return
          void handleSelectTab({ kind: 'agent-scenario', name: activeStaticAgent, scenarioId })
        }}
        onJumpCallSite={(site) => {
          if (!activeStaticAgent) return
          pendingJumpLineRef.current = site.line
          void handleSelectTab({ kind: 'agent-loop', name: activeStaticAgent, spawn: false, file: site.file })
        }}
        onCreateRegressionScenario={(yaml) => {
          if (!activeStaticAgent) return
          const sc = workspace.addScenario(activeStaticAgent, `regression-${Date.now()}`, yaml)
          void handleSelectTab({ kind: 'agent-scenario', name: activeStaticAgent, scenarioId: sc.id })
        }}
        onOpenPlayground={isNew ? undefined : () => activeStaticAgent && navigate('/playground?agent=' + encodeURIComponent(activeStaticAgent))}
        onReturnFocus={() => editorViewRef.current?.focus()}
      />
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
      canEditRawConfig={canEditRawConfig}
      getScenarios={workspace.getScenarios}
      onNewScenario={(name) => {
        const sc = workspace.addScenario(name, `scenario-${workspace.getScenarios(name).length + 1}`)
        void handleSelectTab({ kind: 'agent-scenario', name, scenarioId: sc.id })
      }}
      onSelectTab={(tab) => void handleSelectTab(tab)}
      onNewAgent={openNewAgentDialog}
      onNewSpawn={openNewSpawn}
      onNewLoopFile={(name, spawn) => setNewRes({ open: true, kind: 'loop-file', target: name, spawn })}
      onSetLoopEntry={handleSetLoopEntry}
      onDeleteLoopFile={handleDeleteLoopFile}
      onNewPackage={() => setNewRes({ open: true, kind: 'package' })}
      onNewPackageFile={(pkg) => setNewRes({ open: true, kind: 'package-file', target: pkg })}
      onChatAgent={(name) => navigate('/playground?agent=' + encodeURIComponent(name))}
      onOpenAgent={openAgent}
      onDeleteAgent={(name, spawn) => void handleDeleteAgent(name, spawn)}
    />
  )

  function backToAgents() {
    setDock('')
    setViewMode('agents')
    if (routeAgent || creating) navigate(activeProjectName ? '/projects/' + encodeURIComponent(activeProjectName) : '/projects', { replace: true, state: SKIP_GUARD })
  }
  const draftStatus = composeDraft && (
    composeDraft.dirty ? t('builder.statusUnsaved') : isNew ? t('builder.statusNotApplied') :
    composeDraft.liveOnly || !composeDraft.detail?.persisted ? t('builder.statusLive') :
    composeDraft.revision ? t('projects.statusRevision', { rev: composeDraft.revision.slice(0, 7) }) : t('builder.statusSaved')
  )
  const activeDirty = composeDraft?.dirty || composeDraft?.liveOnly
  const hasOtherEdits = dirtyCount > (activeDirty ? 1 : 0)
  const saveAllButton = (
    <Button size="sm" variant="primary" icon={Save} onClick={() => void saveAll()} disabled={busy || dirtyCount === 0}>
      {dirtyCount > 0 ? t('projects.saveAllCount', { n: dirtyCount }) : t('projects.saveAll')}
    </Button>
  )

  const workspaceHeader = (
    <header className="@container shrink-0 border-b border-line">
      <div className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-1.5">
        <Button size="sm" icon={PanelLeft} aria-pressed={filesOpen} onClick={() => setFilesPreference(!filesOpen)}>
          {t('projects.files')}
        </Button>
        {compose && (
          <Button
            ref={composeToggle} size="sm" icon={SlidersHorizontal}
            aria-expanded={compose.open} aria-controls={compose.id}
            title={t(compose.open ? 'projects.compose.collapse' : 'projects.compose.expand')}
            className="aria-expanded:border-accent/60 aria-expanded:bg-accent-dim/40"
            onClick={() => setComposeOpen(!compose.open)}
          >
            {t('projects.compose.button')}
          </Button>
        )}
        <FolderKanban className="size-4 shrink-0 text-accent @max-[30rem]:hidden" />
        <Select
          value={selectedProject}
          onChange={selectProject}
          options={projectOptions}
          className="min-w-0 max-w-56"
        />
        <Button size="sm" icon={Plus} title={t('projects.newProject')} className="@max-[30rem]:size-7 @max-[30rem]:p-0" onClick={() => setNewProjOpen(true)}>
          <span className="@max-[30rem]:sr-only">{t('projects.newProject')}</span>
        </Button>
        {activeProjectObj && (
          <IconButton icon={Settings} label={t('projects.settings')} onClick={() => setSettingsOpen(true)} />
        )}
        <Segmented
          value={viewMode}
          onChange={mode => {
            if (mode === 'agents') backToAgents()
            else setViewMode(mode)
          }}
          options={[
            { value: 'agents', label: t('projects.viewAgents') },
            { value: 'editor', label: t('projects.viewEditor') },
            { value: 'topology', label: t('projects.viewTopology') },
          ]}
        />
        <div className="flex-1" />
        {busy && <Spinner />}
        <IconButton icon={Search} label={t('projects.quickOpen.button')} onClick={() => setQuickOpen(true)} />
        <IconButton
          icon={RotateCcw}
          label={t('projects.resetLayout')}
          onClick={() => {
            resetProjectsLayout()
            setFilesPreference(undefined)
            setComposeOpen(true)
            setLayoutTick((n) => n + 1)
          }}
        />
        <IconButton icon={RefreshCw} label={t('projects.refreshLists')} onClick={refreshAll} disabled={busy} />
        <IconButton
          icon={BookOpen}
          label={t('builder.docsButton')}
          aria-pressed={dock === 'docs'}
          onClick={() => setDock((d) => (d === 'docs' ? '' : 'docs'))}
        />
        {(viewMode !== 'editor' || !activeTab ? dirtyCount > 0 : composeDraft && hasOtherEdits) && saveAllButton}
      </div>
      {viewMode === 'editor' && activeTab && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface/40 px-4 py-1.5">
          {composeDraft && (
            <h1 className="max-w-48 truncate font-semibold">{composeDraft.form.name || t('builder.newAgent')}</h1>
          )}
          {composeDraft && <Chip tone={composeDraft.dirty ? 'warning' : 'neutral'}>{draftStatus}</Chip>}
          {composeDraft && tabs.length === 1 && <IconButton icon={X} label={t('common.close')} onClick={() => void handleCloseTab(activeTab.id)} />}
          {undo}
          <div className="flex-1" />
          {!isNew && <IconButton icon={RefreshCw} label={t('projects.reload')} disabled={busy} onClick={() => void reloadActive()} />}
          <Button size="sm" icon={Check} onClick={() => void validateActive()} disabled={busy}>{t('builder.validate')}</Button>
          {activeStaticAgent && <>
            <Button size="sm" icon={FlaskConical} loading={workspace.testingAgent === activeStaticAgent}
              onClick={() => void handleTestDraft(activeStaticAgent, activeTab.kind === 'agent-scenario' ? activeTab.scenarioId : undefined)}>{t('projects.testDraft')}</Button>
            <Button
              size="sm"
              icon={Play}
              aria-pressed={dock === 'run'}
              onClick={() => setDock((d) => (d === 'run' ? '' : 'run'))}
            >
              {t('builder.run')}
            </Button>
            <IconButton
              icon={Info}
              label={t('projects.inspectorButton')}
              aria-pressed={dock === 'inspector'}
              onClick={() => setDock((d) => (d === 'inspector' ? '' : 'inspector'))}
            />
          </>}
          {composeDraft && !isNew && <>
            {!composeDraft.form.spawn && <IconButton icon={Cable} label={t('builder.connectChannel')} onClick={() => navigate('/channels')} />}
            <IconButton icon={Trash2} label={t('common.delete')} disabled={busy} onClick={() => void handleDeleteAgent(composeDraft.name, composeDraft.spawn)} />
          </>}
          {!composeDraft ? saveAllButton : isVirtualCell ?
          <Button variant="primary" icon={Save} disabled={busy} onClick={() => void saveAll(composeDraft)}>{t('common.save')}</Button> :
          <SplitButton label={t(persist ? 'builder.applySave' : 'common.apply')} icon={Save} onClick={() => void saveAll(composeDraft, persist ? 'save' : 'live')} disabled={busy}
            menuLabel={t('builder.applyOptions')} options={[
              { label: t('builder.applySave'), hint: t('builder.applySaveHint'), checked: persist, onSelect: () => { setPersist(true); void saveAll(composeDraft) } },
              { label: t('common.apply'), hint: t('builder.applyHint'), checked: !persist, onSelect: () => { setPersist(false); void saveAll(composeDraft, 'live') } },
            ]} />}
        </div>
      )}
    </header>
  )

  const rightDock = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-l border-line bg-bg">
      <div className={dock === 'run' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {activeRunAgent ? (
          <RunPanel
            key={runDraft?.runKey ?? activeRunAgent}
            ref={runPanel}
            client={client}
            agent={activeRunAgent === NEW_DRAFT ? '' : activeRunAgent}
            onRun={() => void run()}
            onApplyRun={activeRunAgent !== NEW_DRAFT && runDraft?.dirty ? () => void run(true) : undefined}
            hint={activeRunAgent === NEW_DRAFT ? t('projects.saveRun') :
              t(runDraft?.dirty ? 'projects.runApplied' : 'projects.runLive', { name: activeRunAgent })}
            onOpenPlayground={() => navigate('/playground?' + new URLSearchParams({
              agent: activeRunAgent, thread: runPanel.current?.thread ?? '',
            }))}
          />
        ) : <p className="p-3 text-muted">{t('projects.pickRun')}</p>}
      </div>
      <div className={dock === 'docs' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {dock === "docs" && <DocsPane onOpenDocs={(path) => navigate(path)} />}
      </div>
      <div className={dock === 'inspector' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {dock === 'inspector' && <InspectorPane
          selectedRun={activeSelectedRun}
          selectedEvent={activeSelectedRun?.result?.events.find((e) => !e.ok) ?? activeSelectedRun?.result?.events[0] ?? null}
          loopFiles={activeAgentLoopFiles}
          onEditMock={(scenarioId) => {
            if (!activeStaticAgent) return
            void handleSelectTab({ kind: 'agent-scenario', name: activeStaticAgent, scenarioId })
          }}
          onJumpCallSite={(site) => {
            if (!activeStaticAgent) return
            pendingJumpLineRef.current = site.line
            void handleSelectTab({ kind: 'agent-loop', name: activeStaticAgent, spawn: false, file: site.file })
          }}
        />}
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {workspaceHeader}
      {notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)} className="mx-3 mt-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{notice.text}</span>
            {conflictKey && conflictKey === composeTargetKey && composeDraft && (
              <>
                {composeDraft.name !== NEW_DRAFT && <Button size="sm" disabled={busy} onClick={() => void reloadActive()}>{t('plugins.reloadNow')}</Button>}
                {!composeDraft.detail?.files?.managed && <Button size="sm" disabled={busy} onClick={() => void saveAll(composeDraft, 'force')}>{t('builder.forceSave')}</Button>}
              </>
            )}
          </div>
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
        <AsyncView loading={projLoad} error={projErr} hasData={!!routeAgent || creating || !!projects} retry={refreshAll} loadingText={t('projects.loading')}>
          {viewMode === 'editor' && (routeAgent || creating) && (loadFailure || (!routeOpened && !adopted.current)) ? (
            loadFailure ? <Banner tone="danger">{loadFailure} <Button onClick={() => setRetry(n => n + 1)}>{t('common.retry')}</Button></Banner> : <Spinner />
          ) : <Split
            key={`split-${layoutTick}`}
            storageKey="projects:explorer"
            fixed="left"
            initial={240}
            min={180}
            max={380}
            minOther={400}
            collapsed={!filesOpen}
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
          />}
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
      {standardOpen && toolTarget?.agent === composeTargetKey && composeDraft && (
        <StandardToolsDialog
          key={composeTargetKey}
          digest={catalog.standard_tools_digest}
          capabilities={effectiveCapabilities(tryDraftSnapshot(composeDraft)?.capabilities ?? [], catalog)}
          source={composeFiles[composeEntry] ?? ''}
          files={composeFiles}
          onClose={() => { setToolTarget(null); setStandardOpen(false) }}
          onSelectForCompose={(sel) => {
            setStandardOpen(false)
            setToolTarget(null)
            handlePlanCompose({ ...sel, targetId: toolTarget.id })
          }}
        />
      )}
      {standardOpen && !toolTarget && activeTab?.kind === 'agent-loop' && activeScriptCtx && (
        <StandardToolsDialog
          key={activeTab.id}
          digest={catalog.standard_tools_digest}
          capabilities={activeScriptCtx.options.capabilities ?? null}
          source={activeScriptCtx.source}
          files={activeScriptCtx.options.bundleFiles ?? {}}
          onClose={() => setStandardOpen(false)}
          onEdit={(source, file) => {
            if (!file && editorViewRef.current) {
              const curText = editorViewRef.current.state.doc.toString()
              if (source !== curText) {
                applyEditorEdits(editorViewRef.current, { from: 0, to: curText.length, insert: source })
              }
            }
            const key = agentDraftKey(activeTab.name, activeTab.spawn)
            patchAgentDraft(key, cur => {
              if (!cur.loopFiles && !file) return { ...cur, loop: source }
              const entry = cur.loopEntry || activeTab.file
              const files = { ...cur.loopFiles, [activeTab.file]: source }
              if (file) files[file.path] = file.code
              return { ...cur, loopEntry: entry, loopFiles: files, loop: files[entry] ?? cur.loop }
            })
            setStandardOpen(false)
            if (file) void handleSelectTab({ kind: 'agent-loop', name: activeTab.name, spawn: activeTab.spawn, file: file.path }, { createdFile: true })
          }}
        />
      )}
      <RecipesDialog
        compatibleLoops={!!composeAnalysis?.compatibleLoops}
        available={catalog.capabilities ?? []}
        granted={effectiveCapabilities(composeSnapshot?.capabilities ?? [], catalog)}
        open={recipesOpen}
        preludeVersion={catalog.prelude_version > 0 ? catalog.prelude_version : 2}
        currentCode={composeDraft ? (composeFiles[composeEntry] ?? composeDraft.loop) : undefined}
        targetLabel={composeDraft ? composeEntry : undefined}
        onClose={() => setRecipesOpen(false)}
        onInsert={(recipe, code) => {
          if (!activeTab || activeTab.kind !== 'agent-loop') return
          const akey = agentDraftKey(activeTab.name, !!activeTab.spawn)
          patchAgentDraft(akey, (cur) => {
            const targetFile = cur.loopEntry || activeTab.file
            if (cur.loopFiles && Object.keys(cur.loopFiles).length > 0) {
              return {
                ...cur,
                loopFiles: { ...cur.loopFiles, [targetFile]: code },
                loop: code,
              }
            }
            return { ...cur, loop: code }
          })
          if (!activeTab.spawn) {
            workspace.addScenario(activeTab.name, recipe.id, recipe.scenarioYaml)
          }
        }}
      />
      <ComposeDiffDialog
        open={Boolean(composePlan)}
        files={composeFiles}
        plan={composePlan}
        intent={lastComposeIntent?.kind}
        stale={Boolean(composePlan && composeSnapshot && computeCompositionSnapshotDigest(composeSnapshot) !== composePlan.snapshotDigest)}
        onRecompute={() => {
          if (lastComposeIntent && !lastComposeIntent.targetId) handlePlanCompose(lastComposeIntent)
          else if (lastComposeIntent?.targetId) {
            setComposeSelection(null)
            setComposePlan(null)
          }
          else setComposePlan(null)
        }}
        onCancel={() => setComposePlan(null)}
        onAccept={handleAcceptCompose}
      />
      <ExtractHelperDialog
        open={extractOpen}
        selectedCode={
          editorViewRef.current
            ? editorViewRef.current.state.sliceDoc(
                editorViewRef.current.state.selection.main.from,
                editorViewRef.current.state.selection.main.to,
              )
            : ''
        }
        onClose={() => setExtractOpen(false)}
        onExtract={handleExtractHelper}
      />
      <QuickOpenDialog open={quickOpen} items={quickOpenItems} onClose={() => setQuickOpen(false)} />
    </div>
  )
}
