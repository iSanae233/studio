import { t } from '@/i18n'
import { useSession } from '@/state/session'

export function useStudioShell() {
  const status = useSession((s) => s.client?.workspace ? s.runtime?.studio_shell : undefined)
  const issue = useSession((s) => s.runtime?.studio_shell_issue)
  return studioShellStatus(status, issue)
}

const msbIssues = new Map([
  ['runner', 'workspace.msbRunner'],
  ['image', 'workspace.msbImage'],
  ['workspace', 'workspace.msbWorkspace'],
  ['mount', 'workspace.msbMount'],
  ['firmware', 'workspace.msbFirmware'],
  ['hypervisor', 'workspace.msbHypervisor'],
  ['timeout', 'workspace.msbTimeout'],
  ['marker', 'workspace.msbMarker'],
])

export function studioShellStatus(status?: string, issue?: string) {
  if (!status) return
  const [id, state] = status.split(':')
  const provider = id === 'gvisor' ? 'gVisor' : 'Microsandbox'
  switch (state) {
    case 'ready': return { state, message: t('workspace.shellReady', { provider }) }
    case 'starting': return { state, message: t('workspace.shellStarting', { provider }) }
    case 'offline': return { state, message: t('workspace.shellOffline', { provider }) }
    case 'unavailable': return { state, message: id === 'gvisor' ? t('workspace.noGvisor') : t(msbIssues.get(issue ?? '') ?? 'workspace.noMsb') }
  }
}
