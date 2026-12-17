import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { CONTROL, cx } from './control'

export type Option = string | { value: string; label: string; disabled?: boolean }

export interface NormalizedOption {
  value: string
  label: string
  disabled?: boolean
  isPlaceholder?: boolean
}

export interface SelectProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'value'> {
  value: string
  onChange: (value: string) => void
  options: Option[]
  /** Shown as a first, empty option (e.g. "deployment default"). */
  placeholder?: string
  mono?: boolean
}

export type ComboOption = string | { value: string; label?: string }

export interface ComboInputProps extends InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean
  invalid?: boolean
  options: ReadonlyArray<ComboOption>
  labelFirst?: boolean
}

export interface DropdownPosition {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
}

/** Normalizes string/object options and optionally prepends a placeholder item. */
export function normalizeSelectOptions(options: ReadonlyArray<Option>, placeholder?: string): NormalizedOption[] {
  const normalized: NormalizedOption[] = options.map((o) =>
    typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label, disabled: o.disabled },
  )
  if (placeholder !== undefined && !normalized.some((o) => o.value === '')) {
    normalized.unshift({ value: '', label: placeholder, isPlaceholder: true })
  }
  return normalized
}

/** Steps to the next non-disabled option index, wrapping around edges. */
export function nextEnabledIndex(
  options: ReadonlyArray<{ disabled?: boolean }>,
  start: number,
  delta: 1 | -1,
): number {
  const len = options.length
  if (len === 0) return -1
  let idx = start < 0 ? (delta === 1 ? 0 : len - 1) : (start + delta + len) % len
  for (let i = 0; i < len; i++) {
    if (!options[idx]?.disabled) return idx
    idx = (idx + delta + len) % len
  }
  return -1
}

/** Finds the first enabled option whose label starts with query (case-insensitive). */
export function findTypeaheadIndex(
  options: ReadonlyArray<{ label: string; disabled?: boolean }>,
  query: string,
  fromIndex: number,
): number {
  const len = options.length
  const q = query.toLowerCase()
  if (len === 0 || q === '') return -1
  const start = q.length === 1 ? (fromIndex + 1 + len) % len : Math.max(0, fromIndex)
  for (let i = 0; i < len; i++) {
    const idx = (start + i) % len
    const opt = options[idx]
    if (!opt?.disabled && opt.label.toLowerCase().startsWith(q)) return idx
  }
  return -1
}

/** Computes viewport-clamped portal coordinates, flipping upward near the bottom edge. */
export function computeDropdownPosition(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  viewportWidth: number,
  viewportHeight: number,
  minWidth = 160,
): DropdownPosition {
  const gap = 4
  const margin = 8
  const cap = 280
  const spaceBelow = viewportHeight - rect.bottom - margin - gap
  const spaceAbove = rect.top - margin - gap
  const width = Math.min(Math.max(rect.width, minWidth), Math.max(120, viewportWidth - margin * 2))
  const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin))

  if (spaceBelow < 220 && spaceAbove > spaceBelow) {
    return {
      bottom: viewportHeight - rect.top + gap,
      left,
      width,
      maxHeight: Math.max(96, Math.min(cap, spaceAbove)),
    }
  }
  return {
    top: rect.bottom + gap,
    left,
    width,
    maxHeight: Math.max(96, Math.min(cap, spaceBelow)),
  }
}

/** Filters combo suggestions by case-insensitive substring match on value or label. */
export function filterComboOptions(
  options: ReadonlyArray<ComboOption>,
  query: string,
): Array<{ value: string; label?: string }> {
  const normalized = options.map((o) => (typeof o === 'string' ? { value: o } : { value: o.value, label: o.label }))
  const q = query.trim().toLowerCase()
  if (q === '') return normalized
  return normalized.filter(
    (o) => o.value.toLowerCase().includes(q) || (o.label ? o.label.toLowerCase().includes(q) : false),
  )
}

function isPrintableKey(e: KeyboardEvent): boolean {
  return e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
}

