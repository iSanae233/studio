// The agent builder, a workbench: one toolbar (the agent, its state, the
// actions), the definition on four tabs at full width, and a dock that holds
// either a run panel (chat and trace with this agent) or the script reference.
// A port of the desktop Studio's builder.go: the form renders the agent
// document, the loop and instructions travel as sources, and Apply swaps the
// live definition. Ctrl+Enter applies pending edits and runs a turn.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BookOpen, Braces, Check, FileCode2, FileText, FlaskConical, Play, RefreshCw, Settings, Trash2, Upload } from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { errorMessage, ApiError } from '@/api/client'
import type { AgentDetail, ApplyResult, LoopTestResult, PluginsList, StudioProject, Template } from '@/api/types'
import { AsyncView, Banner, Button, Chip, CopyButton, Dot, IconButton, Spinner, SplitButton, Tabs, cx, toneText, type TabDef } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { Split } from '@/components/ui/Split'
import { t, useLang } from '@/i18n'
import { SKIP_GUARD, useAlive, useAsync, useDebounced, useScreenActions, useStored, useUnsavedGuard } from '@/lib/hooks'
import { analyze, type ScriptDiagnostic, type ScriptOptions } from '@/script'
import { scriptSupport } from '@/script/codemirror'
import { MOD, isPathVisible, projectLoopPath } from '@/nav'
import {
  analyzeComposition,
  applyCompositionEdit,
  computeCompositionSnapshotDigest,
  planCompositionEdit,
  type CompositionIntent,
  type CompositionPlan,
  type CompositionSnapshot,
} from '@/script/composition'
import { declaredStandardNames } from '@/script/standardTools'
import { defaultScenarioForSource } from '@/script/starters'
import { useCatalog, useClient, useSession } from '@/state/session'
import { confirm, toast } from '@/state/ui'
import { deleteSandclave } from './agentActions'
import { visibleTemplates } from './NewAgentDialog'
import { ComposeDiffDialog } from './projects/ComposeDiffDialog'
import { ComposePanel } from './projects/ComposePanel'
import { StandardToolsDialog } from './projects/StandardToolsDialog'
import { buildDraftLoopTestRequest, commandScenarioYaml, computeDraftDigest, supportsDraftLoopTest } from './playground/draftTest'
import { ConfigTab } from './builder/ConfigTab'
import { DocsPane } from './builder/DocsPane'
import { EditorFrame } from './builder/EditorFrame'
import { inferLoopEntry } from './builder/loopFiles'
import { RunPanel, type RunPanelHandle } from './builder/RunPanel'
import {
  buildYAML,
  checkLabels,
  displayName,
  effectiveCapabilities,
  headerStatus,
  initialForm,
  lf,
  loopHasToolDefs,
  nameError,
  type BuilderForm,
  type Notice,
} from './builder/model'

type TabID = 'compose' | 'config' | 'instructions' | 'yaml'
/** What the dock beside the editor shows; '' is closed. */
type Dock = '' | 'run' | 'docs'

/** One open builder. `name` is '' for an agent that does not exist yet. */
interface Instance {
  id: number
  route: string
  name: string
  template: string
}

export default function Builder() {
  const { name: param = '' } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const creating = useLocation().pathname === '/new-agent'
  const template = creating ? (search.get('template') ?? '') : ''
  const initialSpawn = search.get('spawn') === 'true'
  const initialProject = search.get('project') ?? ''
  const route = creating ? `new?t=${template}&s=${initialSpawn ? 1 : 0}&p=${initialProject}` : `edit:${param}?s=${initialSpawn ? 1 : 0}`

  // The first apply of a new agent moves the URL to /agents/<name>. That is
  // this builder's own navigation, so it must not reopen (and reload) the view.
  const adopted = useRef<string | null>(null)
  const [inst, setInst] = useState<Instance>({ id: 0, route, name: creating ? '' : param, template })
  if (inst.route !== route) {
    if (adopted.current === route) setInst({ ...inst, route })
    else setInst({ id: inst.id + 1, route, name: creating ? '' : param, template })
  }
  useEffect(() => {
    if (adopted.current === route) adopted.current = null
  }, [route])

  const adopt = useCallback(
    (name: string, isSpawn?: boolean) => {
      adopted.current = `edit:${name}?s=${isSpawn ? 1 : 0}`
      // The builder's own move after a first apply: not a navigation to guard.
      const qs = isSpawn ? '?spawn=true' : ''
      navigate('/agents/' + encodeURIComponent(name) + qs, { replace: true, state: SKIP_GUARD })
    },
    [navigate],
  )
  // Reopens the view from the runtime's copy (refresh), discarding local state.
  const reopen = useCallback((name: string) => setInst((prev) => ({ ...prev, id: prev.id + 1, name, template: '' })), [])

  if (inst.name === '') {
    return (
      <NewAgent
        key={inst.id}
        template={inst.template}
        initialSpawn={initialSpawn}
        initialProject={initialProject}
        onAdopt={adopt}
        onReopen={reopen}
      />
    )
  }
  return <LoadedAgent key={inst.id} name={inst.name} spawn={initialSpawn} onAdopt={adopt} onReopen={reopen} />
}

interface Handoff {
  onAdopt: (name: string, isSpawn?: boolean) => void
  onReopen: (name: string) => void
}

function NewAgent({
  template,
  initialSpawn,
  initialProject,
  onAdopt,
  onReopen,
}: Handoff & { template: string; initialSpawn: boolean; initialProject: string }) {
  const catalog = useCatalog()
  // Resolved once: a later catalog reload must not reseed a form in progress.
  const [seed] = useState<Template | null>(() => visibleTemplates(catalog.templates).find((tpl) => tpl.name === template) ?? null)
  const missing = template !== '' && !seed ? template : ''
  return (
    <BuilderView
      initialName=""
      initialDetail={null}
      initialSpawn={initialSpawn}
      initialProject={initialProject}
      template={seed}
      missingTemplate={missing}
      onAdopt={onAdopt}
      onReopen={onReopen}
    />
  )
}

