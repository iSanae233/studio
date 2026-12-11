// Projects Workbench: IDE-style explorer + multi-tab cross-resource editor
// for managing multi-file loops, static agents, spawn profiles, and shared packages.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { BookOpen, Check, FolderKanban, Play, Plus, RefreshCw, Save, Settings } from 'lucide-react'
import { errorMessage } from '@/api/client'
import type { AgentRow, PluginsList, ScriptPackage, StudioProject } from '@/api/types'
import { AsyncView, Banner, Button, EmptyState, IconButton, Select, Spinner, type Option } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { Split } from '@/components/ui/Split'
import { t, useLang } from '@/i18n'
import { useAsync, useScreenActions, useUnsavedGuard } from '@/lib/hooks'
import { scriptSupport } from '@/script'
import { useCatalog, useClient, useSession } from '@/state/session'
import { toast, toastError } from '@/state/ui'
import { ConfigTab } from './builder/ConfigTab'
import { DocsPane } from './builder/DocsPane'
import { RunPanel, type RunPanelHandle } from './builder/RunPanel'
import { addBundleFile, convertSingleToBundle, starterModuleSource } from './builder/loopFiles'
import { buildYAML, checkLabels, effectiveCapabilities, initialForm, type BuilderForm } from './builder/model'
import {
  NewProjectDialog,
  NewResourceDialog,
  ProjectSettingsDialog,
  type NewResourceKind,
} from './projects/Dialogs'
import { Explorer } from './projects/Explorer'
import { TabBar } from './projects/TabBar'
import {
  agentDraftKey,
  buildOrchestratorWorkerScaffold,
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

export default function Projects() {
  const { project: paramProject = '' } = useParams()
  const navigate = useNavigate()
  const client = useClient()
  const catalog = useCatalog()
  const runtime = useSession((s) => s.runtime)
  const isVirtualCell = runtime?.cell?.mode === 'virtual'
  const lang = useLang()

  const { data: projects, error: projErr, loading: projLoad, reload: reloadProjects } = useAsync(
    (s) => client.projects(s),
    [client],
  )
  const { data: allAgents, reload: reloadAgents } = useAsync((s) => client.agents(s), [client])
  const { data: pluginsData, reload: reloadPlugins } = useAsync(
    (s) => client.plugins(s).catch(() => null as PluginsList | null),
    [client],
  )

  const [selectedProject, setSelectedProject] = useState<string>(paramProject || '__unassigned__')
  useEffect(() => {
    if (paramProject) {
      setSelectedProject(paramProject)
    } else if (projects && projects.length > 0 && selectedProject === '__unassigned__') {
      setSelectedProject(projects[0].name)
    }
  }, [paramProject, projects, selectedProject])

  const activeProjectObj = useMemo<StudioProject | null>(
    () => (projects ?? []).find((p) => p.name === selectedProject) ?? null,
    [projects, selectedProject],
  )

  const [tabs, setTabs] = useState<ProjectTab[]>([])
  const [activeTabId, setActiveTabId] = useState('')
  const [drafts, setDrafts] = useState<Record<string, AgentDraft>>({})
  const [pkgDrafts, setPkgDrafts] = useState<Record<string, PackageFileDraft>>({})
  const [dock, setDock] = useState<Dock>('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null)

  const [newProjOpen, setNewProjOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [newRes, setNewRes] = useState<{ open: boolean; kind: NewResourceKind; target?: string; spawn?: boolean }>({
    open: false,
    kind: 'agent',
  })

  const runPanel = useRef<RunPanelHandle>(null)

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
    reloadPlugins()
  }, [reloadProjects, reloadAgents, reloadPlugins])
  useScreenActions({ refresh: refreshAll })

  const { projectAgents, projectSpawns, projectPackages } = useMemo(() => {
    const rows = allAgents ?? []
    const filterFn = (r: AgentRow) =>
      selectedProject === '__unassigned__' ? !r.project : r.project === selectedProject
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
    async (tab: ProjectTabInput) => {
      if (tab.kind === 'package-file') {
        const pkey = packageDraftKey(tab.pkg, tab.file)
        if (!pkgDrafts[pkey]) {
          const pkg = (pluginsData?.packages ?? []).find((p) => p.name === tab.pkg)
          const f = (pkg?.files ?? []).find((x) => x.path === tab.file)
          setPkgDrafts((prev) => ({
            ...prev,
            [pkey]: { pkg: tab.pkg, file: tab.file, source: f?.source ?? '', mtime: f?.mtime, dirty: false },
          }))
        }
      } else {
        const d = await ensureAgentDraft(tab.name, tab.spawn)
        if (!d) return
      }
      setTabs((prev) => {
        const next = openTab(prev, tab)
        setActiveTabId(next.activeId)
        return next.tabs
      })
    },
    [ensureAgentDraft, pkgDrafts, pluginsData],
  )

  const handleCloseTab = (id: string) => {
    const next = closeTab(tabs, activeTabId, id)
    setTabs(next.tabs)
    setActiveTabId(next.activeId)
  }

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? null, [tabs, activeTabId])

  const patchAgentDraft = (key: string, fn: (d: AgentDraft) => AgentDraft) => {
    setDrafts((prev) => {
      const cur = prev[key]
      if (!cur) return prev
      return { ...prev, [key]: { ...fn(cur), dirty: true } }
    })
  }

  const saveAll = async () => {
    const items = orderDirtyDrafts(Object.values(drafts), Object.values(pkgDrafts))
    if (items.length === 0) return
    setBusy(true)
    setNotice(null)
    let savedCount = 0
    try {
      for (const item of items) {
        if (item.kind === 'package-file') {
          const { pkg, file, source, mtime } = item.draft
          await client.savePackageFile(pkg, file, source, mtime)
          setPkgDrafts((prev) => {
            const k = packageDraftKey(pkg, file)
            return prev[k] ? { ...prev, [k]: { ...prev[k], dirty: false } } : prev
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
          })
          if (res.persist_error) {
            setNotice({ text: res.persist_error, tone: 'warning' })
          }
          const akey = agentDraftKey(d.name, d.spawn)
          setDrafts((prev) => {
            const cur = prev[akey]
            if (!cur) return prev
            return { ...prev, [akey]: { ...cur, dirty: false, mtime: res.files?.mtime ?? cur.mtime } }
          })
          savedCount++
        }
      }
      toast(t('projects.savedAll', { n: savedCount }), 'success')
      refreshAll()
      void useSession.getState().reloadCatalog()
    } catch (err) {
      setNotice({ text: errorMessage(err), tone: 'danger' })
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
      await client.putAgent(sc.worker.name, {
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
      await client.putAgent(sc.orchestrator.name, {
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
        project: selectedProject === '__unassigned__' ? '' : selectedProject,
        spawn,
        model: catalog.models?.[0] ?? '',
        capabilities: [...(catalog.default_capabilities ?? ['llm.chat'])],
      }
      const loopSrc = `// af-prelude-version: ${prelude}\nfunction loop() {\n  const msg = session.inbox()\n  if (!msg) return\n  session.send({ text: msg.text })\n}\n`
      await client.putAgent(value, {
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
      await client.savePackageFile(newRes.target, value, starterModuleSource(value, prelude))
      refreshAll()
      await handleSelectTab({ kind: 'package-file', pkg: newRes.target, file: value })
    }
  }

  const projectOptions: Option[] = useMemo(() => {
    const opts: Option[] = (projects ?? []).map((p) => ({ value: p.name, label: p.name }))
    opts.push({ value: '__unassigned__', label: t('projects.unassignedGroup') })
    return opts
  }, [projects, lang])

  const activeRunAgent = useMemo(() => {
    if (activeTab && activeTab.kind !== 'package-file' && !activeTab.spawn) return activeTab.name
    return projectAgents[0]?.name ?? ''
  }, [activeTab, projectAgents])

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
      const pkg = (pluginsData?.packages ?? []).find((p) => p.name === activeTab.pkg)
      const pkgFiles: Record<string, string> = {}
      for (const f of pkg?.files ?? []) pkgFiles[f.path] = f.source
      pkgFiles[activeTab.file] = pd.source
      return (
        <CodeEditor
          key={activeTab.id}
          language="typescript"
          value={pd.source}
          onChange={(val) =>
            setPkgDrafts((prev) => ({ ...prev, [pkey]: { ...prev[pkey], source: val, dirty: true } }))
          }
          extensions={[
            scriptSupport({
              preludeVersion: catalog.prelude_version > 0 ? catalog.prelude_version : 2,
              capabilities: null,
              requireLoop: false,
              bundleFiles: pkgFiles,
              activeFile: activeTab.file,
            }),
          ]}
          className="flex-1"
        />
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
            onConfigureModel={() => navigate('/models')}
            projects={projects ?? []}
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
          className="flex-1"
        />
      )
    }
    const isMulti = !!draft.loopFiles && Object.keys(draft.loopFiles).length > 0
    const value = isMulti ? (draft.loopFiles![activeTab.file] ?? '') : draft.loop
    const caps = effectiveCapabilities(draft.form.capabilities, catalog)
    return (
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
        extensions={[
          scriptSupport({
            preludeVersion: catalog.prelude_version > 0 ? catalog.prelude_version : 2,
            capabilities: caps.length > 0 ? caps : null,
            requireLoop: !isMulti || activeTab.file === draft.loopEntry,
            bundleFiles: isMulti ? draft.loopFiles! : undefined,
            activeFile: isMulti ? activeTab.file : undefined,
          }),
        ]}
        className="flex-1"
      />
    )
  })()

  const center = (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <TabBar
        tabs={tabs}
        activeId={activeTabId}
        drafts={drafts}
        pkgDrafts={pkgDrafts}
        onSelect={setActiveTabId}
        onClose={handleCloseTab}
      />
      {notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)} className="mx-3 mt-2">
          <span className="whitespace-pre-wrap">{notice.text}</span>
        </Banner>
      )}
      {editorBody}
    </div>
  )

  const explorerPane = (
    <Explorer
      agents={projectAgents}
      spawns={projectSpawns}
      packages={projectPackages}
      drafts={drafts}
      pkgDrafts={pkgDrafts}
      activeTabId={activeTabId}
      onSelectTab={(tab) => void handleSelectTab(tab)}
      onNewAgent={() => setNewRes({ open: true, kind: 'agent' })}
      onNewSpawn={() => setNewRes({ open: true, kind: 'spawn' })}
      onNewLoopFile={(name, spawn) => setNewRes({ open: true, kind: 'loop-file', target: name, spawn })}
      onNewPackage={() => setNewRes({ open: true, kind: 'package' })}
      onNewPackageFile={(pkg) => setNewRes({ open: true, kind: 'package-file', target: pkg })}
    />
  )

  const rightDock = (
    <div className="flex h-full min-h-0 flex-col border-l border-line bg-bg">
      <div className={dock === 'run' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <RunPanel
          ref={runPanel}
          client={client}
          agent={activeRunAgent}
          onRun={() => {
            if (activeRunAgent) runPanel.current?.run(activeRunAgent)
          }}
          onOpenPlayground={() => {
            if (activeRunAgent) void navigate(`/playground?agent=${encodeURIComponent(activeRunAgent)}`)
          }}
        />
      </div>
      <div className={dock === 'docs' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <DocsPane onOpenDocs={(path) => navigate(path)} />
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Workbench Header */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <FolderKanban className="size-4 text-accent" />
        <Select
          value={selectedProject}
          onChange={(p) => {
            setSelectedProject(p)
            navigate(p === '__unassigned__' ? '/projects' : '/projects/' + encodeURIComponent(p), { replace: true })
          }}
          options={projectOptions}
        />
        <Button size="sm" icon={Plus} onClick={() => setNewProjOpen(true)}>
          {t('projects.newProject')}
        </Button>
        {activeProjectObj && (
          <IconButton icon={Settings} label={t('projects.settings')} onClick={() => setSettingsOpen(true)} />
        )}
        <div className="flex-1" />
        {busy && <Spinner />}
        <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={refreshAll} disabled={busy} />
        <Button size="sm" icon={Check} onClick={() => void validateActive()} disabled={busy || !activeTab}>
          {t('builder.validate')}
        </Button>
        <Button size="sm" variant="primary" icon={Save} onClick={() => void saveAll()} disabled={busy || dirtyCount === 0}>
          {dirtyCount > 0 ? t('projects.saveAllCount', { n: dirtyCount }) : t('projects.saveAll')}
        </Button>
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

      <div className="min-h-0 flex-1">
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
        open={newRes.open}
        kind={newRes.kind}
        targetName={newRes.target}
        onClose={() => setNewRes((prev) => ({ ...prev, open: false }))}
        onSubmit={handleNewResourceSubmit}
      />
    </div>
  )
}
