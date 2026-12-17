// Usage: the token ledger's rollup for one UTC day, folded by tenant, agent or
// model. It is the figure quotas and agent budgets are enforced against.
import { Link } from 'react-router-dom'
import { isPathVisible } from '@/nav'
import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, RotateCw } from 'lucide-react'
import { AsyncView, Button, EmptyState, IconButton, Input, Meter, Page, Panel, Segmented, StatTile, Table, type Column } from '@/components/ui'
import { t, useLang } from '@/i18n'
import { useAsync, useScreenActions, useStored } from '@/lib/hooks'
import { downloadText, humanBytes, humanCPUMS, humanCount, humanMBMin, humanUSD, localDate, utcDay } from '@/lib/format'
import { useClient, useSession } from '@/state/session'
import { toast } from '@/state/ui'
import { userTitle } from './users/helpers'
import { COLUMN_TITLE_KEY, GROUP_LABEL_KEY, buildTable, extraTotals, sharePercent, toCSV, type GroupBy, type UsageLine } from './usage/aggregate'

const GROUPS: GroupBy[] = ['tenant', 'agent', 'model', 'slice']

function shiftDay(day: string, days: number): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return utcDay(d)
}

function Share({ line, total }: { line: UsageLine; total: number }) {
  const frac = Math.min(Math.max(line.share, 0), 1)
  return (
    <div className="flex items-center gap-2" title={t('usage.shareTitle', { part: humanCount(line.billable), total: humanCount(total) })}>
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface2">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(frac * 100, line.billable > 0 ? 2 : 0)}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{sharePercent(line.share, total)}</span>
    </div>
  )
}

