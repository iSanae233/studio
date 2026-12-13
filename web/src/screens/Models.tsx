// Models: the deployment's LLM endpoints. Edits apply to the running instance
// at once; "Save to config" writes the live set to the config file and
// "Revert to config" throws the live edits away.
import { useState, type ReactNode } from 'react'
import { Pencil, Play, Plus, RotateCw, Save, Trash2, Undo2 } from 'lucide-react'
import type { Model, ModelTest } from '@/api/types'
import { AsyncView, Banner, Button, Chip, Chips, EmptyState, IconButton, Page, Panel, StatusChip } from '@/components/ui'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { useClient, useSession } from '@/state/session'
import { confirm, info, toast, toastError, useUI } from '@/state/ui'
import { t } from '@/i18n'
import { useAlive } from './channels/useAlive'
import { ModelEditor } from './models/ModelEditor'
import { driftSummary, fileOnly, modelState, testFailure } from './models/model'

interface ModelsData {
  models: Model[]
  fileError: string
  /** The deployment tier; a regional fleet applies a hot edit to one instance only. */
  topology: string
  agentCount: number
}

// Fixed and fractional tracks only: every row is its own grid, so a
// content-sized track would stop the columns lining up.
const GRID = 'grid grid-cols-[minmax(11rem,1fr)_minmax(13rem,1.5fr)_minmax(10rem,1.2fr)_minmax(10rem,0.9fr)_minmax(8.5rem,0.8fr)_6.25rem] items-center gap-3'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span className="shrink-0 text-xs font-semibold text-faint">{label}</span>
      <span className="truncate font-mono text-sm text-muted">{children}</span>
    </span>
  )
}

function ModelSettings({ m }: { m: Model }) {
  const tools = m.server_tools ?? []
  const plain = !m.timeout && !(m.retry > 0) && !(m.max_tokens > 0) && !m.thinking && tools.length === 0
  if (plain) return <span className="truncate font-mono text-xs text-faint">{t('models.providerDefaults')}</span>
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {m.timeout && <Fact label={t('models.fact.timeout')}>{m.timeout}</Fact>}
      {m.retry > 0 && <Fact label={t('models.fact.retry')}>{m.retry}</Fact>}
      {m.max_tokens > 0 && <Fact label={t('models.fact.maxTokens')}>{m.max_tokens}</Fact>}
      {m.thinking && <Fact label={t('models.fact.thinking')}>{m.thinking}</Fact>}
      {tools.length > 0 && <Chips items={tools} max={2} />}
    </div>
  )
}

