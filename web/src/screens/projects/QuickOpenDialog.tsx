import { useMemo, useState } from 'react'
import { FileCode2, FlaskConical, Play } from 'lucide-react'
import { Input, Modal } from '@/components/ui'
import { t } from '@/i18n'

export interface QuickOpenItem {
  id: string
  kind: 'file' | 'symbol' | 'scenario' | 'command'
  label: string
  detail?: string
  onSelect: () => void
}

export function QuickOpenDialog({
  open,
  items,
  onClose,
}: {
  open: boolean
  items: QuickOpenItem[]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 30)
    return items.filter((it) => it.label.toLowerCase().includes(q) || (it.detail ?? '').toLowerCase().includes(q)).slice(0, 30)
  }, [items, query])

  return (
    <Modal open={open} onClose={onClose} title={t('projects.quickOpen.title')} width={520}>
      <div className="space-y-2">
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('projects.quickOpen.placeholder')}
        />
        <div className="max-h-64 overflow-y-auto divide-y divide-line/50">
          {filtered.length === 0 ? (
            <div className="py-4 text-center text-xs text-faint">{t('projects.quickOpen.empty')}</div>
          ) : (
            filtered.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => {
                  it.onSelect()
                  onClose()
                }}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs hover:bg-hover"
              >
                {it.kind === 'scenario' ? (
                  <FlaskConical className="size-3.5 shrink-0 text-accent" />
                ) : it.kind === 'command' ? (
                  <Play className="size-3.5 shrink-0 text-accent" />
                ) : (
                  <FileCode2 className="size-3.5 shrink-0 text-muted" />
                )}
                <span className="min-w-0 flex-1 truncate font-mono text-text">{it.label}</span>
                {it.detail && <span className="text-[11px] text-faint">{it.detail}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
