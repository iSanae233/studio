import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { t } from '@/i18n'
import { splitList } from '@/lib/format'

export interface MultiSelectOption {
  value: string
  label?: string
  badge?: string
  hint?: string
}

export interface MultiSelectProps {
  value: string[]
  onChange: (next: string[]) => void
  options: ReadonlyArray<string | MultiSelectOption>
  placeholder?: string
  emptyLabel?: string
  allowCustom?: boolean
  mono?: boolean
  disabled?: boolean
  ariaLabel?: string
  className?: string
}

export function csvToList(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of splitList(raw)) {
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

export function listToCsv(items: readonly string[]): string {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    const item = raw.trim()
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out.join(', ')
}

export function filterMultiOptions(options: ReadonlyArray<MultiSelectOption>, query: string): MultiSelectOption[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...options]
  return options.filter((o) => o.value.toLowerCase().includes(q) || (o.label ?? '').toLowerCase().includes(q))
}

export interface MenuPosition {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
}

export function computeMenuPosition(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  viewportHeight: number,
  viewportWidth?: number,
): MenuPosition {
  const spaceBelow = viewportHeight - rect.bottom - 8
  const spaceAbove = rect.top - 8
  const openUp = spaceBelow < 220 && spaceAbove > spaceBelow
  const width =
    viewportWidth !== undefined
      ? Math.min(rect.width, Math.max(120, viewportWidth - 16))
      : rect.width
  const left =
    viewportWidth !== undefined
      ? Math.max(8, Math.min(rect.left, viewportWidth - width - 8))
      : rect.left
  if (openUp) {
    return {
      bottom: Math.max(8, viewportHeight - rect.top + 4),
      left,
      width,
      maxHeight: Math.max(120, Math.min(260, spaceAbove)),
    }
  }
  return {
    top: rect.bottom + 4,
    left,
    width,
    maxHeight: Math.max(120, Math.min(260, spaceBelow)),
  }
}

function normalizeOptions(options: ReadonlyArray<string | MultiSelectOption>): MultiSelectOption[] {
  const out: MultiSelectOption[] = []
  const seen = new Set<string>()
  for (const opt of options) {
    const norm: MultiSelectOption = typeof opt === 'string' ? { value: opt } : opt
    const val = norm.value.trim()
    if (!val || seen.has(val)) continue
    seen.add(val)
    out.push({ ...norm, value: val })
  }
  return out
}

