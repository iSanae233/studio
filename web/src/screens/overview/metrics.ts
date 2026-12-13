import type { Metrics } from '@/api/types'
import type { Tone } from '@/components/ui'
import { hasMessage, t } from '@/i18n'
import { humanBytes, humanCount } from '@/lib/format'

export type MetricGroupId =
  | 'messaging'
  | 'sessions'
  | 'shell'
  | 'llm'
  | 'safety'
  | 'security'
  | 'identity'
  | 'files'
  | 'studio'
  | 'other'

export type MetricSort = 'group' | 'value' | 'name'

export const METRIC_GROUP_ORDER: readonly MetricGroupId[] = [
  'messaging',
  'sessions',
  'shell',
  'llm',
  'safety',
  'security',
  'identity',
  'files',
  'studio',
  'other',
]

const GROUP_RANK = new Map<MetricGroupId, number>(METRIC_GROUP_ORDER.map((id, i) => [id, i]))

export interface MetricDef {
  group: MetricGroupId
  order: number
  format?: 'bytes'
  warnOnPositive?: boolean
}

export const METRIC_DEFS: Record<string, MetricDef> = {
  // Messaging & channels
  sandclave_ingress_total: { group: 'messaging', order: 1 },
  sandclave_egress_total: { group: 'messaging', order: 2 },
  sandclave_ingress_dropped: { group: 'messaging', order: 3, warnOnPositive: true },
  sandclave_egress_failed: { group: 'messaging', order: 4, warnOnPositive: true },
  sandclave_channel_errors: { group: 'messaging', order: 5, warnOnPositive: true },
  sandclave_mailbox_full_drops: { group: 'messaging', order: 6, warnOnPositive: true },
  sandclave_media_ingested: { group: 'messaging', order: 7 },
  sandclave_media_bytes: { group: 'messaging', order: 8, format: 'bytes' },
  sandclave_media_unsupported: { group: 'messaging', order: 9, warnOnPositive: true },

  // Sessions & agents
  sandclave_sessions_active: { group: 'sessions', order: 1 },
  sandclave_ephemeral_sessions: { group: 'sessions', order: 2 },
  sandclave_sessions_unloaded: { group: 'sessions', order: 3 },
  sandclave_ephemeral_cap_drops: { group: 'sessions', order: 4, warnOnPositive: true },
  sandclave_session_cap_drops: { group: 'sessions', order: 5, warnOnPositive: true },
  sandclave_session_tenant_mismatch: { group: 'sessions', order: 6, warnOnPositive: true },
  sandclave_children_spawned: { group: 'sessions', order: 7 },
  sandclave_children_died: { group: 'sessions', order: 8 },
  sandclave_trigger_fires: { group: 'sessions', order: 9 },

  // Shell & sandbox
  sandclave_shell_jobs_started: { group: 'shell', order: 1 },
  sandclave_shell_jobs_failed: { group: 'shell', order: 2, warnOnPositive: true },
  sandclave_shell_jobs_timed_out: { group: 'shell', order: 3, warnOnPositive: true },
  sandclave_shell_jobs_queue_timeouts: { group: 'shell', order: 4, warnOnPositive: true },
  sandclave_shell_jobs_unavailable: { group: 'shell', order: 5, warnOnPositive: true },

  // Models, quotas & usage
  sandclave_llm_calls: { group: 'llm', order: 1 },
  sandclave_llm_tokens: { group: 'llm', order: 2 },
  sandclave_budget_denied: { group: 'llm', order: 3, warnOnPositive: true },
  sandclave_user_quota_denied: { group: 'llm', order: 4, warnOnPositive: true },
  sandclave_user_quota_unavailable: { group: 'llm', order: 5, warnOnPositive: true },
  sandclave_usage_record_failed: { group: 'llm', order: 6, warnOnPositive: true },

  // Safety & moderation
  sandclave_safety_drops: { group: 'safety', order: 1, warnOnPositive: true },
  sandclave_moderation_calls: { group: 'safety', order: 2 },
  sandclave_moderation_tokens: { group: 'safety', order: 3 },
  sandclave_moderation_cache_hits: { group: 'safety', order: 4 },
  sandclave_moderation_blocks: { group: 'safety', order: 5, warnOnPositive: true },
  sandclave_moderation_shadow_blocks: { group: 'safety', order: 6 },
  sandclave_moderation_redirects: { group: 'safety', order: 7 },
  sandclave_moderation_shadow_redirects: { group: 'safety', order: 8 },
  sandclave_moderation_reviews: { group: 'safety', order: 9 },
  sandclave_moderation_errors: { group: 'safety', order: 10, warnOnPositive: true },
  sandclave_moderation_timeouts: { group: 'safety', order: 11, warnOnPositive: true },
  sandclave_moderation_saturated: { group: 'safety', order: 12, warnOnPositive: true },

  // Network & credentials
  sandclave_credential_gets: { group: 'security', order: 1 },
  sandclave_credential_gets_denied: { group: 'security', order: 2, warnOnPositive: true },
  sandclave_http_private_blocked: { group: 'security', order: 3, warnOnPositive: true },
  sandclave_net_egress_blocked: { group: 'security', order: 4, warnOnPositive: true },

  // Users & identity
  sandclave_identity_mints: { group: 'identity', order: 1 },
  sandclave_user_registrations: { group: 'identity', order: 2 },
  sandclave_user_provisions: { group: 'identity', order: 3 },
  sandclave_user_link_challenges: { group: 'identity', order: 4 },
  sandclave_user_links: { group: 'identity', order: 5 },
  sandclave_unregistered_rejected: { group: 'identity', order: 6, warnOnPositive: true },

  // Files & storage
  sandclave_files_gc_swept: { group: 'files', order: 1 },
  sandclave_files_scratch_swept: { group: 'files', order: 2 },

  // Studio
  sandclave_studio_chats: { group: 'studio', order: 1 },
  sandclave_studio_chat_errors: { group: 'studio', order: 2, warnOnPositive: true },
  sandclave_studio_trace_events: { group: 'studio', order: 3 },
}

