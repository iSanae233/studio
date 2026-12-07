// The Usage screen's arithmetic, ported from the desktop Studio
// (internal/ui/usage.go): totals the tiles show, and the ledger rows folded by
// tenant, agent or model.
import { billable, type UsageDay, type UsageRow } from '@/api/types'
import { t } from '@/i18n'

export type GroupBy = 'tenant' | 'agent' | 'model' | 'slice'

export const GROUP_LABEL_KEY: Record<GroupBy, string> = {
  tenant: 'usage.groupTenant',
  agent: 'usage.groupAgent',
  model: 'usage.groupModel',
  slice: 'usage.groupSlice',
}

/** What a leading column (a header of buildTable) is titled on screen. */
export const COLUMN_TITLE_KEY: Record<string, string> = {
  tenant: 'usage.col.tenant',
  agent: 'usage.col.agent',
  model: 'usage.col.model',
}

/** One table row: a group of ledger rows, or a single (tenant, agent, model) slice. */
export interface UsageLine {
  id: string
  /** One label per leading column: the group key, or tenant / agent / model. */
  labels: string[]
  input: number
  output: number
  billable: number
  calls: number
  failed: number
  cost_micro_usd: number
  worker_cpu_ms: number
  cpu_time_ms: number
  memory_mb_ms: number
  memory_mb_min: number
  sandbox_ingress_bytes: number
  sandbox_egress_bytes: number
  storage_bytes: number
  /** How many ledger rows were folded into this line. */
  slices: number
  /** This line's part of the day's billable tokens, 0..1. */
  share: number
}

export interface UsageTable {
  /** The leading label columns: tenant, agent or model (also the CSV header). */
  headers: string[]
  lines: UsageLine[]
}

/** The day's figures the rollup's own totals leave out. */
export function extraTotals(rows: UsageRow[]): {
  cached: number
  reasoning: number
  failed: number
  costMicro: number
  workerCPUMS: number
  cpuTimeMS: number
  memoryMBMS: number
  memoryMBMin: number
  ingressBytes: number
  egressBytes: number
} {
  let cached = 0
  let reasoning = 0
  let failed = 0
  let costMicro = 0
  let workerCPUMS = 0
  let cpuTimeMS = 0
  let memoryMBMS = 0
  let ingressBytes = 0
  let egressBytes = 0
  for (const r of rows) {
    cached += r.cached || 0
    reasoning += r.reasoning || 0
    failed += r.failed || 0
    costMicro += r.cost_micro_usd || 0
    const cpu = (r.cpu_time_ms ?? r.worker_cpu_ms) || 0
    workerCPUMS += r.worker_cpu_ms || cpu
    cpuTimeMS += cpu
    memoryMBMS += r.memory_mb_ms || 0
    ingressBytes += r.sandbox_ingress_bytes || 0
    egressBytes += r.sandbox_egress_bytes || 0
  }
  return {
    cached,
    reasoning,
    failed,
    costMicro,
    workerCPUMS,
    cpuTimeMS,
    memoryMBMS,
    memoryMBMin: Math.round((memoryMBMS / 60000) * 10000) / 10000,
    ingressBytes,
    egressBytes,
  }
}

// Calls made outside any tenant (operator chat, daemons) carry an empty id.
export function tenantLabel(id: string): string {
  return id === '' || id == null ? t('usage.noTenant') : id
}

// Largest spender first (billable tokens, then active sandbox compute/traffic, then label).
function byBillable(a: UsageLine, b: UsageLine): number {
  if (a.billable !== b.billable) return b.billable - a.billable
  if (a.cpu_time_ms !== b.cpu_time_ms) return b.cpu_time_ms - a.cpu_time_ms
  const bwA = a.sandbox_ingress_bytes + a.sandbox_egress_bytes
  const bwB = b.sandbox_ingress_bytes + b.sandbox_egress_bytes
  if (bwA !== bwB) return bwB - bwA
  if (a.storage_bytes !== b.storage_bytes) return b.storage_bytes - a.storage_bytes
  const x = a.labels.join('\u0000')
  const y = b.labels.join('\u0000')
  return x < y ? -1 : x > y ? 1 : 0
}

function mbMinFromMBMS(mbMS: number): number {
  if (!mbMS || mbMS <= 0) return 0
  return Math.round((mbMS / 60000) * 10000) / 10000
}