export function MultiSelect({
  value,
  onChange,
  options,
  placeholder,
  emptyLabel,
  allowCustom = false,
  mono = false,
  disabled = false,
  ariaLabel,
  className = '',
}: MultiSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const normalized = useMemo(() => normalizeOptions(options), [options])
  const filtered = useMemo(() => filterMultiOptions(normalized, query), [normalized, query])
  const selectedSet = useMemo(() => new Set(value), [value])

  const trimmedQuery = query.trim()
  const canAddCustom =
    allowCustom &&
    trimmedQuery !== '' &&
    !selectedSet.has(trimmedQuery) &&
    !normalized.some((o) => o.value === trimmedQuery)

  const updatePos = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    setMenuPos(computeMenuPosition(el.getBoundingClientRect(), window.innerHeight, window.innerWidth))
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePos()
  }, [open, value.length, filtered.length, canAddCustom, updatePos])

  useEffect(() => {
    if (!open) return
    const onWin = () => updatePos()
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return
      updatePos()
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
      setQuery('')
    }
    window.addEventListener('resize', onWin)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('resize', onWin)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [open, updatePos])

  const toggleValue = (item: string) => {
    if (disabled) return
    if (selectedSet.has(item)) {
      onChange(value.filter((v) => v !== item))
    } else {
      onChange([...value, item])
    }
  }

  const addCustomValue = (item: string) => {
    const clean = item.trim()
    if (!clean || disabled) return
    if (!selectedSet.has(clean)) {
      onChange([...value, clean])
    }
    setQuery('')
  }

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <div
        onClick={() => {
          if (disabled) return
          setOpen(true)
          inputRef.current?.focus()
        }}
        className={
          'flex min-h-[1.875rem] w-full flex-wrap items-center gap-1 rounded-ctl border border-line bg-bg px-1.5 py-1 text-text transition-colors duration-100 ' +
          (disabled
            ? 'cursor-not-allowed opacity-55'
            : 'cursor-text hover:border-faint focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20')
        }
      >
        {value.map((item) => (
          <span
            key={item}
            className={
              'inline-flex max-w-full items-center gap-1 rounded border border-line bg-surface px-1.5 py-0.5 text-xs text-text ' +
              (mono ? 'font-mono' : '')
            }
          >
            <span className="min-w-0 truncate">{item}</span>
            {!disabled && (
              <button
                type="button"
                aria-label={t('common.removeItem', { item })}
                onClick={(e) => {
                  e.stopPropagation()
                  onChange(value.filter((v) => v !== item))
                }}
                className="shrink-0 rounded-sm text-muted hover:text-danger"
              >
                <X className="size-3" />
              </button>
            )}
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          aria-label={ariaLabel}
          value={query}
          placeholder={value.length === 0 ? (placeholder ?? t('common.selectPlaceholder')) : open ? t('common.filter') : ''}
          onFocus={() => {
            if (!disabled) setOpen(true)
          }}
          onChange={(e) => {
            setQuery(e.target.value)
            if (!open) setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && query === '' && value.length > 0) {
              e.preventDefault()
              onChange(value.slice(0, -1))
            } else if (e.key === 'Enter') {
              if (!open && !trimmedQuery) return
              e.preventDefault()
              if (filtered.length > 0 && trimmedQuery !== '') {
                const exact = filtered.find((o) => o.value === trimmedQuery)
                if (exact) {
                  toggleValue(exact.value)
                  setQuery('')
                  return
                }
              }
              if (canAddCustom) {
                addCustomValue(trimmedQuery)
              } else if (filtered.length === 1) {
                toggleValue(filtered[0].value)
                setQuery('')
              }
            } else if (e.key === 'Escape' && open) {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
              setQuery('')
            }
          }}
          className={
            'min-w-[72px] flex-1 bg-transparent px-1 py-0.5 text-xs text-text outline-none placeholder:text-faint ' +
            (mono ? 'font-mono' : '')
          }
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation()
            if (disabled) return
            const next = !open
            setOpen(next)
            if (next) inputRef.current?.focus()
            else setQuery('')
          }}
          className="ml-auto shrink-0 px-0.5 text-faint hover:text-muted"
        >
          <ChevronDown className={`size-3.5 transition-transform duration-150 ${open ? 'rotate-180 text-muted' : ''}`} />
        </button>
      </div>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            data-multiselect-open="true"
            style={{
              position: 'fixed',
              top: menuPos.top,
              bottom: menuPos.bottom,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
            }}
            className="z-[60] animate-pop-in overflow-y-auto rounded-card border border-line bg-float p-1 shadow-float"
          >
            {filtered.map((opt) => {
              const checked = selectedSet.has(opt.value)
              return (
                <button
                  key={opt.value}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toggleValue(opt.value)}
                  className={
                    'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ' +
                    (checked ? 'bg-tone-accent/70 text-text' : 'text-text hover:bg-hover')
                  }
                >
                  <span
                    className={
                      'mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-sm border ' +
                      (checked ? 'border-accent bg-accent text-on-primary' : 'border-faint bg-bg')
                    }
                  >
                    {checked && <Check className="size-2.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={mono ? 'truncate font-mono' : 'truncate'}>{opt.label ?? opt.value}</span>
                      {opt.badge && (
                        <span className="shrink-0 rounded border border-line bg-bg px-1 py-px text-[0.625rem] text-muted">
                          {opt.badge}
                        </span>
                      )}
                    </span>
                    {opt.hint && <span className="block truncate text-[0.6875rem] text-muted">{opt.hint}</span>}
                  </span>
                </button>
              )
            })}

            {canAddCustom && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addCustomValue(trimmedQuery)}
                className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs text-accent hover:bg-hover"
              >
                <Plus className="size-3.5 shrink-0" />
                <span className={mono ? 'truncate font-mono' : 'truncate'}>
                  {t('common.addCustom', { value: trimmedQuery })}
                </span>
              </button>
            )}

            {filtered.length === 0 && !canAddCustom && (
              <div className="px-2 py-2 text-xs text-muted">{emptyLabel ?? t('common.noMatches')}</div>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
