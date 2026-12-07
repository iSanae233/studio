// Zero-dependency ISO 18004 QR Code encoder (Byte mode, Error Correction Level L, Versions 1-10).
// Supports up to 271 UTF-8 bytes without external network requests.

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGenerator(ecLen)
  const buf = new Uint8Array(data.length + ecLen)
  buf.set(data)
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i]
    if (coef === 0) continue
    for (let j = 0; j < gen.length; j++) {
      buf[i + j] ^= gfMul(gen[j], coef)
    }
  }
  return buf.slice(data.length)
}

interface VersionSpec {
  ver: number
  // [blocks1, data1, blocks2, data2, ecPerBlock]
  ec: [number, number, number, number, number]
  align: number[]
}

const VERSIONS: VersionSpec[] = [
  { ver: 1, ec: [1, 19, 0, 0, 7], align: [] },
  { ver: 2, ec: [1, 34, 0, 0, 10], align: [6, 18] },
  { ver: 3, ec: [1, 55, 0, 0, 15], align: [6, 22] },
  { ver: 4, ec: [1, 80, 0, 0, 20], align: [6, 26] },
  { ver: 5, ec: [1, 108, 0, 0, 26], align: [6, 30] },
  { ver: 6, ec: [2, 68, 0, 0, 18], align: [6, 34] },
  { ver: 7, ec: [2, 78, 0, 0, 20], align: [6, 22, 38] },
  { ver: 8, ec: [2, 97, 0, 0, 24], align: [6, 24, 42] },
  { ver: 9, ec: [2, 116, 0, 0, 30], align: [6, 26, 46] },
  { ver: 10, ec: [2, 68, 2, 69, 18], align: [6, 28, 50] },
]

// 15-bit BCH format string for EC Level L (01) + Mask 0 (000) -> 0x77c4.
const FORMAT_L_MASK0 = 0x77c4

function versionBCH(ver: number): number {
  let d = ver << 12
  for (let i = 17; i >= 12; i--) {
    if ((d >> i) & 1) d ^= 0x1f25 << (i - 12)
  }
  return (ver << 12) | d
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const [b1, d1, b2, d2, ecLen] = spec.ec
  const totalData = b1 * d1 + b2 * d2
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1)
  }

  // Byte mode (0100) + 8-bit count (V1-9) or 16-bit count (V10+)
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.ver >= 10 ? 16 : 8)
  for (const byte of bytes) pushBits(byte, 8)

  const maxBits = totalData * 8
  const rem = maxBits - bits.length
  for (let i = 0; i < Math.min(4, rem); i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(totalData)
  let di = 0
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]
    data[di++] = v
  }
  const pads = [0xec, 0x11]
  let pi = 0
  while (di < totalData) {
    data[di++] = pads[pi % 2]
    pi++
  }

  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (let b = 0; b < b1 + b2; b++) {
    const len = b < b1 ? d1 : d2
    const slice = data.slice(offset, offset + len)
    offset += len
    dataBlocks.push(slice)
    ecBlocks.push(rsRemainder(slice, ecLen))
  }

  const totalOut = totalData + (b1 + b2) * ecLen
  const out = new Uint8Array(totalOut)
  let oi = 0
  const maxD = Math.max(d1, d2)
  for (let i = 0; i < maxD; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) out[oi++] = dataBlocks[b][i]
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      out[oi++] = ecBlocks[b][i]
    }
  }
  return out
}

export function encodeQR(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text)
  const spec = VERSIONS.find((v) => {
    const [b1, d1, b2, d2] = v.ec
    const totalBits = (b1 * d1 + b2 * d2) * 8
    const headerBits = 4 + (v.ver >= 10 ? 16 : 8)
    return headerBits + bytes.length * 8 <= totalBits
  })
  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} UTF-8 bytes; max 271)`)
  }

  const size = 17 + spec.ver * 4
  const mod: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false))

  const setFixed = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return
    mod[r][c] = dark
    reserved[r][c] = true
  }

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr
        const c = c0 + dc
        if (r < 0 || c < 0 || r >= size || c >= size) continue
        const inRing = dr === 0 || dr === 6 || dc === 0 || dc === 6
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        const inSep = dr === -1 || dr === 7 || dc === -1 || dc === 7
        setFixed(r, c, !inSep && (inRing || inCore))
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0
    if (!reserved[6][i]) setFixed(6, i, dark)
    if (!reserved[i][6]) setFixed(i, 6, dark)
  }

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (reserved[ar][ac]) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          setFixed(ar + dr, ac + dc, dark)
        }
      }
    }
  }

  // Dark module
  setFixed(4 * spec.ver + 9, 8, true)

  // Format information placeholders + values (ECC-L + Mask 0)
  for (let i = 0; i < 15; i++) {
    const bit = ((FORMAT_L_MASK0 >> i) & 1) === 1
    // Copy A (around top-left finder)
    if (i < 6) setFixed(8, i, bit)
    else if (i < 8) setFixed(8, i + 1, bit)
    else if (i === 8) setFixed(7, 8, bit)
    else setFixed(14 - i, 8, bit)

    // Copy B (bottom-left and top-right)
    if (i < 8) setFixed(size - 1 - i, 8, bit)
    else setFixed(8, size - 15 + i, bit)
  }

  // Version information (V7+)
  if (spec.ver >= 7) {
    const vbits = versionBCH(spec.ver)
    for (let i = 0; i < 18; i++) {
      const bit = ((vbits >> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = i % 3
      setFixed(a, size - 11 + b, bit)
      setFixed(size - 11 + b, a, bit)
    }
  }

  // Place data & ECC bits zig-zag with Mask 0: (r + c) % 2 === 0
  const codewords = buildCodewords(bytes, spec)
  const totalBits = codewords.length * 8
  let bitIdx = 0
  let up = true
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx
        if (reserved[r][c]) continue
        let dark = false
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) === 1
          bitIdx++
        }
        mod[r][c] = (r + c) % 2 === 0 ? !dark : dark
      }
    }
    up = !up
  }
  return mod
}
