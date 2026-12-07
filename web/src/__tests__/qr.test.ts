import { describe, expect, it } from 'vitest'
import { encodeQR } from '../lib/qr'

describe('encodeQR', () => {
  it('encodes short and long Telegram deep links cleanly', () => {
    const v1 = encodeQR('https://t.me/a')
    expect(v1.length).toBe(21)
    expect(v1[0].length).toBe(21)

    const v2 = encodeQR('https://t.me/af_bot')
    expect(v2.length).toBe(25)
    expect(v2[0].length).toBe(25)

    const longURL = 'https://t.me/af_cloud_mgr_bot?start=newbot_clm_abcdefghijklmnopqrstuvwxyz12'
    const mod = encodeQR(longURL)
    const size = mod.length
    expect(size).toBeGreaterThanOrEqual(29)
    expect((size - 17) % 4).toBe(0)

    // Verify top-left 7x7 finder outer ring and center 3x3 core
    for (let i = 0; i < 7; i++) {
      expect(mod[0][i]).toBe(true)
      expect(mod[6][i]).toBe(true)
      expect(mod[i][0]).toBe(true)
      expect(mod[i][6]).toBe(true)
    }
    expect(mod[3][3]).toBe(true)
    expect(mod[1][1]).toBe(false)
    // Dark module always set at (size - 8, 8)
    expect(mod[size - 8][8]).toBe(true)
  })
})