export default function Models() {
  const client = useClient()
  const alive = useAlive()
  const heartbeatTopology = useSession((s) => s.runtime?.topology ?? '')
  const isVirtualCell = useSession((s) => s.runtime?.cell?.mode === 'virtual')
  const [editing, setEditing] = useState<{ existing: Model | null } | null>(null)
  const [testing, setTesting] = useState<ReadonlySet<string>>(new Set())
  const [results, setResults] = useState<Record<string, ModelTest>>({})
  const [busy, setBusy] = useState<'persist' | 'revert' | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  // One write to the model set at a time, so each one's reload shows its own result.
  const writing = busy !== null || deleting !== null

  const { data, error, loading, refreshing, reload } = useAsync<ModelsData>(
    async (signal) => {
      // The topology only decides a warning, so a failed state call must not
      // fail the screen; the heartbeat's last snapshot stands in below.
      const [list, stateSnap] = await Promise.all([
        client.models(signal),
        client.state(signal).catch(() => null),
      ])
      return {
        models: list.models ?? [],
        fileError: list.file_error ?? '',
        topology: stateSnap?.topology ?? '',
        agentCount: stateSnap?.agents?.length ?? -1,
      }
    },
    [client],
  )
  const refresh = () => reload()
  useScreenActions({ refresh })

  const models = data?.models ?? []
  const drift = driftSummary(models)
  const regional = (data?.topology || heartbeatTopology) === 'regional'

  /** Re-reads the list and the catalog the builder's model pickers use. */
  const changed = () => {
    reload()
    void useSession.getState().reloadCatalog()
  }
  /** Drops a test result that no longer describes the model. */
  const forget = (name: string) => setResults((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== name)))

  const test = async (name: string) => {
    if (testing.has(name)) return
    setTesting((s) => new Set(s).add(name))
    try {
      const res = await client.testModel(name)
      if (!alive.current) return
      setResults((r) => ({ ...r, [name]: res }))
      if (res.ok) toast(t('models.testOk', { name, ms: res.latency_ms }), 'success')
      else void info({ title: t('models.testFailedTitle'), message: testFailure(res) })
    } catch (err) {
      if (alive.current) toastError(err)
    } finally {
      if (alive.current) {
        setTesting((s) => {
          const next = new Set(s)
          next.delete(name)
          return next
        })
      }
    }
  }

  const remove = async (m: Model) => {
    if (fileOnly(m)) {
      void info({
        title: t('models.onlyInConfigTitle'),
        message: t('models.onlyInConfigMessage'),
      })
      return
    }
    const message = t(m.in_file ? 'models.removeConfirmInFile' : 'models.removeConfirm', { name: m.name })
    if (!(await confirm({ title: t('models.deleteTitle'), message, confirmLabel: t('common.delete'), danger: true })) || !alive.current) return
    setDeleting(m.name)
    try {
      await client.deleteModel(m.name)
      if (!alive.current) return
      forget(m.name)
      toast(t('models.removed'), 'warning')
      changed()
    } catch (err) {
      if (alive.current) toastError(err)
    } finally {
      if (alive.current) setDeleting(null)
    }
  }

  const persist = async () => {
    if (writing) return
    setBusy('persist')
    try {
      await client.persistModels()
      if (!alive.current) return
      toast(t('models.savedToConfig'), 'success')
      changed()
    } catch (err) {
      if (alive.current) toastError(err)
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const revert = async () => {
    if (writing) return
    const ok = await confirm({
      title: t('models.revertTitle'),
      message: t('models.revertMessage'),
      confirmLabel: t('common.revert'),
      danger: true,
    })
    if (!ok || !alive.current) return
    setBusy('revert')
    try {
      await client.revertModels()
      if (!alive.current) return
      setResults({})
      toast(t('models.reverted'), 'success')
      changed()
    } catch (err) {
      if (alive.current) toastError(err)
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const banners: ReactNode[] = []
  if (data?.fileError) {
    banners.push(
      <Banner key="file" tone="warning">
        {t('models.configReadFailedDetail', { message: data.fileError })}
      </Banner>,
    )
  }
  if (data && models.length > 0 && data.agentCount === 0) {
    banners.push(
      <Banner key="next-agent" tone="accent">
        <span className="flex flex-wrap items-center gap-2">
          <span>{t('models.nextCreateAgent')}</span>
          <Button size="sm" variant="primary" onClick={() => useUI.getState().setNewAgent(true)}>
            {t('models.createAgentAction')}
          </Button>
        </span>
      </Banner>,
    )
  }

  return (
    <Page
      title={t('models.title')}
      subtitle={t('models.subtitle')}
      meta={
        data ? (
          <>
            {!isVirtualCell && <StatusChip tone={drift.count > 0 ? 'warning' : 'success'}>{drift.text}</StatusChip>}
            {!isVirtualCell && data.fileError && <span className="text-warning">{t('models.configReadFailed')}</span>}
            {!isVirtualCell && regional && <span className="text-warning">{t('models.regionalNote')}</span>}
          </>
        ) : null
      }
      banner={banners.length > 0 ? banners : null}
      actions={
        <>
          {data && <span className="font-mono text-xs text-faint">{t('models.count', { n: models.length })}</span>}
          {/* Only drift gives these two something to do. */}
          {!isVirtualCell && drift.count > 0 && (
            <>
              <Button icon={Save} onClick={persist} loading={busy === 'persist'} disabled={writing}>
                {t('models.saveToConfig')}
              </Button>
              <Button icon={Undo2} onClick={revert} loading={busy === 'revert'} disabled={writing}>
                {t('models.revertToConfig')}
              </Button>
            </>
          )}
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={refresh} loading={refreshing} />
          {/* While the list is empty the empty state carries this action. */}
          {models.length > 0 && (
            <Button variant="primary" icon={Plus} onClick={() => setEditing({ existing: null })}>
              {t('models.newModel')}
            </Button>
          )}
        </>
      }
    >
      <AsyncView loading={loading} error={error} hasData={!!data} retry={refresh} loadingText={t('models.loading')}>
        {models.length === 0 ? (
          <EmptyState
            title={t('models.emptyTitle')}
            guidance={t('models.emptyGuidance')}
            actionLabel={t('models.emptyAction')}
            onAction={() => setEditing({ existing: null })}
          />
        ) : (
          <Panel flush className="overflow-x-auto">
            <div className="min-w-[65rem]">
              <div className={`${GRID} border-b border-line px-3 py-1.5 text-xs font-semibold text-faint`}>
                <span className="truncate">{t('models.col.model')}</span>
                <span className="truncate">{t('models.col.endpoint')}</span>
                <span className="truncate">{t('models.col.settings')}</span>
                <span className="truncate">{t('models.col.apiKey')}</span>
                <span className="truncate">{t('models.col.state')}</span>
                <span />
              </div>
              {models.map((m) => {
                const state = modelState(m)
                const result = results[m.name]
                return (
                  <div key={m.name} className={`${GRID} border-b border-line/70 px-3 py-2 last:border-b-0`}>
                    <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                      <span className="truncate text-base font-semibold" title={m.name}>
                        {m.name}
                      </span>
                      <Chip tone="accent">{m.provider}</Chip>
                      {m.shared && <Chip>{t('models.sharedChip')}</Chip>}
                    </div>
                    <div className="min-w-0 overflow-hidden">
                      <div className="truncate font-mono text-xs" title={m.model}>
                        {m.model}
                      </div>
                      <div className="truncate font-mono text-xs text-muted" title={m.base_url}>
                        {m.base_url || <span className="text-faint">{t('models.providerDefault')}</span>}
                      </div>
                    </div>
                    <ModelSettings m={m} />
                    <div className="min-w-0 overflow-hidden">
                      {m.key_source === 'user' ? (
                        <Chip tone="accent">
                          {m.credential ? t('models.key.userCredential', { service: m.credential }) : t('models.keySource.user')}
                        </Chip>
                      ) : m.has_key ? (
                        <Chip tone="success">{m.key_fingerprint ? t('models.key.configuredFingerprint', { fingerprint: m.key_fingerprint }) : t('models.key.configured')}</Chip>
                      ) : (
                        <Chip tone="warning">{t('models.key.notSet')}</Chip>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col items-start gap-1 overflow-hidden">
                      <span title={state.title}>
                        <StatusChip tone={state.tone}>{state.label}</StatusChip>
                      </span>
                      {result && (
                        <Chip tone={result.ok ? 'success' : 'danger'} title={result.ok ? t('models.lastTest') : testFailure(result)}>
                          {result.ok
                            ? t('models.resultOk', { ms: result.latency_ms })
                            : result.class
                              ? t('models.resultFailed', { class: result.class })
                              : t('models.resultFailedUnknown')}
                        </Chip>
                      )}
                    </div>
                    <div className="flex items-center justify-end">
                      <IconButton
                        icon={Play}
                        label={t('models.testNamed', { name: m.name })}
                        loading={testing.has(m.name)}
                        disabled={fileOnly(m)}
                        onClick={() => test(m.name)}
                      />
                      {!m.shared && (
                        <>
                          <IconButton icon={Pencil} label={t('models.editNamed', { name: m.name })} onClick={() => setEditing({ existing: m })} />
                          <IconButton icon={Trash2} label={t('models.deleteNamed', { name: m.name })} tone="danger" loading={deleting === m.name} disabled={writing} onClick={() => remove(m)} />
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </Panel>
        )}
      </AsyncView>
      {editing && (
        <ModelEditor
          // A fresh form per model: reopening never shows the last one's text.
          key={editing.existing?.name ?? ''}
          existing={editing.existing}
          autoPersist={!regional && !isVirtualCell}
          onClose={() => setEditing(null)}
          onSaved={(name, persisted, persistErr) => {
            setEditing(null)
            forget(name)
            toast(
              isVirtualCell
                ? t('models.savedCell', { name })
                : persisted
                  ? t('models.savedPersisted', { name })
                  : persistErr
                    ? t('models.persistErrorDetail', { name, message: persistErr })
                    : (regional ? t('models.appliedRegional', { name }) : t('models.applied', { name })),
              isVirtualCell || persisted ? 'success' : 'warning',
            )
            changed()
          }}
        />
      )}
    </Page>
  )
}
