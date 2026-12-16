// Overview: what this runtime is doing right now. Refreshes every five
// seconds while open.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Activity, BookOpen, ChevronDown, FileCode2, MessageSquare, Pencil, RotateCcw, RotateCw, Sparkles } from 'lucide-react'
import type { Metrics, State, StateAgent, StateChannel } from '@/api/types'
import { errorMessage } from '@/api/client'
import { AsyncView, Banner, Button, Chip, IconButton, Meter, Page, Section, StatTile, StatusChip, Table } from '@/components/ui'
import { useAlive, useAsync, useScreenActions, useStored } from '@/lib/hooks'
import { humanBytes, humanCount, humanDuration, orDash, shortID } from '@/lib/format'
import { canRestartRuntime, requestRuntimeRestart } from '@/lib/restartRuntime'
import { t, useLang } from '@/i18n'
import { projectLoopPath } from '@/nav'
import { useCatalog, useClient, useSession } from '@/state/session'
import { toastError, useUI } from '@/state/ui'
import { defaultChatStarter } from '@/script/starters'
import { newAgentPath, supportsTextDraft } from './NewAgentDialog'
import { RuntimeMetrics } from './overview/RuntimeMetrics'

const COUNTERS = [
  { name: 'sandclave_llm_calls', labelKey: 'overview.counterLlmCalls' },
  { name: 'sandclave_llm_tokens', labelKey: 'overview.counterLlmTokens' },
  { name: 'sandclave_ingress_total', labelKey: 'overview.counterIngress' },
  { name: 'sandclave_safety_drops', labelKey: 'overview.counterSafetyDrops' },
]

const PRIMARY_COUNTERS = new Set(COUNTERS.map((c) => c.name))

interface OverviewData {
  state: State
  modelsCount: number | null
  metrics: Metrics | null
  metricsError: string
}

function persistentSummary(agents: StateAgent[]): string {
  const n = agents.filter((a) => a.persistent).length
  return n === 0 ? t('overview.noDaemons') : t('overview.daemonCount', { n })
}

function channelSummary(chs: StateChannel[]): string {
  if (chs.length === 0) return t('overview.noChannels')
  const count = new Map<string, number>()
  for (const c of chs) count.set(c.type, (count.get(c.type) ?? 0) + 1)
  return [...count.keys()]
    .sort()
    .map((k) => t('overview.channelCount', { n: count.get(k) ?? 0, type: k }))
    .join(' · ')
}