export function Select({
  value,
  onChange,
  options,
  placeholder,
  mono,
  className,
  disabled,
  onKeyDown,
  ...rest
}: SelectProps) {
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [pos, setPos] = useState<DropdownPosition | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const typeaheadRef = useRef<{ query: string; timer: number | undefined }>({ query: '', timer: undefined })

  const items = useMemo(() => normalizeSelectOptions(options, placeholder), [options, placeholder])
  const selectedIndex = useMemo(() => items.findIndex((o) => o.value === value), [items, value])
  const selectedOption = selectedIndex >= 0 ? items[selectedIndex] : undefined
  const showingPlaceholder = value === '' && placeholder !== undefined

  const updatePos = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    setPos(computeDropdownPosition(el.getBoundingClientRect(), window.innerWidth, window.innerHeight))
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePos()
  }, [open, items.length, updatePos])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!open || activeIndex < 0) return
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  useEffect(() => {
    return () => {
      if (typeaheadRef.current.timer !== undefined) window.clearTimeout(typeaheadRef.current.timer)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onResize = () => updatePos()
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return
      updatePos()
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, updatePos])

  const initialActiveIndex = useCallback(
    (preferEnd = false): number => {
      if (selectedIndex >= 0 && !items[selectedIndex]?.disabled) return selectedIndex
      return nextEnabledIndex(items, -1, preferEnd ? -1 : 1)
    },
    [items, selectedIndex],
  )

  const commit = useCallback(
    (opt: NormalizedOption) => {
      if (opt.disabled) return
      onChange(opt.value)
      setOpen(false)
      triggerRef.current?.focus()
    },
    [onChange],
  )

  const runTypeahead = useCallback(
    (char: string) => {
      if (typeaheadRef.current.timer !== undefined) window.clearTimeout(typeaheadRef.current.timer)
      const nextQuery = typeaheadRef.current.query + char
      typeaheadRef.current.query = nextQuery
      typeaheadRef.current.timer = window.setTimeout(() => {
        typeaheadRef.current.query = ''
        typeaheadRef.current.timer = undefined
      }, 500)

      const base = open ? activeIndex : selectedIndex
      let match = findTypeaheadIndex(items, nextQuery, base)
      if (match < 0 && nextQuery.length > 1) {
        typeaheadRef.current.query = char
        match = findTypeaheadIndex(items, char, base)
      }
      if (match >= 0) setActiveIndex(match)
    },
    [activeIndex, items, open, selectedIndex],
  )

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(e)
    if (e.defaultPrevented || disabled) return

    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex(initialActiveIndex(false))
        setOpen(true)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex(initialActiveIndex(true))
        setOpen(true)
        return
      }
      if (isPrintableKey(e) && e.key !== ' ') {
        e.preventDefault()
        setOpen(true)
        runTypeahead(e.key)
      }
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(items, prev, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(items, prev, -1))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(nextEnabledIndex(items, -1, 1))
    } else if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(nextEnabledIndex(items, -1, -1))
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const opt = activeIndex >= 0 ? items[activeIndex] : undefined
      if (opt && !opt.disabled) commit(opt)
      else setOpen(false)
    } else if (e.key === 'Tab') {
      setOpen(false)
    } else if (isPrintableKey(e)) {
      e.preventDefault()
      runTypeahead(e.key)
    }
  }

  const displayLabel = selectedOption?.label ?? (value !== '' ? value : (placeholder ?? ''))

  return (
    <div ref={containerRef} className={cx('relative min-w-0', className)}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
        disabled={disabled}
        onClick={() => {
          if (disabled) return
          if (open) {
            setOpen(false)
          } else {
            setActiveIndex(initialActiveIndex(false))
            setOpen(true)
          }
        }}
        onKeyDown={handleKeyDown}
        className={cx(
          CONTROL,
          'flex cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed',
          mono && 'font-mono text-xs',
          open && 'border-accent ring-2 ring-accent/20',
          showingPlaceholder && 'text-faint',
        )}
        {...rest}
      >
        <span className="min-w-0 flex-1 truncate">{displayLabel}</span>
        <ChevronDown
          className={cx('size-3.5 shrink-0 text-faint transition-transform duration-150', open && 'rotate-180 text-muted')}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            data-dropdown-open="true"
            style={{
              position: 'fixed',
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            className="z-[60] animate-pop-in overflow-y-auto rounded-card border border-line bg-float p-1 shadow-float"
          >
            {items.map((opt, idx) => {
              const selected = opt.value === value
              const highlighted = idx === activeIndex
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  ref={(el) => {
                    optionRefs.current[idx] = el
                  }}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  aria-disabled={opt.disabled || undefined}
                  disabled={opt.disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => {
                    if (!opt.disabled) setActiveIndex(idx)
                  }}
                  onClick={() => commit(opt)}
                  className={cx(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-base transition-colors duration-75',
                    mono && 'font-mono text-xs',
                    opt.disabled
                      ? 'cursor-not-allowed opacity-45'
                      : selected && highlighted
                        ? 'bg-tone-accent font-medium text-text'
                        : selected
                          ? 'bg-tone-accent/65 font-medium text-text'
                          : highlighted
                            ? 'bg-hover text-text'
                            : opt.isPlaceholder
                              ? 'text-muted'
                              : 'text-text',
                  )}
                >
                  <Check className={cx('size-3.5 shrink-0 text-accent', selected ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}

/** A text input that suggests from a list but accepts anything (ids, uuids). */
export function ComboInput({
  options,
  labelFirst,
  mono,
  invalid,
  className,
  value,
  onChange,
  onKeyDown,
  onClick,
  disabled,
  ...rest
}: ComboInputProps) {
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [pos, setPos] = useState<DropdownPosition | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const query = typeof value === 'string' ? value : value === undefined ? '' : String(value)
  const filtered = useMemo(() => filterComboOptions(options, query), [options, query])
  const hasOptions = options.length > 0
  const showMenu = open && !disabled && filtered.length > 0

  const updatePos = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    setPos(computeDropdownPosition(el.getBoundingClientRect(), window.innerWidth, window.innerHeight))
  }, [])

  useLayoutEffect(() => {
    if (!showMenu) return
    updatePos()
  }, [showMenu, filtered.length, updatePos])

  useEffect(() => {
    if (disabled || !hasOptions) setOpen(false)
  }, [disabled, hasOptions])

  useEffect(() => {
    if (!showMenu || activeIndex < 0) return
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [showMenu, activeIndex])

  useEffect(() => {
    if (!showMenu) return
    const onResize = () => updatePos()
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return
      updatePos()
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
      setActiveIndex(-1)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      setActiveIndex(-1)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [showMenu, updatePos])

  const selectValue = useCallback(
    (nextValue: string) => {
      const event = {
        target: { value: nextValue },
        currentTarget: { value: nextValue },
      } as ChangeEvent<HTMLInputElement>
      onChange?.(event)
      setOpen(false)
      setActiveIndex(-1)
      inputRef.current?.focus()
    },
    [onChange],
  )

  return (
    <div ref={containerRef} className={cx('relative min-w-0', className)}>
      <input
        ref={inputRef}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showMenu}
        aria-controls={showMenu ? listboxId : undefined}
        aria-activedescendant={showMenu && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
        disabled={disabled}
        value={value}
        onClick={(e) => {
          onClick?.(e)
          if (!disabled && hasOptions) setOpen(true)
        }}
        onChange={(e) => {
          onChange?.(e)
          if (!disabled && hasOptions) {
            setOpen(true)
            setActiveIndex(-1)
          }
        }}
        onKeyDown={(e) => {
          if (!disabled && hasOptions) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              if (!showMenu) {
                setOpen(true)
                setActiveIndex(filtered.length > 0 ? 0 : -1)
              } else if (filtered.length > 0) {
                setActiveIndex((prev) => (prev + 1) % filtered.length)
              }
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              if (!showMenu) {
                setOpen(true)
                setActiveIndex(filtered.length > 0 ? filtered.length - 1 : -1)
              } else if (filtered.length > 0) {
                setActiveIndex((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1))
              }
              return
            }
            if (e.key === 'Enter' && showMenu && activeIndex >= 0 && filtered[activeIndex]) {
              e.preventDefault()
              selectValue(filtered[activeIndex].value)
              return
            }
            if (e.key === 'Tab') {
              setOpen(false)
              setActiveIndex(-1)
            }
          }
          onKeyDown?.(e)
        }}
        className={cx(
          CONTROL,
          mono && 'font-mono text-xs',
          invalid && 'border-danger focus:border-danger focus:ring-danger/20',
          hasOptions && 'pr-7',
        )}
        {...rest}
      />
      {hasOptions && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return
            const next = !open
            setOpen(next)
            setActiveIndex(-1)
            if (next) inputRef.current?.focus()
          }}
          className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-faint transition-colors hover:text-muted disabled:pointer-events-none"
        >
          <ChevronDown className={cx('size-3.5 transition-transform duration-150', showMenu && 'rotate-180 text-muted')} />
        </button>
      )}

      {showMenu &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            data-dropdown-open="true"
            style={{
              position: 'fixed',
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            className="z-[60] animate-pop-in overflow-y-auto rounded-card border border-line bg-float p-1 shadow-float"
          >
            {filtered.map((opt, idx) => {
              const selected = query === opt.value
              const highlighted = idx === activeIndex
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el
                  }}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectValue(opt.value)}
                  className={cx(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-base transition-colors duration-75',
                    selected && highlighted
                      ? 'bg-tone-accent font-medium text-text'
                      : selected
                        ? 'bg-tone-accent/65 font-medium text-text'
                        : highlighted
                          ? 'bg-hover text-text'
                          : 'text-text',
                  )}
                >
                  <Check className={cx('size-3.5 shrink-0 text-accent', selected ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0 flex-1 truncate">
                    <span className={cx(mono && 'font-mono text-xs')}>{labelFirst && opt.label ? opt.label : opt.value}</span>
                    {opt.label && opt.label !== opt.value && (
                      <span className="ml-2 text-xs text-muted">{labelFirst ? opt.value : opt.label}</span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}
