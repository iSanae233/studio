import type { CloudScope } from './handoff'

export interface CloudSessionMeta {
  scope: CloudScope
  cellId: string
  returnTo: string
  origin: string
}

const CLOUD_SESSION_KEY = 'sandclave-studio:cloud-session'

export function readStoredCloudSession(): CloudSessionMeta | null {
  try {
    const raw = sessionStorage.getItem(CLOUD_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const scope: CloudScope =
      parsed.scope === 'host_admin' || parsed.scope === 'cell_inspect' ? parsed.scope : 'studio'
    return {
      scope,
      cellId: String(parsed.cellId ?? ''),
      returnTo: String(parsed.returnTo || '/app/quickstart'),
      origin: String(parsed.origin || window.location.origin),
    }
  } catch {
    return null
  }
}

export function saveStoredCloudSession(meta: CloudSessionMeta | null): void {
  try {
    if (!meta) {
      sessionStorage.removeItem(CLOUD_SESSION_KEY)
    } else {
      sessionStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(meta))
    }
  } catch {
    /* ignore storage limits */
  }
}

export async function mintCloudTicket(
  meta: CloudSessionMeta,
  route = '/overview',
): Promise<{ ticket: string; studio_path?: string }> {
  const endpoint =
    meta.scope === 'host_admin' || meta.scope === 'cell_inspect'
      ? '/api/v1/admin/studio/session'
      : '/api/v1/studio/session'
  const body =
    meta.scope === 'host_admin'
      ? { mode: 'host', route }
      : meta.scope === 'cell_inspect'
        ? { mode: 'cell', cell_id: meta.cellId, route }
        : { route }
  const res = await fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const parsed = await res.json().catch(() => ({}))
  if (!res.ok || !parsed?.ticket) {
    throw new Error(parsed?.error || `Failed to refresh Cloud Studio ticket (HTTP ${res.status})`)
  }
  return parsed
}

export async function cloudLogout(): Promise<void> {
  await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {})
}