export function buildTable(day: UsageDay, groupBy: GroupBy): UsageTable {
  const rows = day.rows ?? []
  const total = day.totals?.billable ?? 0
  const share = (n: number) => (total > 0 ? n / total : 0)
  const storageMap = day.tenant_storage ?? {}

  if (groupBy === 'slice') {
    const lines = rows.map<UsageLine>((r, i) => {
      const cpu = (r.cpu_time_ms ?? r.worker_cpu_ms) || 0
      const memMS = r.memory_mb_ms || 0
      return {
        id: String(i),
        labels: [tenantLabel(r.user_id), r.agent ?? '', r.model ?? ''],
        input: r.input || 0,
        output: r.output || 0,
        billable: billable(r),
        calls: r.calls || 0,
        failed: r.failed || 0,
        cost_micro_usd: r.cost_micro_usd || 0,
        worker_cpu_ms: r.worker_cpu_ms || cpu,
        cpu_time_ms: cpu,
        memory_mb_ms: memMS,
        memory_mb_min: r.memory_mb_min ?? mbMinFromMBMS(memMS),
        sandbox_ingress_bytes: r.sandbox_ingress_bytes || 0,
        sandbox_egress_bytes: r.sandbox_egress_bytes || 0,
        storage_bytes: r.user_id ? storageMap[r.user_id] || 0 : 0,
        slices: 1,
        share: share(billable(r)),
      }
    })
    return { headers: ['tenant', 'agent', 'model'], lines: lines.sort(byBillable) }
  }

  const keyOf = (r: UsageRow): string =>
    groupBy === 'agent' ? (r.agent ?? '') : groupBy === 'model' ? (r.model ?? '') : tenantLabel(r.user_id)
  const groups = new Map<string, UsageLine>()
  for (const r of rows) {
    const k = keyOf(r)
    let g = groups.get(k)
    if (!g) {
      g = {
        id: k,
        labels: [k],
        input: 0,
        output: 0,
        billable: 0,
        calls: 0,
        failed: 0,
        cost_micro_usd: 0,
        worker_cpu_ms: 0,
        cpu_time_ms: 0,
        memory_mb_ms: 0,
        memory_mb_min: 0,
        sandbox_ingress_bytes: 0,
        sandbox_egress_bytes: 0,
        storage_bytes: groupBy === 'tenant' && r.user_id ? storageMap[r.user_id] || 0 : 0,
        slices: 0,
        share: 0,
      }
      groups.set(k, g)
    }
    const cpu = (r.cpu_time_ms ?? r.worker_cpu_ms) || 0
    g.input += r.input || 0
    g.output += r.output || 0
    g.calls += r.calls || 0
    g.failed += r.failed || 0
    g.cost_micro_usd += r.cost_micro_usd || 0
    g.worker_cpu_ms += r.worker_cpu_ms || cpu
    g.cpu_time_ms += cpu
    g.memory_mb_ms += r.memory_mb_ms || 0
    g.sandbox_ingress_bytes += r.sandbox_ingress_bytes || 0
    g.sandbox_egress_bytes += r.sandbox_egress_bytes || 0
    g.slices++
  }
  if (groupBy === 'tenant') {
    for (const [uid, bytes] of Object.entries(storageMap)) {
      if (!(bytes > 0)) continue
      const k = tenantLabel(uid)
      if (!groups.has(k)) {
        groups.set(k, {
          id: k,
          labels: [k],
          input: 0,
          output: 0,
          billable: 0,
          calls: 0,
          failed: 0,
          cost_micro_usd: 0,
          worker_cpu_ms: 0,
          cpu_time_ms: 0,
          memory_mb_ms: 0,
          memory_mb_min: 0,
          sandbox_ingress_bytes: 0,
          sandbox_egress_bytes: 0,
          storage_bytes: bytes,
          slices: 0,
          share: 0,
        })
      }
    }
  }
  const lines = [...groups.values()]
  for (const g of lines) {
    g.billable = g.input + g.output
    g.share = share(g.billable)
    g.memory_mb_min = mbMinFromMBMS(g.memory_mb_ms)
  }
  return { headers: [groupBy], lines: lines.sort(byBillable) }
}

export function sharePercent(share: number, total: number): string {
  if (total <= 0) return '—'
  const pct = share * 100
  if (pct > 0 && pct < 0.1) return '<0.1%'
  return (pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)) + '%'
}

function csvCell(v: string | number): string {
  const raw = String(v)
  const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** The visible rows as CSV, with exact native physical quantities. */
export function toCSV(table: UsageTable, grouped: boolean): string {
  const head = [
    ...table.headers,
    ...(grouped ? ['slices'] : []),
    'share_pct',
    'input',
    'output',
    'billable',
    'cpu_time_ms',
    'memory_mb_min',
    'sandbox_ingress_bytes',
    'sandbox_egress_bytes',
    'storage_bytes',
    'calls',
    'failed',
    'cost_usd',
  ]
  const out = [head.map(csvCell).join(',')]
  for (const l of table.lines) {
    const cells: (string | number)[] = [...l.labels]
    if (grouped) cells.push(l.slices)
    cells.push(
      (l.share * 100).toFixed(2),
      l.input,
      l.output,
      l.billable,
      l.cpu_time_ms,
      l.memory_mb_min,
      l.sandbox_ingress_bytes,
      l.sandbox_egress_bytes,
      l.storage_bytes,
      l.calls,
      l.failed,
      (l.cost_micro_usd / 1_000_000).toFixed(6),
    )
    out.push(cells.map(csvCell).join(','))
  }
  return out.join('\r\n') + '\r\n'
}