function LoadedAgent({ name, spawn, onAdopt, onReopen }: Handoff & { name: string; spawn: boolean }) {
  const client = useClient()
  const { data, error, loading, reload } = useAsync((signal) => client.agent(name, signal, { spawn }), [client, name, spawn])
  if (!data) return <LoadState name={name} loading={loading} error={error} retry={() => reload()} />
  return <BuilderView initialName={name} initialDetail={data} template={null} missingTemplate="" onAdopt={onAdopt} onReopen={onReopen} />
}

/** Loading, failed, or the studio API switched off: the builder before it has a definition. */
function LoadState({ name, loading, error, retry }: { name: string; loading: boolean; error: unknown; retry: () => void }) {
  const navigate = useNavigate()
  const back = () => navigate('/projects')
  useScreenActions({ back, refresh: retry })
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <IconButton icon={ArrowLeft} label={t('common.back')} onClick={back} />
        <h1 className="min-w-0 truncate text-xl font-semibold leading-tight tracking-[-0.01em]">{name}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        <AsyncView loading={loading} error={error} hasData={false} retry={retry} loadingText={t('builder.loadingAgent')}>
          {null}
        </AsyncView>
      </div>
    </div>
  )
}

// A visible source tab; the hidden ones stay mounted with `hidden` alone so
// two display utilities never compete.
const PANEL = 'flex min-h-0 flex-1 flex-col py-3'

/** The discard question, built when asked so it reads the current language. */
function discardPrompt() {
  return {
    title: t('common.discardTitle'),
    message: t('builder.discardMessage'),
    confirmLabel: t('common.discard'),
    danger: true,
  }
}

