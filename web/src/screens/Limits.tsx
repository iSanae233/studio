// Limits & Presets: one unified overview of virtual-cell quotas, named preset
// profiles across the deployment, host runtime/sandbox limits, and per-user
// daily token caps.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, FileCog, Gauge, RotateCw } from 'lucide-react'
import { errorMessage } from '@/api/client'
import type { ConfigFile, State, UserList, UserRow } from '@/api/types'
import { Button, Chip, Chips, IconButton, Meter, Page, Panel, Section, StatTile, Table, type Column } from '@/components/ui'
import { t } from '@/i18n'
import { humanBytes, humanCPUMS, humanCount, humanMBMin, humanUSD } from '@/lib/format'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { isPathVisible } from '@/nav'
import { useCatalog, useClient, useSession } from '@/state/session'
import { prompt, toast, toastError } from '@/state/ui'

interface LimitsData {
  state: State | null
  config: ConfigFile | null
  users: UserList | null
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function formatLimitNum(n: number | undefined, formatter: (v: number) => string): string {
  if (n === undefined || n === null || n <= 0) return t('limits.unlimited')
  return formatter(n)
}

function summarizeObjectEntries(obj: Record<string, unknown>): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = []
  for (const k of Object.keys(obj).sort()) {
    const v = obj[k]
    if (v === null || v === undefined || v === '') continue
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out.push({ key: k, value: String(v) })
    } else if (Array.isArray(v)) {
      if (v.length > 0 && v.every((x) => typeof x === 'string' || typeof x === 'number')) {
        out.push({ key: k, value: v.join(', ') })
      }
    } else if (typeof v === 'object') {
      const nested = v as Record<string, unknown>
      const flat = Object.entries(nested)
        .filter(([, nv]) => typeof nv === 'string' || typeof nv === 'number' || typeof nv === 'boolean')
        .map(([nk, nv]) => `${nk}=${String(nv)}`)
      if (flat.length > 0) out.push({ key: k, value: flat.join(', ') })
    }
  }
  return out
}

