// Overview: what this runtime is doing right now. Refreshes every five
// seconds while open.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Circle, FileCode2, FlaskConical, Pencil, RotateCcw, RotateCw, Sparkles } from 'lucide-react'
import type { Metrics, State, StateAgent, StateChannel } from '@/api/types'
import { errorMessage } from '@/api/client'
import { AsyncView, Banner, Button, Chip, IconButton, Meter, Page, Section, StatTile, StatusChip, Table } from '@/components/ui'
import { useAlive, useAsync, useScreenActions } from '@/lib/hooks'
import { humanBytes, humanCount, humanDuration, orDash, shortID } from '@/lib/format'
import { canRestartRuntime, requestRuntimeRestart } from '@/lib/restartRuntime'
import { t, useLang } from '@/i18n'
import { projectLoopPath } from '@/nav'
import { useClient, useSession } from '@/state/session'
import { toastError, useUI } from '@/state/ui'

const COUNTERS = [
  { name: 'sandclave_llm_calls', labelKey: 'overview.counterLlmCalls' },
  { name: 'sandclave_llm_tokens', labelKey: 'overview.counterLlmTokens' },
  { name: 'sandclave_ingress_total', labelKey: 'overview.counterIngress' },
  { name: 'sandclave_safety_drops', labelKey: 'overview.counterSafetyDrops' },
]

interface OverviewData {
  state: State
  modelsCount: number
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
  const navigate = useNavigate()
  const { data, error, loading, reload } = useAsync<OverviewData>(
    async (signal) => {
      const [state, modelsCount] = await Promise.all([
        client.state(signal),
        client.models(signal).then(
          (r) => r.models?.length ?? 0,
          () => 0,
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
    if (data.modelsCount > 0 && agents.length > 0 && channels.length === 0) {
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
      const loop =
        tpl?.loop ||
        `// af-prelude-version: ${cat.prelude_version || 2}\nfunction loop(): void {\n  while (true) {\n    const m = session.inbox();\n    if (!m || !m.text) continue;\n    const res = llm.chat([{ role: 'user', content: String(m.text) }]);\n    session.send(res.text || '');\n  }\n}\n`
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
      meta={meta}
      banner={data && error ? <Banner tone="warning">{t('overview.refreshFailed', { message: errorMessage(error) })}</Banner> : null}
      actions={
        <>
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
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={() => reload()} />
        </>
      }
    >
      <AsyncView loading={loading} error={error} hasData={!!data} retry={() => reload()} loadingText={t('overview.loading')}>
        {st && (
          <div className="flex flex-col gap-3">
            {(data.modelsCount === 0 || agents.length === 0 || channels.length === 0) && (
              <Banner tone="accent">
                <div className="flex flex-col gap-2">
                  <div className="font-semibold">{t('overview.onboardTitle')}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant={data.modelsCount === 0 ? 'primary' : 'default'}
                      icon={data.modelsCount > 0 ? CheckCircle2 : Circle}
                      onClick={() => navigate('/configuration/models')}
                    >
                      {t('overview.onboardStepModel')}
                    </Button>
                    {isVirtualCell && data.modelsCount > 0 && agents.length === 0 ? (
                      <>
                        <Button size="sm" variant="primary" icon={Sparkles} loading={creatingStarter} onClick={() => void createStarterAgent()}>
                          {t('overview.onboardCreateStarter')}
                        </Button>
                        <Button size="sm" icon={Circle} onClick={() => useUI.getState().setNewAgent(true)}>
                          {t('overview.onboardStepAgent')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant={data.modelsCount > 0 && agents.length === 0 ? 'primary' : 'default'}
                        icon={agents.length > 0 ? CheckCircle2 : Circle}
                        onClick={() => useUI.getState().setNewAgent(true)}
                      >
                        {t('overview.onboardStepAgent')}
                      </Button>
                    )}
                    {isVirtualCell && tgManagedEnabled && agents.length > 0 && channels.length === 0 ? (
                      <>
                        <Button size="sm" variant="primary" icon={Sparkles} onClick={() => navigate('/channels?new=managed')}>
                          {t('overview.onboardCreateTelegramBot')}
                        </Button>
                        <Button size="sm" onClick={() => navigate('/playground')}>
                          {t('nav.playground')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant={data.modelsCount > 0 && agents.length > 0 && channels.length === 0 ? 'primary' : 'default'}
                          icon={channels.length > 0 ? CheckCircle2 : Circle}
                          onClick={() => navigate(agents.length > 0 ? '/playground' : '/channels')}
                        >
                          {t('overview.onboardStepRun')}
                        </Button>
                        {agents.length > 0 && channels.length === 0 && (
                          <Button size="sm" onClick={() => navigate('/channels')}>
                            {t('nav.channels')}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </Banner>
            )}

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
                  title={t('overview.agents')}
                  subtitle={t('overview.agentsSubtitle')}
                  action={
                    <Button size="sm" icon={ArrowRight} onClick={() => navigate('/projects')}>
                      {t('common.open')}
                    </Button>
                  }
                >
                  {agents.length === 0 && <div className="py-3 text-center text-sm text-muted">{t('overview.agentsEmpty')}</div>}
                  <div className="flex flex-col">
                    {agents.map((ag) => (
                      <div key={ag.name} className="flex min-h-8 min-w-0 items-center gap-2">
                        <span className="truncate text-base font-semibold">{ag.name}</span>
                        {ag.model && <Chip tone="accent" className="shrink">{ag.model}</Chip>}
                        {ag.persistent && <Chip tone="success">{t('overview.daemon')}</Chip>}
                        <span className="flex-1" />
                        <span className="flex shrink-0 items-center">
                          <IconButton icon={FileCode2} label={t('overview.editLoop', { name: ag.name })} size="sm" onClick={() => navigate(projectLoopPath(undefined, ag.name))} />
                          <IconButton icon={FlaskConical} label={t('overview.chatWith', { name: ag.name })} size="sm" onClick={() => navigate('/playground?agent=' + encodeURIComponent(ag.name))} />
                          <IconButton icon={Pencil} label={t('overview.editAgent', { name: ag.name })} size="sm" onClick={() => navigate('/agents/' + encodeURIComponent(ag.name))} />
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>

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

            {data.metrics && (() => {
              const primary = new Set(COUNTERS.map((c) => c.name))
              const extraNames = Object.keys(data.metrics.series ?? {})
                .filter((name) => !primary.has(name))
                .sort()
              if (extraNames.length === 0) return null
              return (
                <Section title={t('overview.extraMetrics')} subtitle={t('overview.extraMetricsSubtitle', { n: extraNames.length })}>
                  <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3 xl:grid-cols-4">
                    {extraNames.map((name) => {
                      const vals = (data.metrics!.series?.[name] ?? []).map((p) => p.v)
                      const raw = vals.length > 1 ? vals[vals.length - 1] - vals[0] : null
                      const delta =
                        raw !== null
                          ? t('overview.counterDelta', {
                              delta: (raw > 0 ? '+' : raw < 0 ? '-' : '') + humanCount(Math.abs(raw)),
                            })
                          : undefined
                      return (
                        <StatTile
                          key={name}
                          label={name.replace(/^sandclave_/, '').replace(/_/g, ' ')}
                          value={humanCount(data.metrics!.latest?.[name] ?? 0)}
                          sub={delta}
                          spark={vals}
                        />
                      )
                    })}
                  </div>
                </Section>
              )
            })()}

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
        )}
      </AsyncView>
    </Page>
  )
}