function BuilderView({
  initialName,
  initialDetail,
  initialSpawn = false,
  initialProject = '',
  template,
  missingTemplate,
  onAdopt,
  onReopen,
}: Handoff & {
  initialName: string
  initialDetail: AgentDetail | null
  initialSpawn?: boolean
  initialProject?: string
  template: Template | null
  missingTemplate: string
}) {
  const client = useClient()
  const catalog = useCatalog()
  const { data: projects } = useAsync((signal) => client.projects(signal).catch(() => [] as StudioProject[]), [client])
  const { data: pluginsData } = useAsync((signal) => client.plugins(signal).catch(() => null as PluginsList | null), [client])
  const runtime = useSession((s) => s.runtime)
  const isVirtualCell = runtime?.cell?.mode === 'virtual'
  const navigate = useNavigate()

  // The applied name: '' until a new agent is first applied.
  const [name, setName] = useState(initialName)
  const isNew = name === ''
  const [detail, setDetail] = useState(initialDetail)
  const [revision, setRevision] = useState(initialDetail?.files?.revision)
  const [mtime, setMtime] = useState(initialDetail?.files?.mtime ?? 0)

  const [form, setForm] = useState<BuilderForm>(() => {
    const f = initialForm(initialName, initialDetail, template, catalog)
    if (f.name === '' && template?.name) f.name = template.name
    if (!initialDetail) {
      if (initialSpawn) f.spawn = true
      if (initialProject) f.project = initialProject
    }
    return f
  })
  const [loop, setLoop] = useState(() => lf(initialDetail ? initialDetail.loop : template?.loop))
  const [loopFiles, setLoopFiles] = useState<Record<string, string> | null>(() =>
    initialDetail?.loop_files && Object.keys(initialDetail.loop_files).length > 0 ? initialDetail.loop_files : null,
  )
  const [loopEntry, setLoopEntry] = useState<string>(() =>
    initialDetail?.loop_files && Object.keys(initialDetail.loop_files).length > 0
      ? inferLoopEntry(initialDetail.loop_files, initialDetail.loop_entry)
      : (initialDetail?.loop_entry || 'loop.ts'),
  )
  const [instructions, setInstructions] = useState(() => lf(initialDetail ? initialDetail.instructions : template?.instructions))
  // The YAML pane starts from the runtime's own rendering of the definition
  // and is only replaced by "Rebuild from form" or by typing in it.
  const [yaml, setYaml] = useState(() => {
    if (initialDetail?.agent_yaml) return lf(initialDetail.agent_yaml)
    try {
      return buildYAML(form, initialDetail)
    } catch {
      return ''
    }
  })
  // True once the raw YAML was edited by hand: it is then sent verbatim and
  // the form is ignored until the YAML is rebuilt from it.
  const [rawDirty, setRawDirty] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [unpersisted, setUnpersisted] = useState(() => Boolean(initialDetail && !initialDetail.persisted))
  const [conflict, setConflict] = useState(false)
  // The Apply button's choice, remembered across agents like a merge button's.
  const [persistChoice, setPersist] = useStored<boolean>('sandclave-studio:builder.persist', true)
  const persist = persistChoice === true
  const [dockChoice, setDock] = useStored<Dock>('sandclave-studio:builder.dock', '')
  const dock: Dock = dockChoice === 'run' || dockChoice === 'docs' ? dockChoice : ''
  const [docsVisited, setDocsVisited] = useState(dock === 'docs')
  const runPanel = useRef<RunPanelHandle>(null)
  const [notice, setNotice] = useState<Notice | null>(() => {
    if (missingTemplate) return { text: t('builder.missingTemplate', { name: missingTemplate }), tone: 'warning' }
    return null
  })
  // The verb shown on the Apply button while a request is in flight.
  const [busy, setBusy] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [tab, setTab] = useState<TabID>(form.spawn ? 'config' : 'compose')
  const [visited, setVisited] = useState<Record<TabID, boolean>>(() => ({ compose: !form.spawn, config: true, instructions: false, yaml: false }))

  const alive = useAlive()
  const inFlight = useRef(false)
  const request = useRef<AbortController | null>(null)
  // Counts edits, so an apply that finishes after further typing does not
  // declare the newer text applied.
  const edits = useRef(0)
  useEffect(() => {
    return () => {
      request.current?.abort()
    }
  }, [])

  const markDirty = useCallback(() => {
    edits.current++
    setDirty(true)
  }, [])
  const patch = useCallback(
    (p: Partial<BuilderForm>) => {
      setForm((prev) => {
        const next = { ...prev, ...p }
        if (!rawDirty) {
          try {
            setYaml(buildYAML(next, detail))
          } catch {
            /* invalid extras keeps last valid yaml */
          }
        }
        return next
      })
      markDirty()
    },
    [markDirty, rawDirty, detail],
  )
  // The editors echo a programmatic replacement (load, rebuild) back through
  // onChange; only a text that differs from the state is an edit.
  const editInstructions = (text: string) => {
    if (text === instructions) return
    setInstructions(text)
    markDirty()
  }
  const editYAML = (text: string) => {
    if (text === yaml) return
    setYaml(text)
    setRawDirty(true)
    markDirty()
  }

  // Every way out of a dirty or live-only builder asks before losing unsaved work.
  useUnsavedGuard(dirty || unpersisted, discardPrompt())

  // Entries the loaded definition selects but the catalog does not list stay
  // in the grids for the life of this view, checked or not.
  const [unlisted] = useState(() => ({
    caps: form.capabilities.filter((c) => !(catalog.capabilities ?? []).includes(c)),
    skills: form.skills.filter((s) => !(catalog.tools ?? []).includes(s)),
  }))
  const { data: allAgents } = useAsync((s) => client.agents(s).catch(() => []), [client])
  const { data: credentialServices } = useAsync(
    async (s) => {
      try {
        const res = await client.credentials('', s)
        return (res.credentials ?? []).map((c) => c.service).sort()
      } catch {
        return [] as string[]
      }
    },
    [client],
  )

  const capLabels = useMemo(() => checkLabels(catalog.capabilities, [...unlisted.caps, ...form.capabilities]), [catalog.capabilities, unlisted, form.capabilities])
  const declaredSkills = useMemo(() => declaredStandardNames(loopFiles ? Object.values(loopFiles) : [loop]), [loop, loopFiles])
  const skillLabels = useMemo(() => checkLabels(catalog.tools, [...unlisted.skills, ...form.skills, ...declaredSkills]), [catalog.tools, unlisted, form.skills, declaredSkills])

  // ---- language intelligence --------------------------------------------------

  const preludeVersion = catalog.prelude_version > 0 ? catalog.prelude_version : 2
  // Keyed by content so the extension is rebuilt exactly when the effective
  // list changes: that is what re-lints the loop the moment a box is toggled.
  const packageFiles = useMemo(() => {
    const out: Record<string, Record<string, string>> = {}
    for (const p of pluginsData?.packages ?? []) {
      const files: Record<string, string> = {}
      for (const f of p.files ?? []) files[f.path] = f.source
      out[p.name] = files
    }
    return out
  }, [pluginsData])

  const capsKey = effectiveCapabilities(form.capabilities, catalog).join('\n')
  const entryLoopSrc = loopFiles ? (loopFiles[loopEntry] ?? loop) : loop
  const scriptOptions = useMemo<ScriptOptions>(
    // No selection and no deployment defaults: the effective list is unknown,
    // so capability checks are skipped rather than flagging every call.
    () => ({
      preludeVersion,
      capabilities: capsKey === '' ? null : capsKey.split('\n'),
      requireLoop: true,
      bundleFiles: loopFiles ?? undefined,
      activeFile: loopFiles ? loopEntry : undefined,
      packageFiles,
    }),
    [preludeVersion, capsKey, loopFiles, loopEntry, packageFiles],
  )
  const linted = useDebounced(entryLoopSrc, 220)
  // Diagnostics are written in the language current when they are computed.
  const lang = useLang()
  const analysis = useMemo<{ diagnostics: ScriptDiagnostic[]; failure: string }>(() => {
    try {
      return { diagnostics: analyze(linted, scriptOptions), failure: '' }
    } catch (err) {
      return { diagnostics: [], failure: errorMessage(err) }
    }
  }, [linted, scriptOptions, lang])
  const loopErrors = analysis.diagnostics.filter((d) => d.severity === 'error').length
  const loopWarnings = analysis.diagnostics.filter((d) => d.severity === 'warning').length

  // ---- actions ----------------------------------------------------------------

  const setError = (text: string) => setNotice({ text, tone: 'danger' })

  /** The name and the document to send, or null after reporting why not. */
  const prepare = (): { name: string; yaml: string } | null => {
    const bad = nameError(form.name)
    if (bad) {
      selectTab('config')
      setError(t(bad))
      return null
    }
    try {
      return { name: form.name.trim(), yaml: rawDirty ? yaml : buildYAML(form, detail) }
    } catch (err) {
      setError(errorMessage(err))
      return null
    }
  }

  const begin = (verb: string) => {
    inFlight.current = true
    setBusy(verb)
  }
  const end = () => {
    inFlight.current = false
    setBusy('')
  }

  const validate = async () => {
    if (inFlight.current) return
    const draft = prepare()
    if (!draft) return
    setNotice(null)
    begin(t('builder.checking'))
    const ctl = new AbortController()
    request.current = ctl
    const timer = setTimeout(() => ctl.abort(), 30_000)
    try {
      const res = await client.validateAgent(
        {
          name: draft.name,
          agent_yaml: draft.yaml,
          loop: loopFiles ? (loopFiles[loopEntry] ?? loop) : loop,
          loop_files: loopFiles ?? undefined,
          loop_entry: loopFiles ? loopEntry : undefined,
          instructions,
          spawn: form.spawn,
          project: form.project || undefined,
        },
        ctl.signal,
      )
      if (!alive.current) return
      end()
      if (!res.ok) {
        setError((res.errors ?? []).join('\n'))
        return
      }
      const warnings = res.warnings ?? []
      const text = warnings.length > 0 ? t('builder.validWithWarnings', { warnings: warnings.join('; ') }) : t('builder.valid')
      setNotice({ text, tone: warnings.length > 0 ? 'warning' : 'success' })
      toast(t('builder.validationPassed'), 'success')
    } catch (err) {
      if (!alive.current) return
      end()
      setError(ctl.signal.aborted ? t('builder.validateTimeout') : errorMessage(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /** Applies the definition (and saves it with `save`); true once it is live. */
  const apply = async (save = persist, force = false): Promise<boolean> => {
    if (inFlight.current) return false
    const draft = prepare()
    if (!draft) return false
    const first = isNew
    if (first && !force) {
      const existing = runtime?.agents?.some((a) => a.name === draft.name)
      if (existing) {
        const ok = await confirm({
          title: t('builder.overwriteTitle'),
          message: t('builder.overwriteMessage', { name: draft.name }),
          confirmLabel: t('builder.forceSave'),
          danger: true,
        })
        if (!ok || !alive.current) return false
      }
    }
    const editsAtSend = edits.current
    setNotice(null)
    setConflict(false)
    begin(t('builder.applying'))
    let res: ApplyResult
    try {
      res = await client.putAgent(draft.name, {
        agent_yaml: draft.yaml,
        loop: loopFiles ? (loopFiles[loopEntry] ?? loop) : loop,
        loop_files: loopFiles ?? undefined,
        loop_entry: loopFiles ? loopEntry : undefined,
        instructions,
        spawn: form.spawn,
        project: form.project || undefined,
        apply: true,
        persist: isVirtualCell ? true : save,
        force,
        expect_revision: revision,
        expect_mtime: mtime,
      })
    } catch (err) {
      if (!alive.current) return false
      end()
      if (err instanceof ApiError && err.status === 409) setConflict(true)
      setError(errorMessage(err))
      return false
    }
    // The models, tools and templates other screens offer may depend on it.
    void useSession.getState().reloadCatalog()
    let fresh: AgentDetail | null = null
    try {
      fresh = await client.agent(draft.name, undefined, { spawn: form.spawn })
    } catch {
      /* the header keeps the facts it had */
    }
    if (!alive.current) return false
    end()
    const persisted = Boolean(res.persisted && !res.persist_error)
    if (edits.current === editsAtSend) {
      setDirty(false)
      setUnpersisted(res.applied && !persisted && !isVirtualCell)
    } else if (res.applied && !persisted && !isVirtualCell) {
      setUnpersisted(true)
    }
    if (first) {
      setName(draft.name)
      setForm((f) => ({ ...f, name: draft.name }))
      onAdopt(draft.name, form.spawn)
    }
    if (fresh) setDetail(fresh)
    // Live-only apply must not adopt a disk change the editor never loaded.
    if (persisted) {
      setRevision(res.files?.revision)
      setMtime(res.files?.mtime ?? fresh?.files?.mtime ?? 0)
    }
    if (!res.applied) {
      // Not a path this screen asks for, but never claim a swap that did not happen.
      setNotice({ text: res.note || t('builder.notApplied'), tone: 'warning' })
    } else if (res.persist_error) {
      setNotice({ text: t('builder.persistFailed', { error: res.persist_error }), tone: 'warning' })
    } else if (res.persisted) {
      setNotice({ text: t('builder.appliedPersisted'), tone: 'success' })
    } else {
      setNotice({ text: t('builder.appliedLive'), tone: 'success' })
    }
    toast(t('builder.applied', { name: draft.name }), 'success')
    return res.applied
  }

  /**
   * Ctrl+Enter: applies pending edits (live only, whatever the Apply button's
   * choice), then sends the run panel's message so the turn runs what is on
   * screen.
   */
  const run = async () => {
    if (inFlight.current || deleting) return
    setDock('run')
    let target = name
    if (dirty || isNew) {
      if (!(await apply(false))) return
      target = form.name.trim()
    }
    if (!alive.current) return
    runPanel.current?.run(target)
  }

  const toggleDock = (next: Exclude<Dock, ''>) => {
    if (next === 'docs') setDocsVisited(true)
    setDock(dock === next ? '' : next)
    if (next === 'run' && dock !== 'run') setTimeout(() => runPanel.current?.focus(), 0)
  }

  /**
   * Runs `go` at once, or after the operator agrees to lose unapplied edits.
   * For actions that stay on this route; leaving it is the guard's job.
   */
  const leave = async (go: () => void, message = t('builder.discardMessage')) => {
    if (dirty && !(await confirm({ ...discardPrompt(), message }))) return
    if (alive.current) go()
  }

  const projectsPath = form.project ? '/projects/' + encodeURIComponent(form.project) : '/projects'

  const back = () => {
    if (inFlight.current || deleting) return
    navigate(projectsPath)
  }

  const openPlayground = () => {
    if (isNew || inFlight.current || deleting) return
    navigate('/playground?agent=' + encodeURIComponent(name))
  }

  const refresh = () => {
    if (inFlight.current || deleting) return
    if (isNew) {
      // Nothing on the runtime to reread yet; the pickers still can be.
      void useSession.getState().reloadCatalog()
      return
    }
    void leave(() => {
      void useSession.getState().reloadCatalog()
      onReopen(name)
    }, t('builder.reloadMessage'))
  }

  const remove = async () => {
    if (isNew || inFlight.current || deleting) return
    setDeleting(true)
    const gone = await deleteSandclave(client, name, form.spawn)
    if (!alive.current) return
    setDeleting(false)
    if (gone) navigate(projectsPath, { state: SKIP_GUARD })
  }

  const rebuild = () => {
    try {
      // Replacing the text is not an edit: the form is the source again.
      setYaml(buildYAML(form, detail))
      setRawDirty(false)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  useScreenActions({ save: () => void apply(), send: () => void run(), back, refresh, help: () => toggleDock('docs') })

  const selectTab = (next: TabID) => {
    if (next === 'yaml' && !rawDirty) {
      try {
        setYaml(buildYAML(form, detail))
      } catch {
        /* keep prior yaml when extras is invalid */
      }
    }
    setTab(next)
    setVisited((v) => (v[next] ? v : { ...v, [next]: true }))
  }

  const [toolsDialogOpen, setToolsDialogOpen] = useState(false)
  const [composeCallId, setComposeCallId] = useState<string>()
  const [toolTargetId, setToolTargetId] = useState<string>()
  const [sourceOpen, setSourceOpen] = useState(false)
  const [sourceFile, setSourceFile] = useState<string>()
  const sourceView = useRef<EditorView | null>(null)
  const pendingSourceLine = useRef<number | null>(null)
  const [testSourceOpen, setTestSourceOpen] = useState(false)
  const [scenarioDrafts, setScenarioDrafts] = useState<Record<string, string>>({})
  const [activeScenario, setActiveScenario] = useState('starter')
  const [composePlan, setComposePlan] = useState<Extract<CompositionPlan, { ok: true }> | null>(null)
  const [composeUndo, setComposeUndo] = useState<{
    digest: string
    files: Record<string, string>
    capabilities: string[]
    skills: string[]
  } | null>(null)
  const [lastComposeIntent, setLastComposeIntent] = useState<CompositionIntent | null>(null)
  const [draftTesting, setDraftTesting] = useState(false)
  const [draftTestResult, setDraftTestResult] = useState<{ digest: string; ok: boolean; error?: string; result?: LoopTestResult | null } | null>(null)

  const composeFiles = useMemo(() => loopFiles ?? { [loopEntry]: loop }, [loop, loopEntry, loopFiles])
  const composeSnapshot = useMemo<CompositionSnapshot>(
    () => ({
      endpoint: client.displayURL,
      cellId: runtime?.cell?.id ?? '',
      agent: form.name,
      spawn: form.spawn,
      entry: loopEntry,
      files: composeFiles,
      rawDirty,
      configSource: rawDirty ? yaml : undefined,
      capabilities: form.capabilities,
      skills: form.skills,
      defaultCapabilities: catalog.default_capabilities ?? [],
      catalogLoopsDigest: catalog.standard_loops_digest,
      catalogToolsDigest: catalog.standard_tools_digest,
      preludeVersion,
      configuredPackages: Object.keys(packageFiles),
      catalogTools: catalog.tools ?? [],
      catalogCapabilities: catalog.capabilities ?? [],
    }),
    [catalog, client.displayURL, composeFiles, form.capabilities, form.name, form.skills, form.spawn, loopEntry, packageFiles, preludeVersion, rawDirty, runtime?.cell?.id, yaml],
  )
  const composeAnalysis = useMemo(
    () =>
      analyzeComposition(
        composeFiles,
        loopEntry,
        { capabilities: form.capabilities, skills: form.skills, rawDirty },
        catalog,
        Object.keys(packageFiles),
        composeCallId,
      ),
    [catalog, composeFiles, form.capabilities, form.skills, loopEntry, packageFiles, rawDirty, composeCallId],
  )

  const scenarios = useMemo(() => {
    const defaults: Record<string, string> = { starter: defaultScenarioForSource(entryLoopSrc).yaml }
    for (const { commands } of composeAnalysis.targets) {
      for (const { command, reply } of commands ?? []) defaults[command] ??= commandScenarioYaml(command, reply)
    }
    return { ...defaults, ...scenarioDrafts }
  }, [composeAnalysis.targets, entryLoopSrc, scenarioDrafts])
  const selectedScenario = Object.hasOwn(scenarios, activeScenario) ? activeScenario : 'starter'
  const scenarioYaml = scenarios[selectedScenario]
  const draftTestSnapshot = { yaml: scenarioYaml, loop: entryLoopSrc, loopFiles: loopFiles ?? undefined, loopEntry, instructions, model: form.model }
  const testKey = `${name}:${computeDraftDigest(draftTestSnapshot)}`
  const staleTest = draftTestResult?.digest !== testKey
  const unasserted = draftTestResult?.ok && !draftTestResult.result?.assertions?.length
  const editingFile = sourceFile && Object.hasOwn(composeFiles, sourceFile) ? sourceFile : loopEntry
  const sourceExtensions = useMemo(() => [scriptSupport({
    ...scriptOptions,
    activeFile: editingFile,
    requireLoop: editingFile === loopEntry,
  })], [scriptOptions, editingFile, loopEntry])
  const jumpToSource = (view: EditorView | null) => {
    if (!view || pendingSourceLine.current === null) return
    const pos = view.state.doc.line(Math.min(view.state.doc.lines, pendingSourceLine.current)).from
    pendingSourceLine.current = null
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    view.focus()
  }
  const openSource = (file: string, line: number) => {
    pendingSourceLine.current = line
    if (sourceOpen && file === editingFile) jumpToSource(sourceView.current)
    setSourceFile(file)
    setSourceOpen(true)
  }
  const editDraftSource = (next: string) => {
    if (composeFiles[editingFile] === next) return
    if (loopFiles) setLoopFiles({ ...loopFiles, [editingFile]: next })
    if (editingFile === loopEntry) setLoop(next)
    setComposeCallId(undefined)
    markDirty()
  }

  const handlePlanCompose = (intent: CompositionIntent) => {
    const plan = planCompositionEdit(composeSnapshot, intent)
    if (!plan.ok) {
      setNotice({ tone: 'warning', text: plan.reason })
      return
    }
    setLastComposeIntent(intent)
    setComposePlan(plan)
  }

  const handleAcceptCompose = (applyConfig: boolean) => {
    if (!composePlan) return
    const applied = applyCompositionEdit(composeSnapshot, composePlan, applyConfig)
    if (!applied.ok) {
      setNotice({ tone: 'warning', text: t('projects.compose.stalePreview') })
      return
    }
    if (loopFiles) {
      setLoopFiles(applied.files)
      setLoop(applied.files[loopEntry] ?? loop)
    } else {
      setLoop(applied.files[loopEntry] ?? loop)
    }
    if (applied.capabilities || applied.skills) {
      patch({
        ...(applied.capabilities ? { capabilities: applied.capabilities } : {}),
        ...(applied.skills ? { skills: applied.skills } : {}),
      })
    } else {
      markDirty()
    }
    if (lastComposeIntent?.kind === 'add-command' || lastComposeIntent?.kind === 'edit-command') {
      setActiveScenario(lastComposeIntent.command)
    }
    setComposeUndo({
      digest: computeCompositionSnapshotDigest({
        ...composeSnapshot,
        files: applied.files,
        capabilities: applied.capabilities ?? form.capabilities,
        skills: applied.skills ?? form.skills,
      }),
      files: applied.inverseFiles,
      capabilities: form.capabilities,
      skills: form.skills,
    })
    setComposePlan(null)
  }

  const undoComposition = () => {
    if (!composeUndo || composeUndo.digest !== computeCompositionSnapshotDigest(composeSnapshot)) return
    const restored = { ...composeFiles, ...composeUndo.files }
    if (loopFiles) setLoopFiles(restored)
    setLoop(restored[loopEntry] ?? loop)
    patch({ capabilities: composeUndo.capabilities, skills: composeUndo.skills })
    setComposeCallId(undefined)
    setComposeUndo(null)
  }

  const runBuilderDraftTest = async () => {
    if (!supportsDraftLoopTest(runtime)) {
      setNotice({ tone: 'warning', text: t('projects.draftTest.unsupportedRuntime') })
      return
    }
    const built = buildDraftLoopTestRequest({
      ...draftTestSnapshot,
      agent: isNew ? form.name : name,
      isNew,
      savedModel: detail?.model ?? detail?.agent?.model,
      savedInstructions: detail ? lf(detail.instructions) : undefined,
      spawn: form.spawn,
    })
    if (!built.ok) {
      setNotice({ tone: 'warning', text: t(built.blockedReason) })
      return
    }
    setDraftTesting(true)
    try {
      const result = await client.runLoopTest(built.request)
      setDraftTestResult({ digest: testKey, ok: result.ok, error: result.error, result })
    } catch (err) {
      setDraftTestResult({ digest: testKey, ok: false, error: errorMessage(err), result: null })
    } finally {
      setDraftTesting(false)
    }
  }

  const openLoopInProjects = () => {
    if (isNew || inFlight.current || deleting) return
    navigate(projectLoopPath(form.project || detail?.project, name, form.spawn, 'loop'))
  }

  // ---- render -----------------------------------------------------------------

  const locked = busy !== '' || deleting
  const hasToolDefs = useMemo(() => Object.values(composeFiles).some((src) => loopHasToolDefs(src)), [composeFiles])
  const status = headerStatus(dirty, detail, unpersisted)
  const applyLabel = busy || (isVirtualCell ? t('common.save') : persist ? t('builder.applySave') : t('common.apply'))
  const dockToggle = (on: boolean) => cx(on && 'border-accent/50 bg-surface2 text-text')
  const canEditRawConfig = isPathVisible('/configuration/yaml', runtime)
  const loopPathLabel = detail?.files?.loop_path || detail?.agent?.loop || loopEntry || 'loop.ts'
  const loopFileCount = loopFiles ? Object.keys(loopFiles).length : 1

  const tabs: TabDef<TabID>[] = [
    { id: 'config', label: t('builder.tabConfig'), icon: Settings },
    { id: 'instructions', label: t('builder.tabInstructions'), icon: FileText },
    { id: 'yaml', label: 'YAML', icon: Braces },
  ]

  if (!form.spawn) tabs.unshift({ id: 'compose', label: t('projects.compose.button'), icon: FileCode2 })

  // The toolbar spans the editor and the dock, so its actions keep their room
  // however wide the dock is dragged.
  const toolbar = (
    <header className="shrink-0 border-b border-line pb-2.5 pl-3 pr-5 pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <IconButton icon={ArrowLeft} label={t('common.back')} onClick={back} disabled={locked} />
        <div className="min-w-0 flex-1 basis-36">
          <h1 className="truncate text-xl font-semibold leading-tight tracking-[-0.01em]">
            {displayName(name)}
            {dirty && (
              <span className="text-accent" title={t('builder.statusUnsaved')}>
                {' '}
                •
              </span>
            )}
          </h1>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <Dot tone={status.tone} />
            <span className={cx('truncate text-xs', toneText(status.tone))}>{status.text}</span>
          </div>
        </div>
        {busy !== '' && <Spinner />}
        <Button icon={Check} onClick={() => void validate()} disabled={locked}>
          {t('builder.validate')}
        </Button>
        {isVirtualCell ? (
          <Button variant="primary" icon={Upload} onClick={() => void apply(true)} disabled={locked}>
            {applyLabel}
          </Button>
        ) : (
          <SplitButton
            label={applyLabel}
            icon={Upload}
            onClick={() => void apply()}
            disabled={locked}
            className="min-w-[8.5rem]"
            menuLabel={t('builder.applyOptions')}
            options={[
              {
                label: t('common.apply'),
                hint: t('builder.applyHint'),
                checked: !persist,
                onSelect: () => {
                  setPersist(false)
                  void apply(false)
                },
              },
              {
                label: t('builder.applySave'),
                hint: t('builder.applySaveHint'),
                checked: persist,
                onSelect: () => {
                  setPersist(true)
                  void apply(true)
                },
              },
            ]}
          />
        )}
        {!form.spawn && tab !== 'compose' && (
          <Button size="sm" icon={FlaskConical} loading={draftTesting} onClick={() => { selectTab('compose'); void runBuilderDraftTest() }}>
            {t('projects.testDraft')}
          </Button>
        )}
        <Button
          icon={Play}
          onClick={() => toggleDock('run')}
          aria-pressed={dock === 'run'}
          className={dockToggle(dock === 'run')}
          title={t('builder.runTitle', { mod: MOD })}
        >
          {t('builder.run')}
        </Button>
        {!isNew && (
          <>
            <Button size="sm" icon={FileCode2} onClick={openLoopInProjects} disabled={locked}>
              {t('builder.editLoopInProjects')}
            </Button>
            <Button size="sm" onClick={() => navigate('/channels')}>
              {t('builder.connectChannel')}
            </Button>
          </>
        )}
        <IconButton icon={BookOpen} label={t('builder.docsButton')} onClick={() => toggleDock('docs')} aria-pressed={dock === 'docs'} className={dockToggle(dock === 'docs')} />
        <IconButton icon={Trash2} label={t('common.delete')} tone="danger" onClick={() => void remove()} disabled={locked || isNew} />
      </div>
      {notice && (
        <Banner tone={notice.tone} onClose={() => { setNotice(null); setConflict(false) }} className="mt-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{notice.text}</span>
            {conflict && (
              <>
                <Button size="sm" onClick={refresh} disabled={locked}>
                  {t('plugins.reloadNow')}
                </Button>
                {(!detail || !detail.files?.managed) && (
                  <Button size="sm" variant="primary" onClick={() => void apply(persist, true)} disabled={locked}>
                    {t('builder.forceSave')}
                  </Button>
                )}
              </>
            )}
          </div>
        </Banner>
      )}
    </header>
  )

  const main = (
    <div className={cx('flex min-h-0 flex-1 flex-col pl-5 pt-1', dock === '' ? 'pr-5' : 'pr-2')}>
      <Tabs tabs={tabs} value={tab} onChange={selectTab} />

      {/* The scrollbar sits in the gutter to the right of the cards (-mr/pr), not over their edge. */}
      <div className={cx('-mr-2 min-h-0 flex-1 overflow-y-auto pr-2', tab !== 'compose' && 'hidden')}>
        {!form.spawn && (
          <div className="my-3 rounded-card border border-line bg-surface/60">
            <div className="border-b border-line bg-surface px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <h2 className="font-semibold">{t('builder.tryTitle')}</h2>
                    <button type="button" className="break-all text-xs text-muted hover:text-accent hover:underline"
                      onClick={() => selectTab(rawDirty ? 'yaml' : 'config')}>
                      {isNew && `${form.name || t('builder.newAgent')} · `}
                      {rawDirty ? 'YAML' : `${t('builder.model')} · ${form.model || t('builder.defaultModel')}`}
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-muted">{t('builder.tryHint')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" aria-expanded={testSourceOpen} onClick={() => setTestSourceOpen(!testSourceOpen)}>
                    {t('projects.compose.mockScenario')}
                  </Button>
                  <Button variant="primary" icon={FlaskConical} loading={draftTesting} onClick={() => void runBuilderDraftTest()}>
                    {t('projects.testDraft')}
                  </Button>
                </div>
              </div>
              {Object.keys(scenarios).length > 1 && (
                <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                  {t('projects.compose.mockScenario')}
                  <select className="rounded border border-line bg-bg p-1 text-text" value={selectedScenario}
                  onChange={(event) => setActiveScenario(event.target.value)}>
                    <option value="starter">{t('projects.compose.starterScenario')}</option>
                    {Object.keys(scenarios).filter((id) => id !== 'starter').sort().map((id) => <option key={id} value={id}>{id}</option>)}
                  </select>
                </label>
              )}
              {rawDirty && <p className="mt-2 text-xs text-warning">{t('projects.draftTest.warnUnsavedConfig')}</p>}
              {testSourceOpen && <CodeEditor key={selectedScenario} language="yaml" value={scenarioYaml} onChange={(next) => {
                if (next !== scenarioYaml) setScenarioDrafts((current) => ({ ...current, [selectedScenario]: next }))
              }} className="mt-2 h-48 rounded border border-line" />}
              {draftTestResult && (
                <div role="status" className="mt-2 flex flex-wrap items-center gap-1.5 rounded border border-line bg-bg px-2.5 py-1.5 text-xs">
                  <Chip tone={staleTest || unasserted ? 'warning' : draftTestResult.ok ? 'success' : 'danger'}>
                    {staleTest ? t('projects.draftTest.stale') : unasserted ? t('projects.draftTest.unasserted') : draftTestResult.ok ? t('projects.draftTest.passed') : t('projects.draftTest.failed')}
                  </Chip>
                  <Chip tone="neutral">{t('projects.draftTest.mocked')}</Chip>
                  <Chip tone="accent">{t('projects.draftTest.source.draft')}</Chip>
                  {draftTestResult.result?.sends?.[0] && (
                    <span className="min-w-0 break-words text-text">{draftTestResult.result.sends[0]}</span>
                  )}
                  {draftTestResult.error && <span className="text-danger">{draftTestResult.error}</span>}
                </div>
              )}
            </div>
            <ComposePanel
              guided={!sourceOpen}
              analysis={composeAnalysis}
              entry={loopEntry}
              targetId={composeCallId}
              onSelectTarget={setComposeCallId}
              onAddTools={(id) => { setToolTargetId(id); setToolsDialogOpen(true) }}
              onPlanIntent={handlePlanCompose}
              onJumpToConfig={() => selectTab(rawDirty ? 'yaml' : 'config')}
              onJumpToSource={openSource}
            />
            <div className="border-t border-line px-3 py-2">
              <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                <span>{loopEntry}</span>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {composeUndo?.digest === computeCompositionSnapshotDigest(composeSnapshot) && (
                    <Button size="sm" onClick={undoComposition}>{t('projects.compose.undo')}</Button>
                  )}
                  <Button size="sm" aria-expanded={sourceOpen} onClick={() => {
                    if (sourceOpen) setSourceOpen(false)
                    else openSource(editingFile, 1)
                  }}>{t(sourceOpen ? 'projects.compose.hideEditor' : 'projects.compose.editDraftSource')}</Button>
                </div>
              </div>
              {sourceOpen ? (
                <div className="space-y-1">
                  {Object.keys(composeFiles).length > 1 && <select aria-label={t('projects.compose.sourceFile')}
                    className="rounded border border-line bg-bg p-1" value={editingFile} onChange={(event) => setSourceFile(event.target.value)}>
                    {Object.keys(composeFiles).sort().map((file) => <option key={file} value={file}>{file}</option>)}
                  </select>}
                  <CodeEditor key={editingFile} language="typescript" value={composeFiles[editingFile] ?? ''}
                    extensions={sourceExtensions} onChange={editDraftSource} onReady={(view) => {
                      sourceView.current = view
                      jumpToSource(view)
                    }} className="h-56 rounded border border-line" />
                </div>
              ) : (
                <pre className="max-h-36 overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-text">{entryLoopSrc}</pre>
              )}
            </div>
          </div>
        )}
      </div>

      <div className={cx('-mr-2 min-h-0 flex-1 overflow-y-auto pr-2', tab !== 'config' && 'hidden')}>
        <ConfigTab
          form={form}
          patch={patch}
          catalog={catalog}
          isNew={isNew}
          isVirtualCell={isVirtualCell}
          rawDirty={rawDirty}
          onRebuild={rebuild}
          hasToolDefs={hasToolDefs}
          capLabels={capLabels}
          skillLabels={skillLabels}
          onConfigureModel={() => navigate('/configuration/models')}
          onNavigate={(path) => navigate(path)}
          canEditRawConfig={canEditRawConfig}
          loopSummary={{
            path: loopPathLabel,
            fileCount: loopFileCount,
            errors: loopErrors,
            warnings: loopWarnings,
            isNew,
          }}
          projects={projects ?? []}
          agents={allAgents ?? []}
          credentialServices={credentialServices ?? []}
        />
      </div>

      {/* The source tabs mount on first visit and then stay, so each editor keeps its undo history and scroll position. */}

      {visited.instructions && (
        <div className={tab === 'instructions' ? PANEL : 'hidden'}>
          {detail?.agent?.instructions_prompt && (
            <Banner tone="accent" className="mb-2">
              {t('builder.instructionsPromptActive', { key: detail.agent.instructions_prompt })}
            </Banner>
          )}
          <EditorFrame
            title={t('builder.tabInstructions')}
            hint={t('builder.instructionsHint')}
            actions={<CopyButton text={instructions} what={t('builder.whatInstructions')} size="md" />}
          >
            <CodeEditor language="markdown" lineWrapping value={instructions} onChange={editInstructions} className="min-h-0 flex-1" />
          </EditorFrame>
        </div>
      )}

      {visited.yaml && (
        <div className={tab === 'yaml' ? PANEL : 'hidden'}>
          <EditorFrame
            title={t('builder.rawYaml')}
            hint={t('builder.rawYamlHint')}
            actions={
              <>
                {rawDirty && (
                  <Chip tone="warning" title={t('builder.overridesFormTitle')}>
                    {t('builder.overridesForm')}
                  </Chip>
                )}
                <Button size="sm" icon={RefreshCw} onClick={rebuild}>
                  {t('builder.rebuild')}
                </Button>
                <CopyButton text={yaml} what="YAML" size="md" />
              </>
            }
          >
            <CodeEditor language="yaml" value={yaml} onChange={editYAML} className="min-h-0 flex-1" />
          </EditorFrame>
        </div>
      )}
    </div>
  )

  // Both dock bodies stay mounted while the builder is open, so the chat keeps
  // its thread and the reference its scroll position when the dock flips.
  const docked = (
    <div className="flex min-h-0 flex-1 flex-col py-3 pr-5">
      <div className={dock === 'run' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <RunPanel ref={runPanel} client={client} agent={name} onRun={() => void run()} onOpenPlayground={openPlayground} />
      </div>
      <div className={dock === 'docs' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {docsVisited && <DocsPane onOpenDocs={(path) => navigate(path)} />}
      </div>
    </div>
  )

  return (
    <div className={cx('flex h-full min-h-0 min-w-0 flex-1 flex-col', dock === '' && 'mx-auto w-full max-w-7xl')}>
      {toolbar}
      <Split storageKey="builder.dock" fixed="right" initial={420} min={320} max={760} minOther={480} collapsed={dock === ''} left={main} right={docked} />
      {toolsDialogOpen && (
        <StandardToolsDialog
          digest={catalog.standard_tools_digest}
          source={entryLoopSrc}
          files={composeFiles}
          capabilities={effectiveCapabilities(form.capabilities, catalog)}
          onClose={() => setToolsDialogOpen(false)}
          onSelectForCompose={(sel) => {
            setToolsDialogOpen(false)
            handlePlanCompose({ ...sel, targetId: toolTargetId })
          }}
        />
      )}
      <ComposeDiffDialog
        open={Boolean(composePlan)}
        files={composeFiles}
        plan={composePlan}
        stale={Boolean(composePlan && computeCompositionSnapshotDigest(composeSnapshot) !== composePlan.snapshotDigest)}
        onRecompute={() => {
          if (lastComposeIntent && !lastComposeIntent.targetId) handlePlanCompose(lastComposeIntent)
          else if (lastComposeIntent?.targetId) {
            setComposeCallId(undefined)
            setComposePlan(null)
          }
          else setComposePlan(null)
        }}
        onCancel={() => setComposePlan(null)}
        onAccept={handleAcceptCompose}
      />
    </div>
  )
}
