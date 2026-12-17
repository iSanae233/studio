// The live Playground: step-by-step Trace, Flow, Replay & Eval, and Compare
// in the main pane beside a compact chat panel on the right.
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, ScanLine, X } from 'lucide-react'
import type { Client } from '@/api/client'
import type { MediaPart } from '@/api/types'
import { Button, Modal, Page, Panel, cx } from '@/components/ui'
import { t } from '@/i18n'
import { useAsync, useScreenActions } from '@/lib/hooks'
import type { TopologyJumpTarget } from '@/lib/topology'
import { isPathVisible } from '@/nav'
import { userTitle } from '../users/helpers'
import { useCatalog, useSession } from '@/state/session'
import { confirm, toast } from '@/state/ui'
import { ChatPane, type ChatPaneHandle } from './ChatPane'
import { ComparePane } from './ComparePane'
import { FlowPane } from './FlowPane'
import { Panes } from './Panes'
import { ReplayPane } from './ReplayPane'
import { ThreadsPane } from './ThreadsPane'
import { TracePane } from './TracePane'
import type { TraceFilter } from './model'
import { buildRunFromLiveThread, starterScenarioYAML, traceToScenarioYAML, type PlaygroundRun } from './replay'
import { useChatSession } from './useChatSession'

export const TITLE_KEY = 'playground.title'
export const SUBTITLE_KEY = 'playground.subtitle'

type Composer = { draft: string; attachments: MediaPart[]; actAs: string }

type MainTab = 'trace' | 'flow' | 'replay' | 'compare'

