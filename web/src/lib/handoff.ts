export type CloudScope = 'studio' | 'host_admin' | 'cell_inspect'

export interface ConnectHandoff {
  url: string
  token: string
  tour: boolean
  viaProxy: boolean
  embed: boolean
  cloud: boolean
  scope: CloudScope
  cellId: string
  returnTo: string
  theme: 'light' | 'dark' | ''
  route: string
}

function sanitizePath(raw: string): string {
  const s = raw.trim()
  if (!s.startsWith('/') || s.startsWith('//')) return ''
  return s
}

function parseScope(raw: string | null): CloudScope {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'host_admin':
      return 'host_admin'
    case 'cell_inspect':
      return 'cell_inspect'
    default:
      return 'studio'
  }
}

/**
 * Parses a URL hash handoff emitted by an external control plane
 * (`#connect=<runtime_url>&token=afc_...&tour=1`).
 */
export function parseConnectHash(hash: string, defaultOrigin: string): ConnectHandoff | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw.trim()) return null
  const params = new URLSearchParams(raw)
  const token = (params.get('token') ?? '').trim()
  if (!token) return null
  const url = (params.get('connect') ?? params.get('url') ?? defaultOrigin).trim() || defaultOrigin
  const tourRaw = (params.get('tour') ?? '').trim().toLowerCase()
  const proxyRaw = (params.get('via_proxy') ?? '').trim().toLowerCase()
  const embedRaw = (params.get('embed') ?? '').trim().toLowerCase()
  const cloudRaw = (params.get('cloud') ?? '').trim().toLowerCase()
  const themeRaw = (params.get('theme') ?? '').trim().toLowerCase()
  const route = sanitizePath(params.get('route') ?? '')
  const scope = parseScope(params.get('scope'))
  const cellId = (params.get('cell') ?? '').trim()
  const returnDefault = scope === 'host_admin' ? '/admin/overview' : scope === 'cell_inspect' ? '/admin/cells' : '/app/quickstart'
  const returnTo = sanitizePath(params.get('return') ?? '') || returnDefault
  const theme: 'light' | 'dark' | '' = themeRaw === 'light' || themeRaw === 'dark' ? themeRaw : ''
  return {
    url,
    token,
    tour: tourRaw === '1' || tourRaw === 'true',
    viaProxy: proxyRaw === '1' || proxyRaw === 'true',
    embed: embedRaw === '1' || embedRaw === 'true',
    cloud: cloudRaw === '1' || cloudRaw === 'true',
    scope,
    cellId,
    returnTo,
    theme,
    route,
  }
}