export default function Limits() {
  const client = useClient()
  const navigate = useNavigate()
  const runtime = useSession((s) => s.runtime)
  const catalog = useCatalog()
  const isVirtualCell = runtime?.cell?.mode === 'virtual'
  const canViewYaml = isPathVisible('/configuration/yaml', runtime)
  const canViewUsers = isPathVisible('/access/users', runtime)
  const [updatingUser, setUpdatingUser] = useState('')

  const { data, refreshing, reload } = useAsync<LimitsData>(
    async (signal) => {
      const [state, config, users] = await Promise.all([
        client.state(signal).catch(() => null),
        !isVirtualCell && canViewYaml ? client.config(signal).catch(() => null) : Promise.resolve(null),
        !isVirtualCell && canViewUsers ? client.users(signal).catch(() => null) : Promise.resolve(null),
      ])
      return { state, config, users }
    },
    [client, isVirtualCell, canViewYaml, canViewUsers],
  )

  useScreenActions({ refresh: () => reload() })

  const runtimeLimitGroups = useMemo(() => {
    const view = asRecord(data?.config?.view) ?? {}
    const rt = asRecord(view.runtime)
    const keys = ['sandbox', 'quotas', 'usage', 'scheduler', 'sessions', 'limits', 'files', 'http', 'cluster']
    const groups: { name: string; entries: { key: string; value: string }[] }[] = []
    if (catalog.runtime_limits) {
      groups.push({
        name: t('limits.effective'),
        entries: Object.entries(catalog.runtime_limits).map(([key, setting]) => ({
          key: key.replace(/^runtime\./, ''),
          value: [
            key === 'runtime.sessions.idle_unload'
              ? setting.value === '0s' ? t('limits.off') : String(setting.value).replace(/(m)0s$/, '$1')
              : setting.value === 0 ? t('limits.unlimited') : [setting.value, setting.unit].filter(Boolean).join(' '),
            '(' + (setting.source === 'default' ? t('limits.fromDefault') :
              setting.source === 'configured' ? t('limits.fromConfig') : t('limits.resolved')) + ')',
          ].join(' '),
        })),
      })
    }
    if (rt) {
      for (const k of keys) {
        const block = asRecord(rt[k])
        if (!block) continue
        const entries = summarizeObjectEntries(block)
        if (entries.length > 0) groups.push({ name: `runtime.${k}`, entries })
      }
    }
    for (const topKey of ['files', 'usage']) {
      const block = asRecord(view[topKey])
      if (!block) continue
      const entries = summarizeObjectEntries(block)
      if (entries.length > 0) groups.push({ name: topKey, entries })
    }
    return groups
  }, [data?.config?.view, catalog.runtime_limits])

  const presetRows = useMemo(
    () => [
      {
        id: 'models',
        label: t('limits.models'),
        items: catalog.models ?? [],
        managePath: '/configuration/models',
      },
      {
        id: 'memory',
        label: t('limits.memoryProfiles'),
        items: catalog.memory_profiles ?? [],
        managePath: '/configuration/memory',
      },
      {
        id: 'safety',
        label: t('limits.safetyProfiles'),
        items: catalog.safety_profiles ?? [],
        managePath: '/configuration/safety',
      },
      {
        id: 'net',
        label: t('limits.netProfiles'),
        items: catalog.net_profiles ?? [],
        managePath: canViewYaml ? '/configuration/yaml' : '',
      },
      {
        id: 'shell',
        label: t('limits.shellProfiles'),
        items: catalog.shell_profiles ?? [],
        managePath: canViewYaml ? '/configuration/yaml' : '',
      },
      {
        id: 'ssh',
        label: t('limits.sshProfiles'),
        items: catalog.ssh_profiles ?? [],
        managePath: canViewYaml ? '/configuration/yaml' : '',
      },
      {
        id: 'envs',
        label: t('limits.environments'),
        items: catalog.environments ?? [],
        managePath: canViewYaml ? '/configuration/yaml' : '',
      },
      {
        id: 'caps',
        label: t('limits.defaultCaps'),
        items: catalog.default_capabilities ?? [],
        managePath: '',
      },
      {
        id: 'tools',
        label: t('limits.tools'),
        items: catalog.tools ?? [],
        managePath: '',
      },
    ],
    [catalog, canViewYaml],
  )

  const editUserLimit = async (u: UserRow) => {
    const val = await prompt({
      title: t('users.limit.title'),
      subtitle: t('users.limit.subtitle'),
      label: t('users.limit.label'),
      placeholder: t('users.limit.placeholder'),
      initial: u.tokens_per_day > 0 ? String(u.tokens_per_day) : '',
      okLabel: t('users.limit.ok'),
      validate: (s) => {
        if (s.trim() === '') return null
        const clean = s.trim().replace(/_/g, '')
        if (!/^\d+$/.test(clean)) return t('users.limit.invalid')
        const n = Number(clean)
        return Number.isSafeInteger(n) && n >= 0 ? null : t('users.limit.invalid')
      },
    })
    if (val === null) return
    const clean = val.trim().replace(/_/g, '')
    const n = clean === '' ? 0 : Number(clean)
    setUpdatingUser(u.user_id)
    try {
      await client.setUserLimit(u.user_id, n)
      toast(t('users.limit.updated'), 'success')
      reload(true)
    } catch (err) {
      toastError(err)
    } finally {
      setUpdatingUser('')
    }
  }

  const userColumns: Column<UserRow>[] = [
    {
      key: 'user',
      title: t('limits.colUser'),
      render: (u) => (
        <button
          type="button"
          onClick={() => navigate('/access/users/' + encodeURIComponent(u.user_id))}
          className="flex w-full min-w-0 max-w-full flex-col text-left hover:text-accent"
        >
          <span className="truncate font-medium text-text" title={u.display_name || u.email || u.user_id}>{u.display_name || u.email || u.user_id}</span>
          <span className="truncate font-mono text-xs text-faint" title={u.user_id}>{u.user_id}</span>
        </button>
      ),
    },
    {
      key: 'used',
      title: t('limits.colUsed'),
      width: 120,
      align: 'right',
      mono: true,
      render: (u) => humanCount(u.quota?.used ?? 0),
    },
    {
      key: 'limit',
      title: t('limits.colLimit'),
      width: 140,
      align: 'right',
      mono: true,
      render: (u) => (u.tokens_per_day > 0 ? humanCount(u.tokens_per_day) : t('limits.unlimited')),
    },
    {
      key: 'meter',
      title: t('limits.colMeter'),
      width: 180,
      render: (u) => <Meter used={u.quota?.used ?? 0} limit={u.quota?.limit ?? u.tokens_per_day ?? 0} />,
    },
    {
      key: 'actions',
      title: '',
      width: 140,
      align: 'right',
      render: (u) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            size="sm"
            icon={Gauge}
            loading={updatingUser === u.user_id}
            disabled={updatingUser !== ''}
            onClick={() => void editUserLimit(u)}
          >
            {t('limits.editLimit')}
          </Button>
          <IconButton
            icon={ArrowRight}
            label={t('limits.openUser')}
            onClick={() => navigate('/access/users/' + encodeURIComponent(u.user_id))}
          />
        </div>
      ),
    },
  ]

  const liveRuntime = data?.state ?? runtime
  const cell = liveRuntime?.cell
  const cellLimits = cell?.limits
  const storage = liveRuntime?.storage ?? (cell ? { used_bytes: cell.usage?.storage_bytes ?? 0, max_bytes: cell.limits?.max_storage_bytes ?? 0, scope: 'cell' as const } : undefined)
  const cellStorageCap = storage?.max_bytes ?? cellLimits?.max_storage_bytes ?? 0
  const cellStorageUsed = storage?.used_bytes ?? cell?.usage?.storage_bytes ?? 0
  const storageTone = (used: number, cap: number) =>
    cap > 0 ? (used >= cap ? 'danger' : used / cap >= 0.8 ? 'warning' : 'neutral') : 'neutral'
  const userRows = data?.users?.users ?? []

  return (
    <Page
      title={t('limits.title')}
      subtitle={t('limits.subtitle')}
      actions={
        <>
          {canViewYaml && (
            <Button size="sm" icon={FileCog} onClick={() => navigate('/configuration/yaml')}>
              {t('limits.editYaml')}
            </Button>
          )}
          <IconButton icon={RotateCw} label={t('common.refresh')} loading={refreshing} onClick={() => reload(true)} />
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {isVirtualCell && cellLimits && (
          <Section title={t('limits.cellSection')} subtitle={t('limits.cellSubtitle')}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
              <StatTile label={t('limits.agents')} value={formatLimitNum(cellLimits.max_agents, humanCount)} />
              <StatTile label={t('limits.channels')} value={formatLimitNum(cellLimits.max_channels, humanCount)} />
              <StatTile label={t('limits.sessions')} value={formatLimitNum(cellLimits.max_sessions, humanCount)} />
              <StatTile
                label={t('limits.storage')}
                value={formatLimitNum(cellStorageCap, humanBytes)}
                tone={storageTone(cellStorageUsed, cellStorageCap)}
                footer={<Meter used={cellStorageUsed} limit={cellStorageCap} format={humanBytes} showPercent />}
              />
              <StatTile label={t('limits.dailySpend')} value={formatLimitNum(cellLimits.daily_micro_usd_cap, humanUSD)} />
              <StatTile label={t('limits.dailyCpu')} value={formatLimitNum(cellLimits.daily_cpu_time_ms_cap, humanCPUMS)} />
              <StatTile label={t('limits.dailyMem')} value={formatLimitNum(cellLimits.daily_memory_mb_min_cap, (v) => `${humanMBMin(v)} MB·min`)} />
              <StatTile label={t('limits.maxMem')} value={formatLimitNum(cellLimits.max_memory_bytes, humanBytes)} />
              <StatTile label={t('limits.taskMem')} value={formatLimitNum(cellLimits.max_task_memory_bytes, humanBytes)} />
              <StatTile label={t('limits.dailyBandwidth')} value={formatLimitNum(cellLimits.daily_bandwidth_bytes_cap, humanBytes)} />
            </div>
          </Section>
        )}

        {!isVirtualCell && storage && (
          <Section title={t('limits.storageSection')} subtitle={t('limits.storageSubtitle')}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <StatTile
                label={t('limits.instanceStorage')}
                value={humanBytes(storage.used_bytes)}
                tone={storageTone(storage.used_bytes, storage.max_bytes)}
                sub={storage.max_bytes <= 0 ? t('limits.storageInstanceHint') : undefined}
                footer={<Meter used={storage.used_bytes} limit={storage.max_bytes} format={humanBytes} showPercent />}
              />
              <StatTile
                label={t('limits.perTenantStorage')}
                value={formatLimitNum(storage.per_tenant_max_bytes, humanBytes)}
                sub="files.max_tenant_bytes"
              />
            </div>
          </Section>
        )}

        <Section title={t('limits.presetsSection')} subtitle={t('limits.presetsSubtitle')} flush>
          <div className="divide-y divide-line/70">
            {presetRows.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <span className="w-40 min-w-0 shrink-0 truncate text-xs font-semibold text-muted" title={row.label}>{row.label}</span>
                <div className="min-w-0 flex-1">
                  {row.items.length === 0 ? (
                    <span className="font-mono text-xs text-faint">{t('limits.emptyNone')}</span>
                  ) : (
                    <Chips items={row.items} tone="accent" max={10} />
                  )}
                </div>
                {row.managePath && (
                  <Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => navigate(row.managePath)}>
                    {t('limits.manage')}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Section>

        {!isVirtualCell && canViewYaml && (
          <Section
            title={t('limits.runtimeSection')}
            subtitle={t('limits.runtimeSubtitle')}
            action={
              <Button size="sm" icon={FileCog} onClick={() => navigate('/configuration/yaml')}>
                {t('limits.editYaml')}
              </Button>
            }
          >
            {runtimeLimitGroups.length === 0 ? (
              <p className="text-xs text-muted">{t('limits.noRuntimeLimits')}</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {runtimeLimitGroups.map((g) => (
                  <Panel key={g.name} className="flex flex-col gap-1.5">
                    <div className="truncate font-mono text-xs font-semibold text-accent" title={g.name}>{g.name}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {g.entries.map((e) => (
                        <Chip key={e.key} title={`${e.key}: ${e.value}`}>
                          <span className="text-faint">{e.key}:</span> {e.value}
                        </Chip>
                      ))}
                    </div>
                  </Panel>
                ))}
              </div>
            )}
          </Section>
        )}

        {!isVirtualCell && canViewUsers && userRows.length > 0 && (
          <Section title={t('limits.usersSection')} subtitle={t('limits.usersSubtitle')} flush>
            <Table columns={userColumns} rows={userRows} rowKey={(u) => u.user_id} />
          </Section>
        )}
      </div>
    </Page>
  )
}
