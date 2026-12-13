import { describe, expect, it } from 'vitest'
import { CATALOGUES } from '@/i18n'
import type { Metrics } from '@/api/types'
import {
  METRIC_DEFS,
  METRIC_GROUP_ORDER,
  formatMetricDelta,
  formatMetricValue,
  metricLabel,
  organizeRuntimeMetrics,
} from './metrics'

describe('runtime metrics i18n and organization', () => {
  it('has en and zh-Hans translations for every metric and group', () => {
    for (const group of METRIC_GROUP_ORDER) {
      const key = `overview.metricGroup.${group}`
      expect(CATALOGUES.en[key]).toBeTruthy()
      expect(CATALOGUES['zh-Hans'][key]).toBeTruthy()
    }
    for (const name of Object.keys(METRIC_DEFS)) {
      const key = `overview.metric.${name}`
      expect(CATALOGUES.en[key]).toBeTruthy()
      expect(CATALOGUES['zh-Hans'][key]).toBeTruthy()
    }
  })

  it('excludes primary counters, includes latest-only metrics, and groups unknown metrics into other', () => {
    const metrics: Metrics = {
      ok: true,
      latest: {
        sandclave_llm_calls: 10,
        sandclave_egress_total: 42,
        sandclave_shell_jobs_failed: 2,
        sandclave_media_bytes: 2048,
        sandclave_custom_future_counter: 5,
      },
      series: {
        sandclave_llm_calls: [
          { at: 1, v: 5 },
          { at: 2, v: 10 },
        ],
        sandclave_egress_total: [
          { at: 1, v: 40 },
          { at: 2, v: 42 },
        ],
        sandclave_shell_jobs_started: [{ at: 1, v: 0 }],
      },
    }

    const groups = organizeRuntimeMetrics(metrics, {
      exclude: new Set(['sandclave_llm_calls']),
      sort: 'group',
      lang: 'en',
    })

    expect(groups.map((g) => g.id)).toEqual(['messaging', 'shell', 'other'])
    expect(groups[0].items.map((i) => i.name)).toEqual(['sandclave_egress_total', 'sandclave_media_bytes'])
    expect(groups[0].activeCount).toBe(2)
    expect(groups[0].warningCount).toBe(0)

    const shellFailed = groups[1].items.find((i) => i.name === 'sandclave_shell_jobs_failed')
    expect(shellFailed?.tone).toBe('warning')
    expect(groups[1].warningCount).toBe(1)

    expect(groups[2].items[0].name).toBe('sandclave_custom_future_counter')
    expect(metricLabel('sandclave_custom_future_counter')).toBe('custom future counter')
    expect(formatMetricValue('sandclave_media_bytes', 2048)).toBe('2 KB')
    expect(formatMetricDelta('sandclave_egress_total', 2)).toBe('+2')
  })

  it('sorts groups and items by value and by name', () => {
    const metrics: Metrics = {
      ok: true,
      latest: {
        sandclave_studio_chats: 100,
        sandclave_egress_total: 5,
        sandclave_ingress_dropped: 1,
        sandclave_files_gc_swept: 0,
      },
      series: {},
    }

    const byValue = organizeRuntimeMetrics(metrics, { sort: 'value', lang: 'en' })
    expect(byValue.map((g) => g.id)).toEqual(['messaging', 'studio', 'files'])
    expect(byValue[0].items.map((i) => i.name)).toEqual(['sandclave_egress_total', 'sandclave_ingress_dropped'])

    const byName = organizeRuntimeMetrics(metrics, { sort: 'name', lang: 'en' })
    expect(byName.map((g) => g.id)).toEqual(['files', 'messaging', 'studio'])
    expect(byName[1].items.map((i) => i.name)).toEqual(['sandclave_ingress_dropped', 'sandclave_egress_total'])
  })
})