export function Workspace({ client, agents, reloadAgents }: { client: Client; agents: string[]; reloadAgents: () => void }) {
  const navigate = useNavigate()
  const catalog = useCatalog()
  const showUsers = useSession(s => isPathVisible('/users', s.runtime))
  const [params, setParams] = useSearchParams()
  const wanted = params.get('agent') ?? ''

  const s = useChatSession(client, agents.includes(wanted) ? wanted : agents[0])
  const { agent, switchAgent, openThread } = s
  const wantedThread = params.get('thread')
  const [filter, setFilter] = useState<TraceFilter>('All events')
  const scope = JSON.stringify([agent, s.thread])
  const canCapture = useSession(s => s.runtime?.studio_trace_details === true)
  const defaultCapture = useSession(s => s.runtime?.studio_trace_details_default === true)
  // Only override the runtime default for the currently open thread.
  type CaptureMode = 'choose' | 'off' | 'once' | 'thread'
  const [details, setDetails] = useState<{ scope: string; client: Client; mode: CaptureMode }>()
  useEffect(() => setDetails(undefined), [scope, client, canCapture, defaultCapture])
  const setMode = (mode: CaptureMode) => setDetails({ scope, client, mode })
  const mode = details?.scope === scope && details.client === client ? details.mode : defaultCapture ? 'thread' : 'off'
  const capture = canCapture && (mode === 'once' || mode === 'thread')
  const captureButton = canCapture && (
    <Button size="sm" icon={capture ? X : ScanLine} aria-pressed={capture}
      title={capture ? t('playground.stopCapture') : t('playground.captureWarning')}
      onClick={() => setMode(capture ? 'off' : 'choose')}>
      {t(mode === 'thread' ? 'playground.capturingThread' : mode === 'once' ? 'playground.capturingOnce' : 'playground.captureDetails')}
    </Button>
  )
  const [composers, setComposers] = useState<Partial<Record<string, Composer>>>({})
  const { draft, attachments, actAs: acting } = composers[scope] ?? { draft: '', attachments: [], actAs: '' }
  const actAs = showUsers ? acting : ''
  const patch = (change: Partial<Composer>) => setComposers((prev) => ({
    ...prev, [scope]: { draft: '', attachments: [], actAs: '', ...prev[scope], ...change },
  }))
  const [pane, setPane] = useState<'threads' | 'inspect' | 'chat'>('chat')
  const [mainTab, setMainTab] = useState<MainTab>('trace')
  const [replayVisited, setReplayVisited] = useState(false)
  const [scenarios, setScenarios] = useState<Partial<Record<string, string>>>({})
  const scenarioYAML = scenarios[scope]
  const setScenarioYAML = (value: string) => setScenarios((prev) => ({ ...prev, [scope]: value }))
  const [runs, setRuns] = useState<PlaygroundRun[]>([])
  const [compareA, setCompareA] = useState('')
  const [compareB, setCompareB] = useState('')
  const chat = useRef<ChatPaneHandle>(null)

  const { data: agentDetail, loading: loadingDetail, reload: reloadDetail } = useAsync(
    (signal) => client.agent(agent, signal),
    [client, agent],
  )

  // A runtime without the identity layer (or in virtual cell mode) offers no act-as picker.
  const users = useAsync(async signal => {
    const directory = await client.users(signal)
    return (directory.users ?? []).map(u => ({ value: u.user_id, label: userTitle(u) }))
  }, [client], { enabled: showUsers })

  // The address bar can change under the open screen (a "chat with" link, the
  // back button); follow it like a pick from the select.
  useEffect(() => {
    if (!agents.includes(wanted)) return
    switchAgent(wanted)
    if (wantedThread) {
      void openThread(wantedThread)
      // Consume the handoff once. Refreshing the agent list must not reset a new chat.
      const next = new URLSearchParams(params)
      next.delete('thread')
      setParams(next, { replace: true })
    }
  }, [wanted, wantedThread, agents, switchAgent, openThread, params, setParams])

  // A refresh can find the open agent deleted: move to one that still exists.
  useEffect(() => {
    if (agents.includes(agent)) return
    switchAgent(agents[0])
    setParams({ agent: agents[0] }, { replace: true })
  }, [agents, agent, switchAgent, setParams])

  const pickAgent = (name: string) => {
    setPane('chat')
    switchAgent(name)
    setParams({ agent: name }, { replace: true })
  }

  const newThread = () => {
    setPane('chat')
    s.newThread()
    requestAnimationFrame(() => chat.current?.focusComposer())
  }

  const send = () => {
    const override = canCapture && capture !== defaultCapture ? capture : undefined
    if (!s.send(draft, actAs, attachments, override)) return
    if (mode === 'once') setMode('off')
    patch({ draft: '', attachments: [] })
    chat.current?.pinToEnd()
  }

  const recordRun = (run: PlaygroundRun) => {
    setRuns((prev) => {
      const next = [run, ...prev].slice(0, 20)
      if (next.length >= 2) {
        setCompareB(next[0].id)
        setCompareA(next[1].id)
      } else if (next.length === 1) {
        setCompareB(next[0].id)
      }
      return next
    })
  }

  const pinLiveRun = () => {
    if (!s.events || s.events.length === 0) return
    recordRun(buildRunFromLiveThread(agent, s.thread, s.messages, s.events))
    toast(t('playground.pinnedToast'), 'success')
  }

  const replaceScenario = async (next: string) => {
    if (scenarioYAML !== undefined && scenarioYAML !== next && !await confirm({
      title: t('playground.replace'), message: t('playground.replaceBody'), confirmLabel: t('common.discard'),
    })) return
    setScenarioYAML(next)
    setReplayVisited(true)
    setMainTab('replay')
  }

  const seedScenarioFromThread = () => {
    if (s.events?.length) void replaceScenario(traceToScenarioYAML(agent, s.messages, s.events))
  }

  const openReplayTab = () => {
    setReplayVisited(true)
    if (scenarioYAML === undefined) {
      setScenarioYAML(s.events?.length ? traceToScenarioYAML(agent, s.messages, s.events) : starterScenarioYAML(agent))
    }
    setMainTab('replay')
  }

  useScreenActions({
    refresh: () => {
      // An agent created since this screen opened joins the picker.
      reloadAgents()
      reloadDetail(true)
      s.loadThreads()
      void s.refreshTrace()
    },
  })

  const handleOpenTarget = (target: TopologyJumpTarget) => {
    if (target.kind === 'route') {
      navigate(target.path)
      return
    }
    const basePath = agentDetail?.project
      ? `/projects/${encodeURIComponent(agentDetail.project)}`
      : '/projects'
    const q = new URLSearchParams()
    if (target.kind === 'agent-config') {
      q.set('agent', target.name)
      q.set('open', 'config')
    } else if (target.kind === 'agent-loop') {
      q.set('agent', target.name)
      q.set('open', 'loop')
      if (target.file) q.set('file', target.file)
      if (target.line) q.set('line', String(target.line))
    }
    navigate(`${basePath}?${q.toString()}`)
  }

  const tabClass = (active: boolean) =>
    cx(
      'shrink-0 whitespace-nowrap rounded-ctl px-2.5 py-1 text-xs font-medium transition-colors',
      active ? 'bg-surface2 text-text' : 'text-muted hover:bg-hover hover:text-text',
    )

  return (
    <Page
      title={t(TITLE_KEY)}
      subtitle={t(SUBTITLE_KEY)}
      scroll={false}
      actions={
        <Button variant="primary" icon={Plus} onClick={newThread}>
          {t('playground.newThread')}
        </Button>
      }
    >
      <Panes
        pane={pane}
        onPane={setPane}
        agent={agent}
        left={
          <ThreadsPane
            agents={agents}
            agent={agent}
            onAgent={pickAgent}
            threads={s.threads}
            thread={s.thread}
            onOpen={(id) => { setPane('chat'); void s.openThread(id) }}
            actAs={actAs}
            onActAs={(actAs) => patch({ actAs })}
            userIDs={users.data ?? []}
            showActAs={showUsers}
          />
        }
        center={
          <Panel flush className="flex h-full min-h-0 flex-col">
            <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
              <div role="tablist" className="flex flex-wrap items-center gap-1">
                <button type="button" role="tab" aria-selected={mainTab === 'trace'} onClick={() => setMainTab('trace')} className={tabClass(mainTab === 'trace')}>
                  {t('playground.tabTrace')}
                </button>
                <button type="button" role="tab" aria-selected={mainTab === 'flow'} onClick={() => setMainTab('flow')} className={tabClass(mainTab === 'flow')}>
                  {t('playground.tabFlow')}
                </button>
                <button type="button" role="tab" aria-selected={mainTab === 'replay'} onClick={openReplayTab} className={tabClass(mainTab === 'replay')}>
                  {t('playground.tabReplay')}
                </button>
                <button type="button" role="tab" aria-selected={mainTab === 'compare'} onClick={() => setMainTab('compare')} className={tabClass(mainTab === 'compare')}>
                  {t('playground.tabCompare', { n: runs.length })}
                </button>
              </div>
              {canCapture && (mainTab === 'trace' || capture) && <div className="ml-auto">{captureButton}</div>}
            </div>
            <div className="min-h-0 flex-1">
              {mainTab === 'trace' && (
                <TracePane
                  embedded
                  showMap={false}
                  captureAction={capture ? <span>{t('playground.captureReady')}</span> : captureButton}
                  events={s.events}
                  scope={agent + '\n' + s.thread}
                  filter={filter}
                  onFilter={setFilter}
                  onRefresh={() => void s.refreshTrace()}
                  refreshing={s.tracing}
                  onPinRun={s.sending ? undefined : pinLiveRun}
                  onExportScenario={seedScenarioFromThread}
                />
              )}
              {mainTab === 'flow' && (
                <FlowPane
                  agent={agent}
                  detail={agentDetail ?? null}
                  loadingDetail={loadingDetail}
                  events={s.events}
                  scope={agent + '\n' + s.thread}
                  sending={s.sending}
                  defaultCapabilities={catalog.default_capabilities ?? undefined}
                  onRefresh={() => void s.refreshTrace()}
                  refreshing={s.tracing}
                  onOpenTarget={handleOpenTarget}
                />
              )}
              {(replayVisited || mainTab === 'replay') && (
                <div className={mainTab === 'replay' ? 'h-full min-h-0' : 'hidden'}>
                  <ReplayPane
                    client={client}
                    agent={agent}
                    key={scope}
                    yaml={scenarioYAML ?? starterScenarioYAML(agent)}
                    onYaml={setScenarioYAML}
                    onReplace={replaceScenario}
                    hasThreadEvents={(s.events?.length ?? 0) > 0}
                    onSeedFromThread={seedScenarioFromThread}
                    onRunRecorded={recordRun}
                  />
                </div>
              )}
              {mainTab === 'compare' && (
                <ComparePane runs={runs} baseId={compareA} candId={compareB} onSelectBase={setCompareA} onSelectCand={setCompareB} />
              )}
            </div>
          </Panel>
        }
        right={
          <ChatPane historyUnavailable={!!s.events?.length}
            key={scope}
            ref={chat}
            agent={agent}
            thread={s.thread}
            status={s.status}
            messages={s.messages}
            sending={s.sending}
            stopping={s.stopping}
            hint={[capture && t(mode === 'once' ? 'playground.capturingOnce' : 'playground.capturingThread'),
              actAs && t('playground.acting', { user: actAs })].filter(Boolean).join(' · ') || undefined}
            draft={draft}
            onDraft={(draft) => patch({ draft })}
            attachments={attachments}
            onAttachments={(attachments) => patch({ attachments })}
            onSend={send}
            onStop={() => void s.stop()}
            onDecideApproval={(id, approve) => void s.decideApproval(id, approve)}
            loadMedia={(h, sig) => client.mediaBlob(h, sig)}
          />
        }
      />
      <Modal open={canCapture && mode === 'choose'} onClose={() => setMode('off')}
        title={t('playground.captureDetails')} width={520}
        footer={<>
          <Button variant="ghost" className="mr-auto" onClick={() => setMode('off')}>{t('common.cancel')}</Button>
          <Button onClick={() => setMode('thread')}>{t('playground.captureThread')}</Button>
          <Button variant="primary" onClick={() => setMode('once')}>{t('playground.captureEnable')}</Button>
        </>}>
        <p className="text-sm leading-relaxed">{t('playground.captureWarning')}</p>
        <p className="mt-2 text-sm leading-relaxed text-muted">{t('playground.captureScope')}</p>
      </Modal>
    </Page>
  )
}
