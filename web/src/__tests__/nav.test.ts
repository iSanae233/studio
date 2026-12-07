import { describe, expect, it } from 'vitest'
import type { State } from '@/api/types'
import { NAV, visibleNav } from '../nav'

function baseState(partial: Partial<State> = {}): State {
  return {
    ok: true,
    version: '1.0.0',
    started_at: 1700000000,
    uptime_s: 60,
    config_path: '/etc/sandclave/config.yaml',
    config_epoch: 'abc123',
    instance: 'inst-1',
    region: '',
    topology: 'single',
    zone: '',
    instances: [],
    agents: [],
    channels: [],
    sessions: [],
    sessions_active: 0,
    sessions_idle: 0,
    credentials_enabled: true,
    ...partial,
  }
}

describe('visibleNav', () => {
  it('returns all NAV items when state is absent or in standalone mode', () => {
    expect(visibleNav(null)).toEqual(NAV)
    expect(visibleNav(undefined)).toEqual(NAV)
    expect(visibleNav(baseState())).toEqual(NAV)
  })

  it('filters hidden_screens in virtual cell mode', () => {
    const hidden = ['config', 'logs', 'workers', 'users', 'tenancy']
    const items = visibleNav(
      baseState({
        cell: {
          id: 'u-alice',
          mode: 'virtual',
          status: 'active',
          plan: 'pro',
          limits: {
            max_agents: 20,
            max_channels: 10,
            max_sessions: 50,
            daily_micro_usd_cap: 0,
          },
          hidden_screens: hidden,
        },
      }),
    )

    const ids = items.map((it) => it.id)
    for (const h of hidden) expect(ids).not.toContain(h)
    for (const kept of [
      'overview',
      'agents',
      'models',
      'channels',
      'playground',
      'memory',
      'safety',
      'plugins',
      'usage',
      'events',
      'credentials',
      'docs',
    ]) {
      expect(ids).toContain(kept)
    }
    expect(items.length).toBe(NAV.length - hidden.length)
  })
})
