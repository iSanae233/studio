import { useMemo } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { Metrics } from '@/api/types'
import { Button, Chip, Hint, Select, StatTile } from '@/components/ui'
import { t, useLang } from '@/i18n'
import { useStored } from '@/lib/hooks'
import {
  formatMetricDelta,
  formatMetricValue,
  organizeRuntimeMetrics,
  type MetricSort,
} from './metrics'

function normalizeSort(v: unknown): MetricSort {
  return v === 'value' || v === 'name' ? v : 'group'
}

export function RuntimeMetrics({
  metrics,
  exclude,
}: {
  metrics: Metrics
  exclude?: ReadonlySet<string>
}) {
  const lang = useLang()
  const [sectionOpen, setSectionOpen] = useStored<boolean>('sandclave-studio:overview.metrics.open', true)
  const [storedSort, setSort] = useStored<MetricSort>('sandclave-studio:overview.metrics.sort', 'group')
  const [groupOverrides, setGroupOverrides] = useStored<Record<string, boolean>>('sandclave-studio:overview.metrics.groups', {})

  const sort = normalizeSort(storedSort)
  const groups = useMemo(
    () => organizeRuntimeMetrics(metrics, { exclude, sort, lang }),
    [metrics, exclude, sort, lang],
  )

  const totalCount = useMemo(() => groups.reduce((sum, g) => sum + g.items.length, 0), [groups])
  const totalActive = useMemo(() => groups.reduce((sum, g) => sum + g.activeCount, 0), [groups])
  const totalWarnings = useMemo(() => groups.reduce((sum, g) => sum + g.warningCount, 0), [groups])

  if (groups.length === 0) return null

  const isGroupOpen = (id: string, activeCount: number) => groupOverrides[id] ?? (activeCount > 0)
  const anyGroupOpen = groups.some((g) => isGroupOpen(g.id, g.activeCount))

  const toggleGroup = (id: string, activeCount: number) => {
    const next = !isGroupOpen(id, activeCount)
    setGroupOverrides({ ...groupOverrides, [id]: next })
  }

  const toggleAllGroups = () => {
    const target = !anyGroupOpen
    const next: Record<string, boolean> = {}
    for (const g of groups) next[g.id] = target
    setGroupOverrides(next)
  }

  return (
    <section className="flex min-w-0 flex-col rounded-card border border-line bg-surface">
      <header className="flex min-h-10 flex-wrap items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setSectionOpen(!sectionOpen)}
          aria-expanded={sectionOpen}
          aria-label={t('overview.metricsToggleSection')}
          className="flex min-w-0 items-center gap-1.5 rounded text-left hover:text-text focus-visible:outline-none"
        >
          {sectionOpen ? (
            <ChevronDown className="size-3.5 shrink-0 text-faint" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-faint" />
          )}
          <h3 className="min-w-0 truncate text-base font-semibold text-text">{t('overview.extraMetrics')}</h3>
        </button>
        <Hint text={t('overview.extraMetricsSubtitle', { n: totalCount })} />
        <Chip>{t('overview.metricsSummary', { groups: groups.length, total: totalCount })}</Chip>
        {totalActive > 0 && (
          <Chip tone={totalWarnings > 0 ? 'warning' : 'accent'}>
            {t('overview.metricsActiveCount', { n: totalActive })}
          </Chip>
        )}
        <div className="flex-1" />
        {sectionOpen && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Select
              aria-label={t('overview.metricsSortLabel')}
              value={sort}
              onChange={(v) => setSort(normalizeSort(v))}
              className="w-[9.5rem] max-w-full"
              options={[
                { value: 'group', label: t('overview.metricsSortGroup') },
                { value: 'value', label: t('overview.metricsSortValue') },
                { value: 'name', label: t('overview.metricsSortName') },
              ]}
            />
            <Button size="sm" variant="ghost" onClick={toggleAllGroups}>
              {anyGroupOpen ? t('overview.metricsCollapseAll') : t('overview.metricsExpandAll')}
            </Button>
          </div>
        )}
      </header>

      {sectionOpen && (
        <div className="min-w-0">
          {groups.map((g) => {
            const open = isGroupOpen(g.id, g.activeCount)
            return (
              <div key={g.id} className="border-t border-line/70">
                <button
                  type="button"
                  onClick={() => toggleGroup(g.id, g.activeCount)}
                  aria-expanded={open}
                  className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-hover focus-visible:outline-none"
                >
                  {open ? (
                    <ChevronDown className="size-3.5 shrink-0 text-faint" />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0 text-faint" />
                  )}
                  <span className="min-w-0 truncate text-sm font-semibold text-text">{g.label}</span>
                  <Chip>{g.items.length}</Chip>
                  {g.activeCount > 0 && (
                    <Chip tone={g.warningCount > 0 ? 'warning' : 'accent'}>
                      {t('overview.metricsActiveCount', { n: g.activeCount })}
                    </Chip>
                  )}
                </button>
                {open && (
                  <div className="grid grid-cols-2 gap-2.5 px-3 pb-3 pt-1 lg:grid-cols-3 xl:grid-cols-4">
                    {g.items.map((item) => {
                      const sub =
                        item.delta !== null
                          ? t('overview.counterDelta', {
                              delta: formatMetricDelta(item.name, item.delta),
                            })
                          : undefined
                      return (
                        <StatTile
                          key={item.name}
                          label={item.label}
                          value={formatMetricValue(item.name, item.value)}
                          tone={item.tone}
                          sub={sub}
                          spark={item.values}
                          footer={
                            <div className="truncate font-mono text-[10px] text-faint" title={item.name}>
                              {item.name}
                            </div>
                          }
                        />
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
