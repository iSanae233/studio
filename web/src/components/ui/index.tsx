// The component kit. Every screen is built from these, so spacing, radii and
// tones stay consistent.
import {
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Copy, Info, Loader2, RotateCw, Search, X, type LucideIcon } from 'lucide-react'
import { featureOff, errorMessage } from '@/api/client'
import { copyText, humanCount } from '@/lib/format'
import { toast, type Tone } from '@/state/ui'
import { t } from '@/i18n'
import sandclaveSquareUrl from '../../../../assets/sandclave-square.svg'
import sandclaveBannerRaw from '../../../../assets/sandclave-banner.svg?raw'
import { CONTROL, cx } from './control'
import { Select, ComboInput, type Option, type SelectProps, type ComboOption, type ComboInputProps } from './Select'

export { cx }
export { Select, ComboInput, type Option, type SelectProps, type ComboOption, type ComboInputProps }
export type { Tone }

// ---- tones ------------------------------------------------------------------

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-muted',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
}
const TONE_BG: Record<Tone, string> = {
  neutral: 'bg-surface2',
  accent: 'bg-tone-accent',
  success: 'bg-tone-success',
  warning: 'bg-tone-warning',
  danger: 'bg-tone-danger',
}
const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-muted',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
}
const TONE_BORDER: Record<Tone, string> = {
  neutral: 'border-line',
  accent: 'border-accent/50',
  success: 'border-success/50',
  warning: 'border-warning/50',
  danger: 'border-danger/50',
}

export const toneText = (tone: Tone) => TONE_TEXT[tone]
export const toneBg = (tone: Tone) => TONE_BG[tone]

// ---- buttons ----------------------------------------------------------------

type ButtonVariant = 'primary' | 'default' | 'ghost' | 'danger'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
  icon?: LucideIcon
  loading?: boolean
}

const BTN_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-primary font-medium hover:brightness-105 active:brightness-95 border-transparent',
  default:
    'bg-surface text-text font-medium hover:bg-hover active:bg-pressed border-line aria-pressed:border-accent/60 aria-pressed:bg-accent-dim/40 aria-pressed:text-text aria-pressed:hover:border-accent aria-pressed:hover:bg-accent-dim/60',
  ghost: 'bg-transparent text-muted font-medium hover:bg-hover hover:text-text active:bg-pressed border-transparent',
  danger: 'bg-transparent text-danger font-medium hover:bg-tone-danger active:bg-tone-danger border-danger/40',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', icon: Icon, loading, className, children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-ctl border transition-[background-color,border-color,color,filter,opacity] duration-100',
        size === 'sm' ? 'h-7 px-2.5 text-sm' : 'h-[1.875rem] px-3 text-base',
        BTN_VARIANT[variant],
        'disabled:opacity-50',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : Icon ? <Icon className="size-3.5" strokeWidth={2} /> : null}
      {children}
    </button>
  )
})

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: LucideIcon
  /** Tooltip and accessible name. */
  label: string
  tone?: Tone
  size?: 'sm' | 'md'
  loading?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, tone = 'neutral', size = 'md', loading, className, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-ctl border border-transparent text-muted transition-colors duration-100 hover:bg-hover active:bg-pressed aria-pressed:border-accent/60 aria-pressed:bg-accent-dim/40 aria-pressed:text-text aria-pressed:hover:border-accent aria-pressed:hover:bg-accent-dim/60 disabled:opacity-40',
        size === 'sm' ? 'size-6' : 'size-[1.875rem]',
        tone === 'danger' ? 'hover:text-danger' : 'hover:text-text',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} strokeWidth={1.9} />}
    </button>
  )
})

export interface SplitOption {
  label: string
  /** One line under the label saying what the choice does. */
  hint?: string
  /** Shown checked: the choice the main button currently runs. */
  checked?: boolean
  onSelect: () => void
}

/**
 * A primary button with a menu of alternatives on its chevron, like a merge
 * button: the main half runs the current choice, a pick from the menu runs
 * that choice (and the caller usually makes it the new default).
 */
