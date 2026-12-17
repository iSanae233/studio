import { t } from '@/i18n'
import { useSession } from '@/state/session'

export function useStudioShell() {
  const status = useSession((s) => s.client?.workspace ? s.runtime?.studio_shell : undefined)
  if (!status) return
  const [id, state] = status.split(':')
  const provider = id === 'gvisor' ? 'gVisor' : 'Microsandbox'
  switch (state) {
    case 'ready': return { state, message: t('workspace.shellReady', { provider }) }
    case 'starting': return { state, message: t('workspace.shellStarting', { provider }) }
    case 'offline': return { state, message: t('workspace.shellOffline', { provider }) }
    case 'unavailable': return { state, message: id === 'gvisor' ? t('workspace.noGvisor') : t('workspace.noMsb') }
  }
}
