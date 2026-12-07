import { describe, expect, it } from 'vitest'
import { parseConnectHash } from '../lib/handoff'

describe('parseConnectHash', () => {
  it('returns null when hash is empty or missing token', () => {
    expect(parseConnectHash('', 'https://studio.example.com')).toBeNull()
    expect(parseConnectHash('#connect=https://rt.example.com&tour=1', 'https://studio.example.com')).toBeNull()
  })

  it('parses connect url, token, tour, and via_proxy flags', () => {
    const res = parseConnectHash(
      '#connect=https%3A%2F%2Frt.example.com&token=afc_secret_123&tour=1&via_proxy=1',
      'https://studio.example.com',
    )
    expect(res).toEqual({
      url: 'https://rt.example.com',
      token: 'afc_secret_123',
      tour: true,
      viaProxy: true,
      embed: false,
      cloud: false,
      scope: 'studio',
      cellId: '',
      returnTo: '/app/quickstart',
      theme: '',
      route: '',
    })
  })

  it('defaults URL to window origin when omitted', () => {
    const res = parseConnectHash('#token=afc_only&tour=true', 'https://app.example.com')
    expect(res).toEqual({
      url: 'https://app.example.com',
      token: 'afc_only',
      tour: true,
      viaProxy: false,
      embed: false,
      cloud: false,
      scope: 'studio',
      cellId: '',
      returnTo: '/app/quickstart',
      theme: '',
      route: '',
    })
  })

  it('parses embed mode and sanitized route', () => {
    const res = parseConnectHash(
      '#token=ticket_123&via_proxy=1&embed=1&route=%2Fchannels%3Fnew%3Dmanaged',
      'https://cloud.example.com',
    )
    expect(res).toEqual({
      url: 'https://cloud.example.com',
      token: 'ticket_123',
      tour: false,
      viaProxy: true,
      embed: true,
      cloud: false,
      scope: 'studio',
      cellId: '',
      returnTo: '/app/quickstart',
      theme: '',
      route: '/channels?new=managed',
    })
    const bad = parseConnectHash('#token=t&embed=true&route=//evil.com', 'https://cloud.example.com')
    expect(bad?.embed).toBe(true)
    expect(bad?.route).toBe('')
  })

  it('parses standalone cloud mode and admin inspection scope', () => {
    const res = parseConnectHash(
      '#token=adm_ticket&via_proxy=1&cloud=1&scope=cell_inspect&cell=u_demo&return=%2Fadmin%2Fcells&theme=dark&route=%2Fplayground',
      'https://cloud.example.com',
    )
    expect(res).toEqual({
      url: 'https://cloud.example.com',
      token: 'adm_ticket',
      tour: false,
      viaProxy: true,
      embed: false,
      cloud: true,
      scope: 'cell_inspect',
      cellId: 'u_demo',
      returnTo: '/admin/cells',
      theme: 'dark',
      route: '/playground',
    })
  })
})