export function SplitButton({
  label,
  icon: Icon,
  onClick,
  options,
  menuLabel,
  disabled,
  className,
}: {
  label: ReactNode
  icon?: LucideIcon
  onClick: () => void
  options: SplitOption[]
  /** Accessible name of the chevron. */
  menuLabel: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    // Capture, so Escape closes the menu without also leaving the screen.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  const half =
    'inline-flex h-[1.875rem] items-center justify-center bg-accent text-on-primary transition-[filter,opacity] duration-100 hover:brightness-105 active:brightness-95 disabled:opacity-50'
  return (
    <div ref={ref} className={cx('relative inline-flex shrink-0', className)}>
      <button type="button" disabled={disabled} onClick={onClick} className={cx(half, 'min-w-0 flex-1 gap-1.5 whitespace-nowrap rounded-l-ctl pl-3 pr-2.5 text-base font-medium')}>
        {Icon && <Icon className="size-3.5" strokeWidth={2} />}
        {label}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label={menuLabel}
        title={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cx(half, 'w-7 rounded-r-ctl border-l border-on-primary/25')}
      >
        <ChevronDown className="size-3.5" strokeWidth={2} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-40 w-64 animate-pop-in rounded-card border border-line bg-float p-1 shadow-float">
          {options.map((o) => (
            <button
              key={o.label}
              type="button"
              role="menuitemradio"
              aria-checked={!!o.checked}
              onClick={() => {
                setOpen(false)
                o.onSelect()
              }}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover"
            >
              <Check className={cx('mt-0.5 size-3.5 shrink-0 text-accent', !o.checked && 'invisible')} />
              <span className="min-w-0 flex-1">
                <span className="block text-base">{o.label}</span>
                {o.hint && <span className="block text-sm text-muted">{o.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function CopyButton({ text, what: whatProp, size = 'sm', className }: { text: string; what?: string; size?: 'sm' | 'md'; className?: string }) {
  const [done, setDone] = useState(false)
  const what = whatProp ?? t('common.value')
  return (
    <IconButton
      icon={done ? Check : Copy}
      label={t('common.copyWhat', { what })}
      size={size}
      className={className}
      onClick={async (e) => {
        e.stopPropagation()
        if (await copyText(text)) {
          setDone(true)
          toast(t('common.copiedWhat', { what }), 'success')
          setTimeout(() => setDone(false), 1200)
        } else {
          toast(t('common.copyFailed'), 'danger')
        }
      }}
    />
  )
}

// ---- form controls ----------------------------------------------------------

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean
  invalid?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ mono, invalid, className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      spellCheck={false}
      autoComplete="off"
      className={cx(CONTROL, mono && 'font-mono text-xs', invalid && 'border-danger focus:border-danger focus:ring-danger/20', className)}
      {...rest}
    />
  )
})

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean
  invalid?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { mono, invalid, className, rows = 4, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      spellCheck={false}
      className={cx(
        CONTROL,
        'h-auto resize-y py-2 leading-relaxed',
        mono && 'font-mono text-xs',
        invalid && 'border-danger focus:border-danger focus:ring-danger/20',
        className,
      )}
      {...rest}
    />
  )
})

export function Checkbox({
  checked,
  onChange,
  label,
  hint,
  disabled,
  mono,
  wrap,
  className,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  hint?: ReactNode
  disabled?: boolean
  mono?: boolean
  wrap?: boolean
  className?: string
}) {
  return (
    <label className={cx('group flex min-w-0 select-none items-start gap-2', disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer', className)}>
      <span className="relative mt-[2px] flex size-[0.9375rem] shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 cursor-[inherit] appearance-none rounded-[4px] border border-faint bg-bg transition-colors checked:border-accent checked:bg-accent group-hover:border-muted checked:group-hover:border-accent"
        />
        <Check className="pointer-events-none relative size-3 text-on-primary opacity-0 peer-checked:opacity-100" strokeWidth={3} />
      </span>
      {(label || hint) && (
        <span className="min-w-0 flex-1">
          {label && <span className={cx('block text-base text-text', wrap ? 'break-words' : 'truncate', mono && 'font-mono text-xs')}>{label}</span>}
          {hint && <span className="block break-words text-xs text-muted">{hint}</span>}
        </span>
      )}
    </label>
  )
}

export function Segmented<V extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: V
  onChange: (v: V) => void
  options: { value: V; label: ReactNode; disabled?: boolean; title?: string }[]
  className?: string
}) {
  return (
    <div className={cx('inline-flex max-w-full overflow-x-auto rounded-ctl border border-line bg-bg p-0.5', className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'h-6 shrink-0 whitespace-nowrap rounded-[6px] px-2.5 text-xs font-medium transition-colors duration-100 disabled:opacity-40',
            o.value === value ? 'bg-accent text-on-primary' : 'text-muted hover:bg-hover hover:text-text',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A label over a control, with an optional hint or error beneath. */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  children: ReactNode
  className?: string
}) {
  const autoId = useId()
  let control = children
  let labelFor: string | undefined
  if (isValidElement(children)) {
    const props = children.props as { id?: string }
    const isLabelable =
      children.type === Input ||
      children.type === Textarea ||
      children.type === Select ||
      children.type === ComboInput ||
      children.type === 'input' ||
      children.type === 'textarea' ||
      children.type === 'select'
    if (props.id) {
      labelFor = props.id
    } else if (isLabelable) {
      labelFor = autoId
      control = cloneElement(children as ReactElement<{ id?: string }>, { id: autoId })
    }
  }
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={labelFor} className="min-w-0 break-words text-xs font-medium text-muted">
        {label}
      </label>
      {control}
      {error ? <span className="min-w-0 break-words text-xs text-danger">{error}</span> : hint ? <span className="min-w-0 break-words text-xs leading-snug text-faint">{hint}</span> : null}
    </div>
  )
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  className,
  autoFocus,
  size = 'md',
  inputRef,
  onKeyDown,
  'aria-label': ariaLabel,
  invalid,
  name,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  autoFocus?: boolean
  size?: 'sm' | 'md'
  inputRef?: RefObject<HTMLInputElement | null>
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>
  'aria-label'?: string
  invalid?: boolean
  name?: string
}) {
  const fallbackRef = useRef<HTMLInputElement>(null)
  const resolvedRef = inputRef ?? fallbackRef
  return (
    <div className={cx('relative min-w-0', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
      <input
        ref={resolvedRef}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder ?? t('common.filter')}
        aria-label={ariaLabel}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        className={cx(
          CONTROL,
          size === 'sm' && 'h-7 text-sm',
          invalid && 'border-danger focus:border-danger focus:ring-danger/20',
          'pl-8 pr-7',
        )}
      />
      {value !== '' && (
        <button
          type="button"
          aria-label={t('common.clear')}
          onClick={() => {
            onChange('')
            resolvedRef.current?.focus()
          }}
          className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-ctl text-faint transition-colors duration-100 hover:bg-hover hover:text-text"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

// ---- badges -----------------------------------------------------------------

// Chip text colour: a tag is information, not decoration, so only the tones
// that ask for attention colour it. Accent and success read as plain text.
const CHIP_TEXT: Record<Tone, string> = {
  neutral: 'text-muted',
  accent: 'text-text',
  success: 'text-text',
  warning: 'text-warning',
  danger: 'text-danger',
}

/** A small tag for an identifier: a type, a capability, a model. */
export function Chip({ tone = 'neutral', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title ?? (typeof children === 'string' ? children : undefined)}
      className={cx(
        'inline-flex h-[1.125rem] min-w-0 max-w-full shrink-0 items-center overflow-hidden rounded bg-surface2 px-1.5 font-mono text-xs leading-none',
        CHIP_TEXT[tone],
        className,
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

/** A state: a coloured dot and a word. No pill — the dot carries the colour. */
export function StatusChip({ tone = 'neutral', children, pulse, className }: { tone?: Tone; children: ReactNode; pulse?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex min-w-0 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap text-sm leading-none text-muted', className)}>
      <span className={cx('size-1.5 shrink-0 rounded-full', TONE_DOT[tone], pulse && 'animate-pulse')} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

export function Dot({ tone = 'neutral', pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  return <span className={cx('inline-block size-2 shrink-0 rounded-full', TONE_DOT[tone], pulse && 'animate-pulse', className)} />
}

export function Chips({ items, tone = 'neutral', max }: { items: string[]; tone?: Tone; max?: number }) {
  const shown = max && items.length > max ? items.slice(0, max) : items
  const extra = items.length - shown.length
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
      {shown.map((it) => (
        <Chip key={it} tone={tone}>
          {it}
        </Chip>
      ))}
      {extra > 0 && <Chip title={items.slice(shown.length).join(', ')}>+{extra}</Chip>}
    </span>
  )
}

/** A keyboard shortcut drawn as a keycap. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cx('inline-flex h-[1.125rem] shrink-0 items-center rounded border border-line bg-surface2 px-1.5 font-mono text-xs leading-none text-muted', className)}>
      {children}
    </kbd>
  )
}

export function Avatar({ letter, size = 30, className }: { letter: string; size?: number; className?: string }) {
  return (
    <span
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-surface2 font-semibold text-muted', className)}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {letter}
    </span>
  )
}

// ---- surfaces ---------------------------------------------------------------

/** A card. `flush` removes the padding for lists and tables that draw their own. */
export function Panel({ children, className, flush }: { children: ReactNode; className?: string; flush?: boolean }) {
  return <div className={cx('min-w-0 rounded-card border border-line bg-surface', !flush && 'p-3', className)}>{children}</div>
}

/** A titled card: heading, optional one-line explanation and a trailing action. */
export function Section({
  title,
  subtitle,
  action,
  children,
  className,
  flush,
}: {
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  children?: ReactNode
  className?: string
  /** Lets the content reach the card's edges (tables). */
  flush?: boolean
}) {
  return (
    <section className={cx('flex min-w-0 flex-col rounded-card border border-line bg-surface', className)}>
      <header className="flex min-h-10 items-center gap-2 px-3 py-2">
        <h3 className="min-w-0 truncate text-base font-semibold text-text">{title}</h3>
        {subtitle && <Hint text={subtitle} />}
        <div className="flex-1" />
        {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
      </header>
      {children !== undefined && <div className={cx('min-w-0', flush ? 'pb-1' : 'px-3 pb-3')}>{children}</div>}
    </section>
  )
}

export function Banner({ tone = 'danger', children, onClose, className }: { tone?: Tone; children: ReactNode; onClose?: () => void; className?: string }) {
  if (children === null || children === undefined || children === '') return null
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx('flex items-start gap-2 rounded-ctl border py-2 pl-3 pr-2 text-sm leading-snug', TONE_BG[tone], TONE_BORDER[tone], TONE_TEXT[tone], className)}
    >
      <span className={cx('mt-0.5 w-[3px] shrink-0 self-stretch rounded-full', TONE_DOT[tone])} />
      <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{children}</div>
      {onClose && (
        <button type="button" aria-label={t('common.dismiss')} onClick={onClose} className="rounded p-0.5 opacity-70 hover:opacity-100">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-4 animate-spin text-muted', className)} />
}

export function Loading({ text, className }: { text?: string; className?: string }) {
  return (
    <div className={cx('flex items-center justify-center gap-2 py-10 text-muted', className)}>
      <Spinner />
      <span>{text ?? t('common.loading')}</span>
    </div>
  )
}

const sandclaveBannerMarkup = sandclaveBannerRaw.replace(/<style>[\s\S]*?<\/style>/, '')

/** The Sandclave square mark, the same in every palette and theme. */
export function Logo({ size = 22, className }: { size?: number; className?: string }) {
  return <img src={sandclaveSquareUrl} width={size} height={size} alt="" aria-hidden draggable={false} className={cx('shrink-0 select-none', className)} />
}

/**
 * The Sandclave banner (mark and wordmark). The inline SVG lets the wordmark
 * (.wm) follow the active data-theme instead of the OS color scheme alone.
 */
export function BrandBanner({ height = 64, className }: { height?: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={'Sandclave'}
      style={{ height }}
      className={cx('brand-banner inline-flex select-none', className)}
      dangerouslySetInnerHTML={{ __html: sandclaveBannerMarkup }}
    />
  )
}

export function EmptyState({
  title,
  guidance,
  actionLabel,
  onAction,
  icon,
  className,
}: {
  title: string
  guidance?: ReactNode
  actionLabel?: string
  onAction?: () => void
  icon?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('flex flex-1 items-center justify-center py-12', className)}>
      <div className="flex w-full min-w-0 max-w-sm flex-col items-center gap-1.5 text-center">
        {icon}
        <div className="max-w-full break-words text-md font-semibold">{title}</div>
        {guidance && <div className="max-w-full whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">{guidance}</div>}
        {actionLabel && onAction && (
          <Button variant="primary" className="mt-3" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
      </div>
    </div>
  )
}

/** A label over a monospace value. */
export function KV({ label, value, copy, className }: { label: string; value: ReactNode; copy?: string; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="truncate text-xs text-muted" title={label}>{label}</div>
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate font-mono text-xs text-text" title={typeof value === 'string' ? value : undefined}>{value}</span>
        {copy && <CopyButton text={copy} what={label} />}
      </div>
    </div>
  )
}

/**
 * The explanation behind a heading, on demand: an info mark whose tooltip holds
 * it. A sentence under every title is useful once and noise ever after.
 */
export function Hint({ text, className }: { text: ReactNode; className?: string }) {
  const label = typeof text === 'string' ? text : undefined
  return (
    <span className={cx('group relative inline-flex shrink-0 text-faint hover:text-muted', className)} tabIndex={0} aria-label={label}>
      <Info className="size-3.5" strokeWidth={2} />
      <span
        role="tooltip"
        className="pointer-events-none absolute -left-2 top-[calc(100%+6px)] z-50 hidden w-max max-w-80 whitespace-normal break-words rounded-ctl border border-line bg-float px-2.5 py-1.5 text-sm font-normal leading-snug text-text shadow-float group-hover:block group-focus:block"
      >
        {text}
      </span>
    </span>
  )
}

// ---- page scaffold ----------------------------------------------------------

const PageEmbeddedContext = createContext(false)

export function EmbeddedPageScope({ children }: { children: ReactNode }) {
  return <PageEmbeddedContext.Provider value={true}>{children}</PageEmbeddedContext.Provider>
}

/**
 * The standard page: a header with actions, an optional meta line and banner,
 * and a body. With `scroll` (the default) the body scrolls vertically; without
 * it the body is a fixed-height flex column for split views and editors.
 */
export function Page({
  title,
  subtitle,
  actions,
  meta,
  banner,
  children,
  scroll = true,
  embedded,
  className,
}: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  meta?: ReactNode
  banner?: ReactNode
  children: ReactNode
  scroll?: boolean
  embedded?: boolean
  className?: string
}) {
  const ctxEmbedded = useContext(PageEmbeddedContext)
  const isEmbedded = embedded ?? ctxEmbedded
  const hasSubHeader = Boolean(meta || actions || banner)
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {!isEmbedded ? (
        <header className="shrink-0 border-b border-line px-5 py-2.5">
          <div className="flex min-h-[1.875rem] flex-wrap items-center gap-2">
            <h1 className="min-w-0 truncate text-lg font-semibold">{title}</h1>
            {subtitle && <Hint text={subtitle} />}
            <div className="flex-1" />
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {meta && <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">{meta}</div>}
          {banner && <div className="mt-2 flex flex-col gap-2 empty:hidden">{banner}</div>}
        </header>
      ) : (
        hasSubHeader && (
          <header className="shrink-0 border-b border-line bg-surface/20 px-5 py-2">
            {(meta || actions || subtitle) && (
              <div className="flex min-h-[1.875rem] flex-wrap items-center gap-2">
                {meta && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">{meta}</div>}
                {subtitle && <Hint text={subtitle} />}
                <div className="flex-1" />
                {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
              </div>
            )}
            {banner && <div className="mt-2 flex flex-col gap-2 empty:hidden">{banner}</div>}
          </header>
        )
      )}
      <div className={cx('min-h-0 flex-1', scroll ? 'overflow-y-auto' : 'flex flex-col overflow-hidden', 'px-5 py-3', className)}>
        {children}
      </div>
    </div>
  )
}

/**
 * Renders the three states every screen has besides its content. A subsystem
 * that is switched off on the runtime (503) reads as guidance, not an error.
 */
export function AsyncView({
  loading,
  error,
  hasData,
  retry,
  loadingText,
  offTitle,
  children,
}: {
  loading: boolean
  error: unknown
  hasData: boolean
  retry?: () => void
  loadingText?: string
  /** The empty state's title when the screen's subsystem is switched off. */
  offTitle?: string
  children: ReactNode
}) {
  if (loading && !hasData) return <Loading text={loadingText} />
  if (error && !hasData) {
    const off = featureOff(error)
    if (off) return <EmptyState title={offTitle ?? t('common.notEnabled')} guidance={off} />
    return (
      <div className="flex flex-col items-center gap-3 py-6">
        <Banner tone="danger" className="w-full">
          {errorMessage(error)}
        </Banner>
        {retry && (
          <Button icon={RotateCw} onClick={retry}>
            {t('common.retry')}
          </Button>
        )}
      </div>
    )
  }
  return <>{children}</>
}

// ---- data presentation ------------------------------------------------------

export interface Column<R> {
  key: string
  title: ReactNode
  /** CSS width (e.g. 120 or '20%'); omit for a flexible column. */
  width?: number | string
  align?: 'left' | 'right'
  mono?: boolean
  render: (row: R, index: number) => ReactNode
}

/** A dense table with a quiet header and hairline row separators. */
export function Table<R>({
  columns,
  rows,
  rowKey,
  onRowClick,
  selected,
  empty,
  className,
}: {
  columns: Column<R>[]
  rows: R[]
  rowKey: (row: R, index: number) => string
  onRowClick?: (row: R) => void
  selected?: (row: R) => boolean
  empty?: ReactNode
  className?: string
}) {
  if (rows.length === 0 && empty !== undefined) {
    return <div className="px-3 py-6 text-center text-sm text-muted">{empty}</div>
  }
  const hasAnyWidth = columns.some((c) => c.width !== undefined)
  const minWidthRem = hasAnyWidth
    ? columns.reduce((sum, c) => sum + (typeof c.width === 'number' ? c.width / 16 : c.width === undefined ? 8.5 : 0), 0)
    : 0
  return (
    <div className={cx('min-w-0 overflow-x-auto', className)}>
      <table
        className="w-full table-fixed border-collapse text-sm"
        style={minWidthRem > 0 ? { minWidth: `${minWidthRem}rem` } : undefined}
      >
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width !== undefined ? { width: typeof c.width === 'number' ? `${c.width / 16}rem` : c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                title={typeof c.title === 'string' ? c.title : undefined}
                className={cx(
                  'truncate border-b border-line px-3 py-1.5 text-xs font-medium text-faint',
                  c.align === 'right' ? 'text-right' : 'text-left',
                )}
              >
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={rowKey(row, i)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      const target = e.target as HTMLElement | null
                      if (target && target !== e.currentTarget && target.closest('button, a, input, select, textarea')) return
                      e.preventDefault()
                      onRowClick(row)
                    }
                  : undefined
              }
              className={cx(
                'border-b border-line/70 last:border-b-0',
                onRowClick && 'cursor-pointer hover:bg-hover focus:bg-hover focus:outline-none',
                selected?.(row) && 'bg-hover',
              )}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cx('truncate px-3 py-1.5 align-middle', c.align === 'right' && 'text-right tabular-nums', c.mono && 'font-mono text-xs')}
                >
                  {c.render(row, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A counter series as a polyline scaled to its own range. */
export function Sparkline({ values, height = 28, className }: { values: number[]; height?: number; className?: string }) {
  if (values.length < 2) return <div style={{ height }} className={className} />
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  // Scale to the series' own range, but never magnify a change smaller than a
  // tenth of the value: a counter ticking 4→6 should read as nearly flat.
  const span = Math.max(hi - lo, hi / 10, 1)
  const w = 100
  const h = height - 2
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(2)},${Math.max(1, h - ((v - lo) / span) * h + 1).toFixed(2)}`)
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={cx('w-full', className)} style={{ height }} aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke="var(--af-accent)" strokeOpacity="0.8" strokeWidth="1.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

/** A compact KPI: label, big value, optional sub-line, sparkline and footer. */
export function StatTile({
  label,
  value,
  sub,
  tone = 'neutral',
  spark,
  footer,
  className,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  tone?: Tone
  spark?: number[]
  footer?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('flex min-w-0 flex-col rounded-card border border-line bg-surface px-3 py-2.5', className)}>
      <div className="truncate text-xs font-medium text-muted" title={label}>{label}</div>
      <div className={cx('mt-0.5 truncate text-xl font-semibold tabular-nums', tone === 'neutral' || tone === 'accent' ? 'text-text' : TONE_TEXT[tone])}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-muted">{sub}</div>}
      {spark && <Sparkline values={spark} className="mt-1.5" />}
      {footer && <div className="mt-1.5 min-w-0">{footer}</div>}
    </div>
  )
}

/** Used against a limit; limit <= 0 renders an "unlimited" chip. */
export function Meter({
  used,
  limit,
  format = humanCount,
  showPercent = false,
  className,
}: {
  used: number
  limit: number
  format?: (n: number) => string
  showPercent?: boolean
  className?: string
}) {
  if (limit <= 0) {
    return (
      <span className={cx('inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5', className)}>
        <span className="truncate font-mono text-xs">{format(used)}</span>
        <Chip>{t('common.unlimited')}</Chip>
      </span>
    )
  }
  const frac = Math.min(used / limit, 1)
  const pct = Math.min(Math.round((used / limit) * 100), 999)
  const tone = frac >= 1 ? 'bg-danger' : frac >= 0.8 ? 'bg-warning' : 'bg-accent'
  return (
    <div className={cx('min-w-0', className)}>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface2">
        <div className={cx('h-full rounded-full transition-[width]', tone)} style={{ width: `${Math.max(frac * 100, used > 0 ? 2 : 0)}%` }} />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-xs text-muted">
        <span className="truncate">
          {format(used)} / {format(limit)}
        </span>
        {showPercent && <span className="shrink-0 tabular-nums">{pct}%</span>}
      </div>
    </div>
  )
}

export interface TabDef<V extends string> {
  id: V
  label: ReactNode
  icon?: LucideIcon
  badge?: ReactNode
}

/** An underlined tab strip. */
export function Tabs<V extends string>({
  tabs,
  value,
  onChange,
  trailing,
  className,
}: {
  tabs: TabDef<V>[]
  value: V
  onChange: (v: V) => void
  trailing?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('flex min-w-0 shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-line', className)} role="tablist">
      {tabs.map((tab, i) => {
        const active = tab.id === value
        // The first tab starts on the content edge, so its label lines up
        // with the cards and fields below the strip.
        const first = i === 0
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cx(
              'relative -mb-px flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap text-base transition-colors',
              first ? 'pl-0 pr-2.5' : 'px-2.5',
              active ? 'font-medium text-text' : 'text-muted hover:text-text',
            )}
          >
            {tab.icon && <tab.icon className="size-3.5 shrink-0" strokeWidth={2} />}
            {tab.label}
            {tab.badge}
            {active && <span className={cx('absolute bottom-0 h-0.5 rounded-full bg-accent', first ? 'left-0 right-1.5' : 'inset-x-1.5')} />}
          </button>
        )
      })}
      {trailing && <div className="ml-auto flex shrink-0 items-center gap-2 pb-1">{trailing}</div>}
    </div>
  )
}

// ---- modal ------------------------------------------------------------------

/**
 * A centered modal card. Esc and the backdrop close it; focus moves into the
 * card on open and returns to the opener on close.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  sidebar,
  detailKey,
  footer,
  width = 560,
  dismissable = true,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  /** Catalog navigation scrolls independently of the selected item. */
  sidebar?: ReactNode
  /** Reset the detail scroll position when switching catalog items. */
  detailKey?: string
  footer?: ReactNode
  width?: number
  /** False keeps the modal open on Esc/backdrop (e.g. while saving). */
  dismissable?: boolean
}) {
  const titleId = useId()
  const card = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const dismissableRef = useRef(dismissable)
  dismissableRef.current = dismissable
  useEffect(() => {
    if (!open) return
    const opener = (document.activeElement as HTMLElement | null) ?? null
    // React's autoFocus has already run by now: when it put focus inside the
    // card, that choice stands.
    const inside = !!opener && !!card.current?.contains(opener)
    if (!inside) {
      const first = card.current?.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')
      ;(first ?? card.current)?.focus()
    }
    const focusables = () =>
      Array.from(
        card.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null)
    const onKey = (e: KeyboardEvent) => {
      // With a dialog open over a modal, keys belong to the topmost one only.
      const all = document.querySelectorAll('[data-modal]')
      if (all[all.length - 1] !== backdrop.current) return
      if (e.key === 'Tab') {
        const list = focusables()
        if (list.length === 0) return
        const first = list[0]
        const last = list[list.length - 1]
        if (e.shiftKey && (document.activeElement === first || !card.current?.contains(document.activeElement))) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (document.activeElement === last || !card.current?.contains(document.activeElement))) {
          e.preventDefault()
          first.focus()
        }
        return
      }
      if (e.key !== 'Escape') return
      const activeEl = document.activeElement as HTMLElement | null
      const inCM = activeEl?.closest('.cm-editor')
      if (inCM && (inCM.querySelector('.cm-tooltip') || inCM.querySelector('.cm-panel'))) {
        return
      }
      if (document.querySelector('[data-multiselect-open], [data-dropdown-open]')) return
      e.stopImmediatePropagation()
      if (dismissableRef.current) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (!inside) opener?.focus?.()
    }
    // dismissable is read through a ref: toggling it while saving must not
    // re-run this effect and move the focus.
  }, [open])
  if (!open) return null
  return createPortal(
    <div
      ref={backdrop}
      className={cx('fixed inset-0 z-50 flex animate-fade-in items-start justify-center bg-black/55 backdrop-blur-[2px]',
        sidebar ? 'overflow-clip p-2 md:px-4 md:py-[8vh]' : 'overflow-y-auto px-4 py-[8vh]')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dismissable) onClose()
      }}
      data-modal
    >
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ width, maxWidth: '100%' }}
        className={cx('flex animate-pop-in flex-col rounded-xl border border-line bg-surface shadow-float outline-none',
          sidebar ? 'max-h-[calc(100dvh-1rem)] md:max-h-[84vh]' : 'max-h-[84vh]')}
      >
        <header className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="break-words text-lg font-semibold leading-tight">{title}</h2>
            {subtitle && <p className="mt-1 break-words text-sm leading-snug text-muted">{subtitle}</p>}
          </div>
          <IconButton icon={X} label={t('common.close')} onClick={onClose} disabled={!dismissable} />
        </header>
        {sidebar ? (
          <div className="grid h-[100dvh] min-h-0 min-w-0 md:h-[min(66vh,48rem)] grid-cols-1 grid-rows-[minmax(0,36%)_minmax(0,1fr)] border-t border-line md:grid-cols-[clamp(15rem,26%,20rem)_minmax(0,1fr)] md:grid-rows-1">
            <aside className="flex min-h-0 min-w-0 flex-col overflow-y-auto overscroll-contain border-b border-line bg-bg/40 md:border-r md:border-b-0">
              {sidebar}
            </aside>
            <div key={detailKey} className="@container min-w-0 overflow-y-auto overscroll-contain p-4 md:p-6">{children}</div>
          </div>
        ) : (
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto border-t border-line px-5 py-4">{children}</div>
        )}
        {footer && <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

/** True when a modal (or the palette) is open, so global shortcuts stand down. */
export function modalOpen(): boolean {
  return document.querySelector('[data-modal]') !== null
}

export { QRCode } from './QRCode'
export { MultiSelect, csvToList, listToCsv, filterMultiOptions, type MultiSelectOption, type MultiSelectProps } from './MultiSelect'
