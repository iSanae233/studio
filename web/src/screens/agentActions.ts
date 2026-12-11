// Deleting an agent, shared by the Agents list and the builder. The runtime
// answers 409 when the agent has live sessions (or was not created by
// Studio); that becomes a second, explicit "force" question.
import { ApiError } from '@/api/client'
import type { Client } from '@/api/client'
import { useSession } from '@/state/session'
import { confirm, toast, toastError } from '@/state/ui'
import { t } from '@/i18n'

export async function deleteSandclave(client: Client, name: string, spawn = false): Promise<boolean> {
  const ok = await confirm({
    title: t('agents.deleteTitle'),
    message: t('agents.deleteMessage', { name }),
    confirmLabel: t('common.delete'),
    danger: true,
  })
  if (!ok) return false
  let res
  try {
    res = await client.deleteAgent(name, true, false, spawn)
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) {
      toastError(err)
      return false
    }
    const force = await confirm({
      title: t('agents.deleteTitle'),
      message: t('agents.forceMessage', { reason: err.message || t('agents.liveSessionsMessage', { name }) }),
      confirmLabel: t('agents.forceDelete'),
      danger: true,
    })
    if (!force) return false
    try {
      res = await client.deleteAgent(name, true, true, spawn)
    } catch (err2) {
      toastError(err2)
      return false
    }
  }
  if (res?.persist_error) {
    toast(t('builder.persistFailed', { error: res.persist_error }), 'warning')
  } else {
    toast(t('agents.deleted', { name }), 'success')
  }
  void useSession.getState().reloadCatalog()
  return true
}