export interface MetricItemView {
  name: string
  label: string
  group: MetricGroupId
  value: number
  values: number[]
  delta: number | null
  tone: Tone
}

export interface MetricGroupView {
  id: MetricGroupId
  label: string
  items: MetricItemView[]
  activeCount: number
  warningCount: number
  maxValue: number
}

export function metricLabel(name: string): string {
  const key = `overview.metric.${name}`
  if (hasMessage(key)) return t(key)
  return name.replace(/^sandclave_/, '').replace(/_/g, ' ')
}

export function metricGroupLabel(id: MetricGroupId): string {
  return t(`overview.metricGroup.${id}`)
}

export function formatMetricValue(name: string, value: number): string {
  if (METRIC_DEFS[name]?.format === 'bytes') return humanBytes(value)
  return humanCount(value)
}

export function formatMetricDelta(name: string, delta: number): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '-' : ''
  const abs = Math.abs(delta)
  const formatted = METRIC_DEFS[name]?.format === 'bytes' ? humanBytes(abs) : humanCount(abs)
  return sign + formatted
}

export function organizeRuntimeMetrics(
  metrics: Metrics,
  opts: {
    exclude?: ReadonlySet<string>
    sort: MetricSort
    lang?: string
  },
): MetricGroupView[] {
  const names = new Set<string>([
    ...Object.keys(metrics.series ?? {}),
    ...Object.keys(metrics.latest ?? {}),
  ])
  if (opts.exclude) {
    for (const ex of opts.exclude) names.delete(ex)
  }

  const buckets = new Map<MetricGroupId, MetricItemView[]>()
  for (const name of names) {
    const def = METRIC_DEFS[name]
    const group: MetricGroupId = def?.group ?? 'other'
    const values = (metrics.series?.[name] ?? []).map((p) => p.v)
    const latestVal = metrics.latest?.[name]
    const value = latestVal !== undefined ? latestVal : (values.length > 0 ? values[values.length - 1] : 0)
    const delta = values.length > 1 ? values[values.length - 1] - values[0] : null
    const tone: Tone = def?.warnOnPositive && value > 0 ? 'warning' : 'neutral'
    const item: MetricItemView = {
      name,
      label: metricLabel(name),
      group,
      value,
      values,
      delta,
      tone,
    }
    const list = buckets.get(group)
    if (list) list.push(item)
    else buckets.set(group, [item])
  }

  const cmpName = (a: { label: string; name?: string }, b: { label: string; name?: string }) =>
    a.label.localeCompare(b.label, opts.lang) || (a.name && b.name ? a.name.localeCompare(b.name) : 0)

  const groups: MetricGroupView[] = []
  for (const [id, items] of buckets) {
    if (items.length === 0) continue
    items.sort((a, b) => {
      if (opts.sort === 'value') {
        if (b.value !== a.value) return b.value - a.value
        const da = Math.abs(a.delta ?? 0)
        const db = Math.abs(b.delta ?? 0)
        if (db !== da) return db - da
        return cmpName(a, b)
      }
      if (opts.sort === 'name') {
        return cmpName(a, b)
      }
      const oa = METRIC_DEFS[a.name]?.order ?? Number.MAX_SAFE_INTEGER
      const ob = METRIC_DEFS[b.name]?.order ?? Number.MAX_SAFE_INTEGER
      if (oa !== ob) return oa - ob
      return cmpName(a, b)
    })

    let activeCount = 0
    let warningCount = 0
    let maxValue = 0
    for (const it of items) {
      if (it.value > 0) activeCount++
      if (it.tone === 'warning') warningCount++
      if (it.value > maxValue) maxValue = it.value
    }

    groups.push({
      id,
      label: metricGroupLabel(id),
      items,
      activeCount,
      warningCount,
      maxValue,
    })
  }

  groups.sort((a, b) => {
    const ra = GROUP_RANK.get(a.id) ?? 999
    const rb = GROUP_RANK.get(b.id) ?? 999
    if (opts.sort === 'value') {
      const aActive = a.activeCount > 0 ? 1 : 0
      const bActive = b.activeCount > 0 ? 1 : 0
      if (bActive !== aActive) return bActive - aActive
      if (aActive === 1) {
        if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount
        if (b.maxValue !== a.maxValue) return b.maxValue - a.maxValue
      } else {
        if (a.id === 'other' && b.id !== 'other') return 1
        if (b.id === 'other' && a.id !== 'other') return -1
      }
      return ra - rb
    }
    if (opts.sort === 'name') {
      if (a.id === 'other' && b.id !== 'other') return 1
      if (b.id === 'other' && a.id !== 'other') return -1
      return cmpName(a, b)
    }
    return ra - rb
  })

  return groups
}
