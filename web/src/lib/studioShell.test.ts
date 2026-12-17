import { expect, it } from 'vitest'
import { studioShellStatus } from './studioShell'

it('only recommends checking Windows virtualization when the launcher reports it', () => {
  const status = 'microsandbox:unavailable'
  expect(studioShellStatus(status, 'hypervisor')?.message).toContain('Windows Hypervisor Platform')
  expect(studioShellStatus(status, 'image')?.message).toContain('Alpine')
  expect(studioShellStatus(status, 'mount')?.message).toContain('mount')
  expect(studioShellStatus(status)?.message).not.toContain('Hypervisor')
  expect(studioShellStatus(status, 'arbitrary stderr')?.message).toEqual(studioShellStatus(status)?.message)
  expect(studioShellStatus('microsandbox:ready', 'image')?.message).not.toContain('Alpine')
  expect(studioShellStatus('gvisor:unavailable', 'image')?.message).toContain('gVisor')
})
