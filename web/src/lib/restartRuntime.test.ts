import { expect, it } from 'vitest'
import { verifiedRestart } from './restartRuntime'

it('requires a newer process on the same instance, even after a failed poll', () => {
  const before = { instance: 'a', started_at: 100, uptime_s: 30 }
  expect(verifiedRestart(before, { ...before, uptime_s: 31 })).toBe(false)
  expect(verifiedRestart(before, { ...before, instance: 'b', started_at: 200 })).toBe(false)
  expect(verifiedRestart(before, { ...before, started_at: 200 })).toBe(true)
})

it('recognizes a new lease owner on a private supervised connection in the same second', () => {
  const before = { instance: 'process-1', started_at: 100, uptime_s: 0 }
  expect(verifiedRestart(before, before, true)).toBe(false)
  expect(verifiedRestart(before, { ...before, instance: 'process-2' }, true)).toBe(true)
  expect(verifiedRestart(before, { ...before, instance: '' }, true)).toBe(false)
})