export default function Usage() {
  const client = useClient()
  const runtime = useSession((s) => s.runtime)
  const lang = useLang()
  const [day, setDay] = useState(() => utcDay())
  const [stored, setGroupBy] = useStored<GroupBy>('sandclave-studio:usage-group', 'tenant')
  const groupBy = GROUPS.includes(stored) ? stored : 'tenant'
  const { data, error, loading, reload } = useAsync((signal) => client.usage(day, signal), [client, day])
  const showPeople = (groupBy === 'tenant' || groupBy === 'slice') && isPathVisible('/users', runtime)
  const people = useAsync(async signal => {
    const directory = await client.users(signal)
    return new Map((directory.users ?? []).map(user => [user.user_id, userTitle(user)]))
  }, [client], { enabled: showPeople })
  useScreenActions({ refresh: () => { reload(); if (showPeople) people.reload() } })

  // The answer on screen must be the picked day's: a previous day's rollup is
  // not shown while the next one loads.
  const current = data && data.day === day ? data : undefined
  const today = utcDay()
  const localToday = localDate(new Date())
  const maxDay = localToday > today ? localToday : today

  const pick = (next: string) => {
    // The ledger has no future; a cleared date input is not a day either.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return
    setDay(next > maxDay ? maxDay : next)
  }

  const rows = current?.rows ?? []
  const extra = useMemo(() => extraTotals(current?.rows ?? []), [current])
  // The no-tenant label is translated text, so the table follows the language.
  const table = useMemo(() => (current ? buildTable(current, groupBy) : { headers: [], lines: [] }), [current, groupBy, lang])
  const total = current?.totals?.billable ?? 0
  const cpuTimeMS = current?.totals?.cpu_time_ms ?? current?.totals?.worker_cpu_ms ?? extra.cpuTimeMS
  const memMBMin = current?.totals?.memory_mb_min ?? extra.memoryMBMin
  const ingressBytes = current?.totals?.sandbox_ingress_bytes ?? extra.ingressBytes
  const egressBytes = current?.totals?.sandbox_egress_bytes ?? extra.egressBytes
  const storageBytes = current?.totals?.storage_bytes ?? 0
  const storageMaxBytes = current?.totals?.storage_max_bytes ?? runtime?.storage?.max_bytes ?? runtime?.cell?.limits?.max_storage_bytes ?? 0
  const perTenantStorageCap = current?.totals?.per_tenant_storage_max_bytes ?? runtime?.storage?.per_tenant_max_bytes ?? 0
  const storageTone =
    storageMaxBytes > 0
      ? storageBytes >= storageMaxBytes
        ? 'danger'
        : storageBytes / storageMaxBytes >= 0.8
          ? 'warning'
          : 'neutral'
      : 'neutral'
  const costMicro = current?.totals?.cost_micro_usd ?? extra.costMicro
  const hasCost = costMicro > 0

  const columns = useMemo<Column<UsageLine>[]>(() => {
    const slice = groupBy === 'slice'
    const labels: Column<UsageLine>[] = table.headers.map((h, i) => ({
      key: 'label' + i,
      title: t(COLUMN_TITLE_KEY[h] ?? h),
      width: slice ? [undefined, 130, 170][i] : undefined,
      // Agent names read as prose; tenant ids and model names are identifiers.
      mono: h !== 'agent',
      render: (l) => {
        const id = l.labels[i]
        const name = h === 'tenant' && showPeople && people.data?.get(id)
        return name ? <Link className="font-sans text-accent hover:underline" title={id} to={'/users/' + encodeURIComponent(id)}>{name}</Link>
          : <span title={id}>{id || '—'}</span>
      },
    }))
    const num = (key: 'input' | 'output' | 'billable' | 'calls', width: number): Column<UsageLine> => ({
      key,
      title: t('usage.col.' + key),
      width,
      align: 'right',
      mono: true,
      render: (l) => <span title={String(l[key])}>{humanCount(l[key])}</span>,
    })
    const cols: Column<UsageLine>[] = [
      ...labels,
      { key: 'share', title: t('usage.col.share'), width: 150, render: (l) => <Share line={l} total={total} /> },
      num('input', 80),
      num('output', 80),
      num('billable', 84),
      {
        key: 'cpu_time_ms',
        title: t('usage.col.cpuMs'),
        width: 84,
        align: 'right',
        mono: true,
        render: (l) => <span title={`${l.cpu_time_ms} ms`}>{humanCPUMS(l.cpu_time_ms)}</span>,
      },
      {
        key: 'memory_mb_min',
        title: t('usage.col.memMbMin'),
        width: 88,
        align: 'right',
        mono: true,
        render: (l) => <span title={`${l.memory_mb_min}`}>{humanMBMin(l.memory_mb_min)}</span>,
      },
      {
        key: 'traffic',
        title: t('usage.col.traffic'),
        width: 96,
        align: 'right',
        mono: true,
        render: (l) => {
          const sum = l.sandbox_ingress_bytes + l.sandbox_egress_bytes
          return (
            <span title={`${humanBytes(l.sandbox_ingress_bytes)} / ${humanBytes(l.sandbox_egress_bytes)}`}>
              {humanBytes(sum)}
            </span>
          )
        },
      },
    ]
    if (groupBy === 'tenant') {
      cols.push({
        key: 'storage_bytes',
        title: t('usage.col.storage'),
        width: 88,
        align: 'right',
        mono: true,
        render: (l) => <span title={String(l.storage_bytes)}>{humanBytes(l.storage_bytes)}</span>,
      })
    }
    if (hasCost) {
      cols.push({
        key: 'cost',
        title: t('usage.col.cost'),
        width: 84,
        align: 'right',
        mono: true,
        render: (l) => <span title={String(l.cost_micro_usd)}>{humanUSD(l.cost_micro_usd)}</span>,
      })
    }
    cols.push(num('calls', 76), {
      key: 'failed',
      title: t('usage.col.failed'),
      width: 76,
      align: 'right',
      mono: true,
      render: (l) => <span className={l.failed > 0 ? 'text-danger' : undefined}>{humanCount(l.failed)}</span>,
    })
    return cols
  }, [table.headers, groupBy, total, hasCost, lang, people.data, showPeople])

  const download = () => {
    const name = `sandclave-usage-${day}-${groupBy === 'slice' ? 'slices' : 'by-' + groupBy}.csv`
    void downloadText(name, toCSV(table, groupBy !== 'slice'), 'text/csv').then(
      (saved) => saved && toast(t('usage.exported', { name: saved }), 'success'),
    )
  }

  return (
    <Page
      title={t('usage.title')}
      subtitle={t('usage.subtitle')}
      meta={
        current ? (
          <span>{t('usage.meta', { day: current.day, slices: rows.length, tenants: current.tenants })}</span>
        ) : null
      }
      actions={
        <>
          <IconButton icon={ChevronLeft} label={t('usage.prevDay')} onClick={() => setDay(shiftDay(day, -1))} />
          <div className="w-[9.5rem] max-w-full">
            <Input type="date" mono aria-label={t('usage.day')} title={t('usage.day')} value={day} max={maxDay} onChange={(e) => pick(e.target.value)} />
          </div>
          <IconButton icon={ChevronRight} label={t('usage.nextDay')} disabled={day >= maxDay} onClick={() => pick(shiftDay(day, 1))} />
          <Button
            onClick={() => {
              if (day === today) reload()
              else setDay(today)
            }}
          >
            {t('usage.today')}
          </Button>
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={() => reload()} />
        </>
      }
    >
      <AsyncView loading={loading || (!!data && !current)} error={error} hasData={!!current} retry={() => reload()} loadingText={t('usage.loading', { day })}>
        {current && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
              <StatTile
                label={t('usage.billable')}
                value={humanCount(total)}
                sub={t('usage.inOut', { input: humanCount(current.totals?.input ?? 0), output: humanCount(current.totals?.output ?? 0) })}
                tone="accent"
              />
              <StatTile
                label={t('usage.cpuTime')}
                value={humanCPUMS(cpuTimeMS)}
                sub={t('usage.callsSub', { calls: humanCount(current.totals?.calls ?? 0), failed: humanCount(extra.failed) })}
              />
              <StatTile
                label={t('usage.memoryTime')}
                value={`${humanMBMin(memMBMin)} MB·min`}
                sub={t('usage.memoryTimeSub')}
              />
              <StatTile
                label={t('usage.sandboxTraffic')}
                value={humanBytes(ingressBytes + egressBytes)}
                sub={t('usage.trafficInOut', { ingress: humanBytes(ingressBytes), egress: humanBytes(egressBytes) })}
              />
              <StatTile
                label={runtime?.cell?.mode === 'virtual' ? t('usage.cellStorage') : t('usage.storage')}
                value={humanBytes(storageBytes)}
                tone={storageTone}
                sub={
                  hasCost
                    ? t('usage.spendInline', { cost: humanUSD(costMicro) })
                    : storageMaxBytes <= 0 && perTenantStorageCap > 0
                      ? t('usage.perTenantCapSub', { cap: humanBytes(perTenantStorageCap) })
                      : t('usage.storageSub')
                }
                footer={storageMaxBytes > 0 ? <Meter used={storageBytes} limit={storageMaxBytes} format={humanBytes} showPercent /> : undefined}
              />
            </div>

            {table.lines.length === 0 ? (
              <EmptyState
                title={t('usage.emptyTitle')}
                guidance={t('usage.emptyGuidance')}
              />
            ) : (
              <>
                <Panel flush className="overflow-hidden">
                  <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                    <Segmented value={groupBy} onChange={setGroupBy} options={GROUPS.map((g) => ({ value: g, label: t(GROUP_LABEL_KEY[g]) }))} />
                    <span className="flex-1" />
                    <span className="font-mono text-xs text-faint">{t('usage.rows', { n: table.lines.length })}</span>
                    <Button size="sm" icon={Download} onClick={download}>
                      {t('usage.downloadCsv')}
                    </Button>
                  </div>
                  <Table rows={table.lines} rowKey={(l) => l.id} columns={columns} />
                </Panel>
                <p className="text-xs leading-snug text-faint">
                  {t('usage.footnote')}
                </p>
              </>
            )}
          </div>
        )}
      </AsyncView>
    </Page>
  )
}
