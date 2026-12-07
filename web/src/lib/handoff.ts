export interface ConnectHandoff {
  url: string
  token: string
  tour: boolean
  viaProxy: boolean
  embed: boolean
  route: string
}

function sanitizeRoute(raw: string): string {
  const s = raw.trim()
  if (!s.startsWith('/') || s.startsWith('//')) return ''
  return s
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
  const route = sanitizeRoute(params.get('route') ?? '')
  return {
    url,
    token,
    tour: tourRaw === '1' || tourRaw === 'true',
    viaProxy: proxyRaw === '1' || proxyRaw === 'true',
    embed: embedRaw === '1' || embedRaw === 'true',
    route,
  }
}
