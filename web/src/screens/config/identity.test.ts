import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { stageIdentity } from './identity'

describe('user identity setup', () => {
  it('edits only requested settings and preserves comments and unrelated values', () => {
    const raw = 'runtime:\n  identity: { enabled: false, unregistered: reject } # keep\n  users:\n    enabled: false\n    registration: open\nmodels:\n  key: ${ENV}\n'
    const next = stageIdentity(raw, 'invite')
    expect(next).toBe(raw.replaceAll('enabled: false', 'enabled: true').replace('registration: open', 'registration: invite'))
    expect(stageIdentity(next, 'invite')).toBe(next)
    expect(stageIdentity(next, 'private')).toContain('users:\n    enabled: false')
    expect(stageIdentity(next, 'off')).toBe(raw.replace('registration: open', 'registration: invite'))
  })

  for (const raw of ['agents: {}\n', 'runtime: {}\n', 'runtime:\n  users: { registration: invite }\n', '{runtime: {identity: {enabled: false}}}\n']) {
    it('adds missing fields without exposing registration by default in ' + raw.trim(), () => {
      const privateMode = parse(stageIdentity(raw, 'private')).runtime
      expect(privateMode.identity.enabled).toBe(true)
      expect(privateMode.users?.enabled).toBeFalsy()
      expect(parse(stageIdentity(raw, 'open')).runtime).toMatchObject({ identity: { enabled: true }, users: { enabled: true, registration: 'open' } })
    })
  }

  it('refuses to guess about indirect or invalid settings', () => {
    for (const raw of ['runtime: {identity: null}', 'runtime: {', 'runtime: &base {identity: {enabled: false}}',
      'runtime:\n  identity:\n    enabled: ${ENV}', 'base: &defaults {enabled: false}\nruntime: {identity: *defaults}']) {
      expect(() => stageIdentity(raw, 'private')).toThrow()
    }
  })
})
