// Keep all panes mounted when switching compact views so drafts, traces
// and scroll positions survive resizing and UI scaling.
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '@/i18n'
import { useStored } from '@/lib/hooks'

const LEFT = { min: 200, max: 380, initial: 230 }
const RIGHT = { min: 280, max: 640, initial: 380 }
const CENTER_MIN = 420
const HANDLE = 12

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(Math.max(lo, hi), v))
}

function Handle({ onDrag, onNudge, onReset }: { onDrag: (clientX: number) => void; onNudge: (dx: number) => void; onReset: () => void }) {
  const dragging = useRef(false)
  const end = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      title={t('common.resizeHint')}
      onPointerDown={(e) => {
        e.preventDefault()
        // Capture keeps the drag alive when the pointer leaves the 12px strip.
        e.currentTarget.setPointerCapture(e.pointerId)
        dragging.current = true
      }}
      onPointerMove={(e) => {
        if (dragging.current) onDrag(e.clientX)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'ArrowLeft') onNudge(-16)
        else if (e.key === 'ArrowRight') onNudge(16)
        else return
        e.preventDefault()
      }}
      className="group relative cursor-col-resize touch-none select-none rounded outline-none focus-visible:bg-accent/15"
    >
      <span className="absolute inset-y-2 left-1/2 w-px -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-accent/60 group-active:bg-accent" />
    </div>
  )
}

type Pane = 'threads' | 'inspect' | 'chat'

export function Panes({ left, center, right, pane, onPane, agent }: {
  left: ReactNode; center: ReactNode; right: ReactNode
  pane: Pane; onPane: (next: Pane) => void; agent: string
}) {
  // Same key space and encoding as the kit's Split, so the sizes survive reloads.
  const [l, setL] = useStored<number>('sandclave-studio:split:playground.left', LEFT.initial)
  const [r, setR] = useStored<number>('sandclave-studio:split:playground.chat', RIGHT.initial)
  const root = useRef<HTMLDivElement>(null)
  const leftEl = useRef<HTMLDivElement>(null)
  const rightEl = useRef<HTMLDivElement>(null)

  const lw = clamp(Number(l) || LEFT.initial, LEFT.min, LEFT.max)
  const rw = clamp(Number(r) || RIGHT.initial, RIGHT.min, RIGHT.max)

  // A side may only grow into space the chat can spare at the other side's
  // current width, so the stored size never runs ahead of what is drawn.
  const room = (other: HTMLDivElement | null) => (root.current?.clientWidth ?? 0) - 2 * HANDLE - CENTER_MIN - (other?.offsetWidth ?? 0)
  const sizeLeft = (v: number) => setL(Math.round(clamp(v, LEFT.min, Math.min(LEFT.max, room(rightEl.current)))))
  const sizeRight = (v: number) => setR(Math.round(clamp(v, RIGHT.min, Math.min(RIGHT.max, room(leftEl.current)))))

  return (
    <div className="playground-panes flex min-h-0 flex-1 flex-col">
      <div className="pane-switch mb-2 hidden flex-wrap items-center gap-1">
        {(['threads', 'inspect', 'chat'] as const).map((item) => (
          <button key={item} type="button" aria-pressed={pane === item} onClick={() => onPane(item)}
            className="rounded-ctl px-2 py-1 text-sm hover:bg-hover aria-pressed:bg-accent aria-pressed:text-on-primary">
            {t('playground.' + item)}
          </button>
        ))}
        <span title={agent} className="min-w-0 flex-1 truncate text-right text-sm">{agent}</span>
      </div>
      <div
        ref={root}
        className="pane-layout grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]"
        style={{
          minWidth: LEFT.min + CENTER_MIN + RIGHT.min + 2 * HANDLE,
          gridTemplateColumns: `minmax(${LEFT.min}px, ${lw}px) ${HANDLE}px minmax(${CENTER_MIN}px, 1fr) ${HANDLE}px minmax(${RIGHT.min}px, ${rw}px)`,
        }}
      >
        <div ref={leftEl} data-active={pane === 'threads'} className="flex min-h-0 min-w-0 flex-col">
          {left}
        </div>
        <Handle
          onDrag={(x) => root.current && sizeLeft(x - root.current.getBoundingClientRect().left - HANDLE / 2)}
          onNudge={(dx) => sizeLeft((leftEl.current?.offsetWidth ?? lw) + dx)}
          onReset={() => setL(LEFT.initial)}
        />
        <div data-active={pane === 'inspect'} className="flex min-h-0 min-w-0 flex-col">{center}</div>
        <Handle
          onDrag={(x) => root.current && sizeRight(root.current.getBoundingClientRect().right - x - HANDLE / 2)}
          onNudge={(dx) => sizeRight((rightEl.current?.offsetWidth ?? rw) - dx)}
          onReset={() => setR(RIGHT.initial)}
        />
        <div ref={rightEl} data-active={pane === 'chat'} className="flex min-h-0 min-w-0 flex-col">
          {right}
        </div>
      </div>
    </div>
  )
}
