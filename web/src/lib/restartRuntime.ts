import { errorMessage } from '@/api/client'
import type { State } from '@/api/types'
import { t } from '@/i18n'
import { useSession } from '@/state/session'
import { confirm, toast, useUI } from '@/state/ui'

export function canRestartRuntime(state: State | null | undefined): boolean {
  return Boolean(state && !state.cell && state.can_restart)
}

type ProcessState = Pick<State, 'instance' | 'started_at' | 'uptime_s'>

export function verifiedRestart(before: ProcessState, after: ProcessState, managed = false): boolean {
  // A workspace URL can only resolve to a child owned by this desktop.
  // Its lease owner includes a fresh nonce. Two boots can share a Unix second.
  if (managed) return !!before.instance && !!after.instance && before.instance !== after.instance
  if (!before.instance || before.instance !== after.instance) return false
  return before.started_at > 0 && after.started_at > before.started_at
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Prompts the operator to confirm restarting the host Sandclave runtime,
 * triggers POST /admin/api/runtime/restart, and polls /admin/api/state until
 * the new process is back online.
 */
export async function requestRuntimeRestart(onRecovered?: () => void | Promise<void>): Promise<boolean> {
  const session = useSession.getState()
  const { client, runtime, restartingRuntime } = session
  if (!client || !canRestartRuntime(runtime) || restartingRuntime) return false

  const hasDirty = Boolean(useUI.getState().unsavedGuard?.dirty)

  const message = hasDirty ? t('common.runtimeRestart.confirmBodyDirty') : t('common.runtimeRestart.confirmBody')

  const confirmed = await confirm({
    title: t('common.runtimeRestart.confirmTitle'),
    message,
    confirmLabel: t('common.runtimeRestart.confirmAction'),
    cancelLabel: t('common.cancel'),
    danger: true,
  })
  if (!confirmed) return false

  if (!runtime || useSession.getState().client !== client) return false
  useSession.getState().setRestartingRuntime(true)

  try {
    await client.restartRuntime()
    toast(t('common.runtimeRestart.restartingToast'), 'neutral')

    const deadline = Date.now() + 30_000
    let reachable = false
    await sleep(350)

    while (Date.now() < deadline) {
      if (useSession.getState().client !== client) return false
      try {
        const ctl = new AbortController()
        const timer = setTimeout(() => ctl.abort(), 2000)
        const next = await client.state(ctl.signal).finally(() => clearTimeout(timer))
        if (useSession.getState().client !== client) return false
        reachable = true
        if (verifiedRestart(runtime, next, !!client.workspace)) {
          useSession.getState().setRuntimeState(next)
          await useSession.getState().reloadCatalog()
          await onRecovered?.()
          toast(t('common.runtimeRestart.restartedToast'), 'success')
          return true
        }
      } catch {
        reachable = false
      }
      await sleep(400)
    }

    toast(t(reachable ? 'common.runtimeRestart.unverified' : 'common.runtimeRestart.timeoutToast'), 'warning')
    return false
  } catch (err) {
    toast(t('common.runtimeRestart.failedToast', { message: errorMessage(err) }), 'danger')
    return false
  } finally {
    useSession.getState().setRestartingRuntime(false)
  }
}