export default function Overview() {
  const client = useClient()
  const hasChat = supportsTextDraft(useCatalog())
  const [details, setDetails] = useStored<boolean>('sandclave-studio:overview.details', false)
  const navigate = useNavigate()
  const { data, error, loading, reload } = useAsync<OverviewData>(
    async (signal) => {
      const [state, modelsCount] = await Promise.all([
        client.state(signal),
        client.models(signal).then(
          (r) => r.models?.length ?? 0,
          () => null,
        ),
      ])
      if (state.cell?.mode === 'virtual') {
        return { state, modelsCount, metrics: null, metricsError: '' }
      }
      try {
        return { state, modelsCount, metrics: await client.metrics(signal), metricsError: '' }
      } catch (err) {
        return { state, modelsCount, metrics: null, metricsError: errorMessage(err) }
      }
    },
    [client],
    { interval: 5000 },
  )
  useScreenActions({ refresh: () => reload() })
  const lang = useLang()

  const st = data?.state
  const isVirtualCell = st?.cell?.mode === 'virtual'
  const tgManagedEnabled = Boolean(st?.cell?.telegram_managed?.enabled)
  const guidedTour = useUI((s) => s.guidedTour)
  const restartingRuntime = useSession((s) => s.restartingRuntime)
  const [creatingStarter, setCreatingStarter] = useState(false)
  const alive = useAlive()
  const meta = useMemo(() => {
    if (!st) return null
    const parts: string[] = []
    if (st.cell?.mode === 'virtual') {
      parts.push(t('overview.metaCell', { id: st.cell.id }))
      if (st.cell.plan) parts.push(t('overview.metaPlan', { plan: st.cell.plan }))
    } else {
      if (st.instance) parts.push(t('overview.metaInstance', { id: shortID(st.instance) }))
      if (st.region) parts.push(t('overview.metaRegion', { region: st.region }))
      if (st.zone) parts.push(t('overview.metaZone', { zone: st.zone }))
      if (st.topology) parts.push(t('overview.metaTopology', { topology: st.topology }))
      if ((st.instances?.length ?? 0) > 1) parts.push(t('overview.metaInstances', { n: st.instances!.length }))
    }
    parts.push(t('overview.metaVersion', { version: orDash(st.version) }), t('overview.metaUptime', { duration: humanDuration(st.uptime_s) }))
    if (st.cell?.mode !== 'virtual') {
      if (st.config_epoch) parts.push(t('overview.metaEpoch', { epoch: st.config_epoch }))
      if (st.config_path) parts.push(st.config_path)
    }
    return parts.map((p) => <span key={p} className="min-w-0 max-w-full truncate" title={p}>{p}</span>)
  }, [st, lang])

  const sessions = useMemo(
    () => [...(st?.sessions ?? [])].sort((a, b) => Number(b.busy) - Number(a.busy) || a.session_id.localeCompare(b.session_id)),
    [st],
  )
  const agents = useMemo(() => [...(st?.agents ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [st])
  const channels = st?.channels ?? []
  const instances = st?.instances ?? []
  const storage = st?.storage ?? (st?.cell ? { used_bytes: st.cell.usage?.storage_bytes ?? 0, max_bytes: st.cell.limits?.max_storage_bytes ?? 0, scope: 'cell' as const } : undefined)
  const storageTone =
    storage && storage.max_bytes > 0
      ? storage.used_bytes >= storage.max_bytes
        ? 'danger'
        : storage.used_bytes / storage.max_bytes >= 0.8
          ? 'warning'
          : 'neutral'
      : 'neutral'
  const now = Date.now() / 1000

  useEffect(() => {
    if (!guidedTour || !isVirtualCell || !tgManagedEnabled || !data) return
    if ((data.modelsCount ?? 0) > 0 && agents.length > 0 && channels.length === 0) {
      useUI.getState().setGuidedTour(false)
      navigate('/channels?new=managed')
    }
  }, [guidedTour, isVirtualCell, tgManagedEnabled, data, agents.length, channels.length, navigate])

  const createStarterAgent = async () => {
    if (creatingStarter) return
    setCreatingStarter(true)
    try {
      const cat = useSession.getState().catalog
      const model = cat.models?.[0] ?? 'default'
      const templates = cat.templates ?? []
      const tpl = templates.find((x) => x.name === 'telegram-group-bot-fts') ?? templates[0]
      const toolSet = new Set(cat.tools ?? [])
      const skills = (tpl?.skills ?? []).filter((s) => toolSet.has(s))
      const caps = (tpl?.capabilities?.length ? tpl.capabilities : ['llm.chat', 'memory', 'session.state']).filter(
        (c) => c !== 'shell.exec' && c !== 'net.ssh',
      )
      const loop = tpl?.loop || defaultChatStarter(cat.prelude_version || 2)
      const instructions = tpl?.instructions || 'You are a helpful AI assistant.'
      const yamlLines = [`loop: ./loops/assistant.ts`, `model: ${model}`, 'capabilities:']
      for (const c of caps) yamlLines.push(`  - ${c}`)
      if (skills.length > 0) {
        yamlLines.push('skills:')
        for (const s of skills) yamlLines.push(`  - ${s}`)
      }
      await client.putAgent('assistant', {
        agent_yaml: yamlLines.join('\n') + '\n',
        loop,
        instructions,
        apply: true,
        persist: true,
        force: false,
        expect_mtime: 0,
      })
      if (!alive.current) return
      void useSession.getState().reloadCatalog()
      reload()
      if (isVirtualCell && tgManagedEnabled) {
        useUI.getState().setGuidedTour(false)
        navigate('/channels?new=managed')
      }
    } catch (err) {
      if (alive.current) toastError(err)
    } finally {
      if (alive.current) setCreatingStarter(false)
    }
  }

  return (
    <Page
      title={t('overview.title')}
      subtitle={t('overview.subtitle')}
      className="py-5"
      banner={data && error ? <Banner tone="warning">{t('overview.refreshFailed', { message: errorMessage(error) })}</Banner> : null}
      actions={
        <>
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={() => reload()} />
        </>
      }
    >
      <AsyncView loading={loading} error={error} hasData={!!data} retry={() => reload()} loadingText={t('overview.loading')}>
        {st && (
          <div className="mx-auto flex max-w-5xl flex-col gap-5">
            <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
              <div className="flex items-start gap-4">
                <span className="hidden rounded-xl bg-tone-accent p-3 text-accent sm:block"><MessageSquare className="size-6" /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-semibold tracking-tight">{t(hasChat ? 'overview.startTitle' : 'overview.chooseTitle')}</h2>
                  <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">{t(hasChat ? 'overview.startHint' : 'overview.chooseHint')}</p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Button variant="primary" icon={ArrowRight} onClick={() => hasChat ? navigate(newAgentPath('standard-chat-v1')) : useUI.getState().setNewAgent(true)}>
                      {t(hasChat ? 'overview.startDraft' : 'overview.templates')}
                    </Button>
                    <Button icon={BookOpen} onClick={() => navigate('/docs/built-in-loops')}>{t('overview.guide')}</Button>
                  </div>
                  {data.modelsCount === 0 && (
                    <div className="mt-3 text-sm text-muted">
                      {t('overview.beforeLive')}{' '}
                      <button className="text-accent underline underline-offset-2" onClick={() => navigate('/configuration/models')}>{t('overview.addModel')}</button>
                    </div>
                  )}
                </div>
              </div>
            </section>

            <Section title={t('overview.agents')} action={hasChat &&
              <Button size="sm" onClick={() => useUI.getState().setNewAgent(true)}>{t('overview.templates')}</Button>
            }>
              {!agents.length && <p className="text-sm text-muted">{t('overview.agentsEmpty')}</p>}
              <div className="divide-y divide-line">
                {agents.map((ag) => (
                  <div key={ag.name} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1 basis-36">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-base font-semibold" title={ag.name}>{ag.name}</span>
                        {ag.persistent && <Chip tone="success">{t('overview.daemon')}</Chip>}
                      </div>
                      {ag.model && <p className="truncate text-xs text-muted">{ag.model}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" icon={MessageSquare} aria-label={t('overview.chatWith', {name: ag.name})}
                        onClick={() => navigate('/playground?agent=' + encodeURIComponent(ag.name))}>{t('overview.chat')}</Button>
                      <Button size="sm" icon={FileCode2} aria-label={t('overview.editLoop', {name: ag.name})}
                        onClick={() => navigate(projectLoopPath(undefined, ag.name))}>{t('overview.openLoop')}</Button>
                      <IconButton icon={Pencil} label={t('overview.editAgent', {name: ag.name})} onClick={() => navigate('/agents/' + encodeURIComponent(ag.name))} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <button className="text-accent hover:underline" onClick={() => navigate('/projects')}>{t('overview.manageAgents')} →</button>
                {isVirtualCell && (data.modelsCount ?? 0) > 0 && !agents.length &&
                  <Button size="sm" icon={Sparkles} loading={creatingStarter} onClick={() => void createStarterAgent()}>{t('overview.onboardCreateStarter')}</Button>}
                {isVirtualCell && tgManagedEnabled && agents.length > 0 && !channels.length &&
                  <Button size="sm" onClick={() => navigate('/channels?new=managed')}>{t('overview.onboardCreateTelegramBot')}</Button>}
              </div>
            </Section>

            <section className="min-w-0">
              <button className="flex w-full flex-wrap items-center gap-2 rounded-card border border-line bg-surface px-4 py-3 text-left hover:bg-hover"
                aria-expanded={details} aria-controls="runtime-details" onClick={() => setDetails(!details)}>
                <Activity className="size-4 text-muted" />
                <span className="font-semibold">{t('overview.details')}</span>
                <span className="flex-1 basis-48 text-xs text-muted">{t('overview.summary', { sessions: st.sessions_active + st.sessions_idle, channels: channels.length })}</span>
                {storageTone !== 'neutral' && <Chip tone={storageTone}>{t('overview.storage')} · {humanBytes(storage!.used_bytes)}</Chip>}
                {instances.some(i => i.config_epoch_differs) && <Chip tone="warning">{t('overview.epochWarning')}</Chip>}
                <ChevronDown className={details ? 'size-4 rotate-180' : 'size-4'} />
              </button>
              <div id="runtime-details" hidden={!details}>
                <div className="mt-3 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                    {meta}
                    {canRestartRuntime(st) && (
                      <Button
                        size="sm"
                        icon={RotateCcw}
                        loading={restartingRuntime}
                        onClick={() => void requestRuntimeRestart(() => reload())}
                      >
                        {t('common.runtimeRestart.button')}
                      </Button>
                    )}
                  </div>
                  <div className={storage ? 'grid grid-cols-2 gap-3 xl:grid-cols-5' : 'grid grid-cols-2 gap-3 xl:grid-cols-4'}>
                    <StatTile
                      label={t('overview.liveSessions')}
                      value={st.sessions_active + st.sessions_idle}
                      sub={t('overview.sessionsSub', { busy: st.sessions_active, idle: st.sessions_idle })}
                      tone={st.sessions_active > 0 ? 'accent' : 'neutral'}
                    />
                    <StatTile label={t('overview.agents')} value={agents.length} sub={persistentSummary(agents)} />
                    <StatTile label={t('overview.channels')} value={channels.length} sub={channelSummary(channels)} />
                    <StatTile
                      label={t('overview.credentialStore')}
                      value={st.credentials_enabled ? t('common.enabled') : t('common.disabled')}
                      sub="runtime.credentials"
                      tone={st.credentials_enabled ? 'success' : 'warning'}
                    />
                    {storage && (
                      <StatTile
                        label={t('overview.storage')}
                        value={humanBytes(storage.used_bytes)}
                        tone={storageTone}
                        sub={
                          storage.max_bytes <= 0
                            ? (storage.per_tenant_max_bytes ?? 0) > 0
                              ? t('overview.storagePerTenantCap', { cap: humanBytes(storage.per_tenant_max_bytes!) })
                              : t('overview.storageUnlimited')
                            : undefined
                        }
                        footer={storage.max_bytes > 0 ? <Meter used={storage.used_bytes} limit={storage.max_bytes} format={humanBytes} showPercent /> : undefined}
                      />
                    )}
                  </div>

                  {!isVirtualCell && (data.metrics ? (
                    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                      {COUNTERS.map((c) => {
                        const vals = (data.metrics!.series?.[c.name] ?? []).map((p) => p.v)
                        const raw = vals.length > 1 ? vals[vals.length - 1] - vals[0] : null
                        const delta =
                          raw !== null
                            ? t('overview.counterDelta', {
                                delta: (raw > 0 ? '+' : raw < 0 ? '-' : '') + humanCount(Math.abs(raw)),
                              })
                            : undefined
                        return <StatTile key={c.name} label={t(c.labelKey)} value={humanCount(data.metrics!.latest?.[c.name] ?? 0)} sub={delta} spark={vals} />
                      })}
                    </div>
                  ) : (
                    <div className="break-words rounded-card border border-line bg-surface px-3 py-2.5 text-xs text-muted">{t('overview.countersUnavailable', { message: data.metricsError })}</div>
                  ))}

                  <div className="grid gap-3 lg:grid-cols-2">
                    <Section title={t('overview.liveSessions')} subtitle={t('overview.sessionsSubtitle')} flush>
                      <Table
                        rows={sessions}
                        rowKey={(s) => s.session_id}
                        empty={t('overview.sessionsEmpty')}
                        columns={[
                          { key: 'state', title: t('overview.colState'), width: 84, render: (s) => (s.busy ? <StatusChip tone="accent" pulse>{t('overview.busy')}</StatusChip> : <StatusChip>{t('overview.idle')}</StatusChip>) },
                          { key: 'agent', title: t('overview.colAgent'), width: 120, render: (s) => s.agent },
                          { key: 'session', title: t('overview.colSession'), mono: true, render: (s) => <span title={s.session_id}>{s.session_id}</span> },
                          { key: 'parent', title: t('overview.colParent'), width: 96, mono: true, render: (s) => orDash(shortID(s.parent_id)) },
                        ]}
                      />
                    </Section>

                    <div className="flex min-w-0 flex-col gap-3">
                      <Section
                        title={t('overview.channels')}
                        subtitle={t('overview.channelsSubtitle')}
                        action={
                          <Button size="sm" icon={ArrowRight} onClick={() => navigate('/channels')}>
                            {t('common.open')}
                          </Button>
                        }
                      >
                        {channels.length === 0 && (
                          <div className="py-3 text-center text-sm text-muted">{t('overview.channelsEmpty')}</div>
                        )}
                        <div className="flex flex-col">
                          {channels.map((ch) => (
                            <div key={ch.index} className="flex min-h-8 min-w-0 items-center gap-2">
                              <Chip>{ch.type}</Chip>
                              <span className="min-w-0 max-w-[45%] truncate text-base font-semibold">{ch.name}</span>
                              <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">
                                → {orDash(ch.agent)}
                                {ch.path ? ' · ' + ch.path : ''}
                                {ch.media_enabled ? ' · ' + t('overview.media') : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </Section>
                    </div>
                  </div>

                  {data.metrics && <RuntimeMetrics metrics={data.metrics} exclude={PRIMARY_COUNTERS} />}

                  {!isVirtualCell && (
                    <Section
                      title={t('overview.instances')}
                      subtitle={t('overview.instancesSubtitle')}
                      flush
                    >
                      <Table
                        rows={instances}
                        rowKey={(i) => i.owner}
                        empty={t('overview.instancesEmpty')}
                        columns={[
                          { key: 'state', title: t('overview.colState'), width: 130, render: (i) => (i.self ? <StatusChip tone="accent">{t('overview.thisInstance')}</StatusChip> : <StatusChip>{t('overview.peer')}</StatusChip>) },
                          { key: 'owner', title: t('overview.colOwner'), width: 120, mono: true, render: (i) => <span title={i.owner}>{shortID(i.owner)}</span> },
                          { key: 'region', title: t('overview.colRegion'), width: 110, render: (i) => orDash(i.region) },
                          { key: 'zone', title: t('overview.colZone'), width: 100, render: (i) => orDash(i.zone) },
                          { key: 'version', title: t('overview.colVersion'), width: 100, render: (i) => orDash(i.version) },
                          {
                            key: 'epoch',
                            title: t('overview.colEpoch'),
                            mono: true,
                            render: (i) => (
                              <span className={i.config_epoch_differs ? 'text-warning' : undefined}>
                                {i.config_epoch_differs
                                  ? t('overview.epochDiffers', { epoch: orDash(shortID(i.config_epoch)) })
                                  : orDash(shortID(i.config_epoch))}
                              </span>
                            ),
                          },
                          { key: 'seen', title: t('overview.colLastSeen'), width: 110, render: (i) => (now - i.last_seen > 5 ? t('overview.seenAgo', { duration: humanDuration(now - i.last_seen) }) : t('overview.seenNow')) },
                        ]}
                      />
                    </Section>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </AsyncView>
    </Page>
  )
}
