// What both halves of the Tenancy screen (groups, memory pools) work from.
import { useState, type ReactNode } from 'react'
import { Keyboard, Users } from 'lucide-react'
import type { Group, Pool } from '@/api/types'
import { Button, CopyButton, IconButton, Input, Select, Modal, Banner } from '@/components/ui'
import { t } from '@/i18n'
import type { Notice } from '../users/helpers'

/** The registry as loaded, plus the names the pickers and labels draw on. */
export interface Directory {
  groups: Group[]
  pools: Pool[]
  /** Known profile ids with display names alongside UUIDs for datalist pickers. */
  userOptions: Array<{ value: string; label: string }>
  /** Configured (non-spawn) agent names. */
  agents: string[]
  /** A tenant uuid with its display name when one is known. */
  who: (id: string | undefined) => string
}

/** Keep the stable ID as the value, even if people have identical names.
 * Direct entry is still available without an identity directory. */
export function UserPicker({ dir, value, onChange, label, disabled, everyone }: {
  dir: Directory
  value: string
  onChange: (id: string) => void
  label: string
  disabled?: boolean
  everyone?: string
}) {
  const [manual, setManual] = useState(false)
  const options = everyone ? [{ value: '*', label: everyone }, ...dir.userOptions] : dir.userOptions
  const typing = manual || !options.length
  return (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">
        {typing ? (
          <Input aria-label={label} placeholder={t('identity.enterID')} value={value} disabled={disabled}
            onChange={e => onChange(e.target.value.replaceAll('*', ''))} />
        ) : (
          <Select aria-label={label} placeholder={everyone ? t('tenancy.pools.audience') : label} options={options} value={value} onChange={onChange} disabled={disabled} />
        )}
      </div>
      {options.length > 0 && <IconButton icon={typing ? Users : Keyboard} disabled={disabled}
        label={t(typing ? 'identity.pick' : 'identity.enterID')} onClick={() => { onChange(''); setManual(!typing) }} />}
    </div>
  )
}

export interface PaneProps {
  dir: Directory
  selected: string
  onSelect: (id: string) => void
  /** Bumped by a full reload, so an open detail refetches with the lists. */
  rev: number
  /** Reloads the lists and whatever detail is open. */
  reloadAll: () => void
  notify: (notice: Notice | null) => void
}

/** A tenant (or any) uuid: readable label, monospace, with the full id one click away. */
export function Ident({ label, id, what }: { label: string; id: string; what: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate font-mono text-xs" title={id}>
        {label}
      </span>
      {id !== '' && <CopyButton text={id} what={what} />}
    </span>
  )
}

/** A form in a modal with Cancel and one primary action. */
export function FormModal({
  title,
  subtitle,
  okLabel,
  busy,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  subtitle: string
  okLabel: string
  busy: boolean
  error: string
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!busy}
      width={580}
      title={title}
      subtitle={subtitle}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" className="min-w-28" loading={busy} onClick={onSubmit}>
            {okLabel}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) onSubmit()
        }}
      >
        {children}
        {error && <Banner tone="danger">{error}</Banner>}
        {/* Lets Enter in a field submit the form. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
