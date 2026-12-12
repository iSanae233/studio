import { describe, expect, it } from 'vitest'
import {
  CAPABILITY_GROUPS,
  capabilityHint,
  effectiveSelectedCapabilities,
  groupCapabilities,
  isElevatedCapability,
  toggleCapability,
  toggleCapabilityGroup,
} from './capabilities'

const ALL_CAPS = [
  'llm.chat',
  'memory',
  'tools',
  'agent.send',
  'agent.request',
  'agent.spawn',
  'net.http',
  'net.search',
  'net.browser',
  'net.mail',
  'net.ssh',
  'shell.exec',
  'files',
  'session.state',
  'users',
  'channel.push',
]

const DEFAULTS = ['llm.chat', 'memory', 'tools', 'agent.send', 'net.http', 'users']

describe('capability grouping', () => {
  it('partitions all 16 canonical capabilities into 5 groups in canonical order', () => {
    const groups = groupCapabilities(ALL_CAPS)
    expect(groups.map((g) => g.id)).toEqual(['core', 'storage', 'network', 'compute', 'coordination'])
    expect(groups.find((g) => g.id === 'core')?.items).toEqual(['llm.chat', 'tools'])
    expect(groups.find((g) => g.id === 'storage')?.items).toEqual(['memory', 'session.state', 'files'])
    expect(groups.find((g) => g.id === 'network')?.items).toEqual(['net.http', 'net.search', 'net.browser', 'net.mail'])
    expect(groups.find((g) => g.id === 'compute')?.items).toEqual(['shell.exec', 'net.ssh'])
    expect(groups.find((g) => g.id === 'coordination')?.items).toEqual([
      'agent.send',
      'agent.request',
      'agent.spawn',
      'channel.push',
      'users',
    ])
  })

  it('drops empty groups (e.g. virtual cell subset) and places unknown caps in other', () => {
    const cellCaps = ['llm.chat', 'memory', 'tools', 'net.http', 'custom.cap']
    const groups = groupCapabilities(cellCaps)
    expect(groups.map((g) => g.id)).toEqual(['core', 'storage', 'network', 'other'])
    expect(groups.find((g) => g.id === 'other')?.items).toEqual(['custom.cap'])
  })

  it('provides a hint for every canonical capability and flags elevated ones', () => {
    for (const g of CAPABILITY_GROUPS) {
      for (const cap of g.items) {
        expect(capabilityHint(cap)).toBeTruthy()
      }
    }
    expect(isElevatedCapability('shell.exec')).toBe(true)
    expect(isElevatedCapability('net.ssh')).toBe(true)
    expect(isElevatedCapability('files')).toBe(true)
    expect(isElevatedCapability('channel.push')).toBe(true)
    expect(isElevatedCapability('llm.chat')).toBe(false)
  })
})

describe('capability selection and toggling', () => {
  it('shows deployment defaults when selection is empty', () => {
    expect(effectiveSelectedCapabilities(ALL_CAPS, [], DEFAULTS)).toEqual([
      'llm.chat',
      'memory',
      'tools',
      'agent.send',
      'net.http',
      'users',
    ])
    expect(effectiveSelectedCapabilities(ALL_CAPS, ['llm.chat'], DEFAULTS)).toEqual(['llm.chat'])
  })

  it('seeds from defaults when toggling while inheriting defaults', () => {
    const added = toggleCapability(ALL_CAPS, [], DEFAULTS, 'shell.exec', true)
    expect(added).toContain('shell.exec')
    expect(added).toContain('llm.chat')
    expect(added).toContain('memory')
    expect(added).toHaveLength(DEFAULTS.length + 1)

    const removed = toggleCapability(ALL_CAPS, [], DEFAULTS, 'net.http', false)
    expect(removed).not.toContain('net.http')
    expect(removed).toContain('llm.chat')
    expect(removed).toHaveLength(DEFAULTS.length - 1)
  })

  it('toggles normally when selection is explicit', () => {
    expect(toggleCapability(ALL_CAPS, ['llm.chat', 'tools'], DEFAULTS, 'tools', false)).toEqual(['llm.chat'])
    expect(toggleCapability(ALL_CAPS, ['llm.chat'], DEFAULTS, 'files', true)).toEqual(['llm.chat', 'files'])
  })

  it('toggles an entire group on or off', () => {
    const enabled = toggleCapabilityGroup(ALL_CAPS, [], DEFAULTS, ['shell.exec', 'net.ssh'], true)
    expect(enabled).toContain('shell.exec')
    expect(enabled).toContain('net.ssh')
    expect(enabled).toContain('llm.chat')

    const cleared = toggleCapabilityGroup(ALL_CAPS, enabled, DEFAULTS, ['shell.exec', 'net.ssh'], false)
    expect(cleared).not.toContain('shell.exec')
    expect(cleared).not.toContain('net.ssh')
    expect(cleared).toContain('llm.chat')
  })
})
