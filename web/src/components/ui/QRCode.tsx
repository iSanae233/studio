import { useMemo, type ReactNode } from 'react'
import { encodeQR } from '@/lib/qr'

export function QRCode({
  value,
  size = 148,
  label,
  fallback = null,
}: {
  value: string
  size?: number
  label?: string
  fallback?: ReactNode
}) {
  const matrix = useMemo(() => {
    try {
      return encodeQR(value)
    } catch {
      return null
    }
  }, [value])

  if (!matrix) return fallback
  const quiet = 4
  const dim = matrix.length + quiet * 2
  const paths: string[] = []
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix[r].length; c++) {
      if (matrix[r][c]) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`)
    }
  }

  return (
    <div className="inline-flex shrink-0 rounded-ctl border border-line bg-white p-1.5">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${dim} ${dim}`}
        role="img"
        aria-label={label ?? value}
        shapeRendering="crispEdges"
      >
        <rect width={dim} height={dim} fill="#ffffff" />
        <path d={paths.join('')} fill="#111111" />
      </svg>
    </div>
  )
}
