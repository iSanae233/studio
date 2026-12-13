import { describe, expect, it } from 'vitest'
import type { State } from '@/api/types'
import {
  ACCESS_TABS,
  CONFIG_TABS,
  NAV,
  canonicalPath,
  isPathVisible,
  navForPath,
  projectLoopPath,
  visibleHubTabs,
  visibleNav,
} from '../nav'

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

  it('filters hidden_screens in virtual cell mode and hides empty hubs', () => {
    const hidden = ['config', 'logs', 'workers', 'users', 'tenancy']
    const cellState = baseState({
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
    })

    const items = visibleNav(cellState)
    const ids = items.map((it) => it.id)
    expect(ids).not.toContain('logs')
    expect(ids).not.toContain('workers')
    // Access hub has only users + tenancy, both hidden -> hub is hidden too.
    expect(ids).not.toContain('access')
    // Configuration hub still has models, memory, safety, credentials, limits, plugins.
    expect(ids).toContain('configuration')
    for (const kept of ['overview', 'projects', 'playground', 'channels', 'configuration', 'events', 'usage', 'docs', 'settings']) {
      expect(ids).toContain(kept)
    }

    const configTabs = visibleHubTabs(CONFIG_TABS, cellState).map((t) => t.tab)
    expect(configTabs).toEqual(['models', 'memory', 'safety', 'credentials', 'limits', 'plugins'])
    expect(visibleHubTabs(ACCESS_TABS, cellState)).toEqual([])

    expect(isPathVisible('/config', cellState)).toBe(false)
    expect(isPathVisible('/configuration/yaml', cellState)).toBe(false)
    expect(isPathVisible('/users', cellState)).toBe(false)
    expect(isPathVisible('/access/users/u-1', cellState)).toBe(false)
    expect(isPathVisible('/tenancy', cellState)).toBe(false)
    expect(isPathVisible('/models', cellState)).toBe(true)
    expect(isPathVisible('/configuration/models', cellState)).toBe(true)
    expect(isPathVisible('/safety', cellState)).toBe(true)
    expect(isPathVisible('/configuration/limits', cellState)).toBe(true)
  })
})

describe('canonicalPath, navForPath, and projectLoopPath', () => {
  it('maps legacy paths to hub routes', () => {
    expect(canonicalPath('/models')).toBe('/configuration/models')
    expect(canonicalPath('/memory')).toBe('/configuration/memory')
    expect(canonicalPath('/safety?x=1')).toBe('/configuration/safety')
    expect(canonicalPath('/credentials')).toBe('/configuration/credentials')
    expect(canonicalPath('/plugins')).toBe('/configuration/plugins')
    expect(canonicalPath('/config')).toBe('/configuration/yaml')
    expect(canonicalPath('/users')).toBe('/access/users')
    expect(canonicalPath('/users/u-123')).toBe('/access/users/u-123')
    expect(canonicalPath('/tenancy')).toBe('/access/tenancy')

    expect(canonicalPath('/agents')).toBe('/projects')
    expect(canonicalPath('/agents/helper')).toBe('/agents/helper')

    expect(navForPath('/models')?.id).toBe('configuration')
    expect(navForPath('/users/u-123')?.id).toBe('access')
    expect(navForPath('/new-agent')?.id).toBe('projects')
    expect(navForPath('/agents')?.id).toBe('projects')
    expect(navForPath('/agents/helper')?.id).toBe('projects')
  })

  it('builds deep links into Projects', () => {
    expect(projectLoopPath('team', 'lead', false, 'loop')).toBe('/projects/team?agent=lead&open=loop')
    expect(projectLoopPath('', 'worker', true, 'loop')).toBe('/projects?agent=worker&open=loop&spawn=true')
  })
})
