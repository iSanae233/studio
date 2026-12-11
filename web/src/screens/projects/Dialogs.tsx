import { useState } from 'react'
import type { ScriptPackage, StudioProject } from '@/api/types'
import { Button, Checkbox, Field, Input, Modal, Textarea } from '@/components/ui'
import { t } from '@/i18n'

export function NewProjectDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  onCreate: (name: string, description: string, scaffold: boolean) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [scaffold, setScaffold] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async () => {
    const trimmed = name.trim()
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
      setErr(t('projects.nameInvalid'))
      return
    }
    setBusy(true)
    setErr('')
    try {
      await onCreate(trimmed, desc.trim(), scaffold)
      setName('')
      setDesc('')
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('projects.newProjectTitle')}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            {t('projects.createProject')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('common.name')} error={err || undefined}>
          <Input mono value={name} onChange={(e) => setName(e.target.value)} placeholder="research-team" autoFocus />
        </Field>
        <Field label={t('projects.descriptionLabel')}>
          <Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t('projects.descriptionPlaceholder')} />
        </Field>
        <Checkbox checked={scaffold} onChange={setScaffold} label={t('projects.scaffoldTeam')} />
      </div>
    </Modal>
  )
}

export function ProjectSettingsDialog({
  open,
  project,
  allPackages,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean
  project: StudioProject | null
  allPackages: ScriptPackage[]
  onClose: () => void
  onSave: (name: string, description: string, packages: string[]) => Promise<void>
  onDelete: (name: string) => Promise<void>
}) {
  const [desc, setDesc] = useState(project?.description ?? '')
  const [pkgs, setPkgs] = useState<string[]>(project?.packages ?? [])
  const [busy, setBusy] = useState(false)

  if (!project) return null

  const togglePkg = (name: string, checked: boolean) => {
    setPkgs((prev) => (checked ? [...new Set([...prev, name])] : prev.filter((p) => p !== name)))
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('projects.settingsTitle', { name: project.name })}
      footer={
        <div className="flex w-full items-center justify-between">
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onDelete(project.name)
                onClose()
              } finally {
                setBusy(false)
              }
            }}
          >
            {t('common.delete')}
          </Button>
          <div className="flex gap-2">
            <Button onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await onSave(project.name, desc.trim(), pkgs)
                  onClose()
                } finally {
                  setBusy(false)
                }
              }}
            >
              {t('common.save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('projects.descriptionLabel')}>
          <Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Field label={t('projects.linkedPackages')}>
          {allPackages.length === 0 ? (
            <div className="text-xs text-muted">{t('projects.noPackagesAvailable')}</div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {allPackages.map((p) => (
                <Checkbox
                  key={p.name}
                  mono
                  checked={pkgs.includes(p.name)}
                  onChange={(c) => togglePkg(p.name, c)}
                  label={p.name}
                />
              ))}
            </div>
          )}
        </Field>
      </div>
    </Modal>
  )
}

export type NewResourceKind = 'agent' | 'spawn' | 'loop-file' | 'package' | 'package-file'

export function NewResourceDialog({
  open,
  kind,
  targetName,
  onClose,
  onSubmit,
}: {
  open: boolean
  kind: NewResourceKind
  targetName?: string
  onClose: () => void
  onSubmit: (value: string) => Promise<void>
}) {
  const [val, setVal] = useState(kind === 'loop-file' ? 'lib/helpers.ts' : kind === 'package-file' ? 'helpers.ts' : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const titleKey =
    kind === 'agent'
      ? 'projects.newAgent'
      : kind === 'spawn'
        ? 'projects.newSpawn'
        : kind === 'loop-file'
          ? 'projects.addLoopFile'
          : kind === 'package'
            ? 'projects.newPackage'
            : 'projects.addPackageFile'

  const submit = async () => {
    const trimmed = val.trim()
    if (!trimmed) {
      setErr(t('projects.valueRequired'))
      return
    }
    setBusy(true)
    setErr('')
    try {
      await onSubmit(trimmed)
      setVal('')
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={targetName ? `${t(titleKey)} (${targetName})` : t(titleKey)}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            {t('common.add')}
          </Button>
        </>
      }
    >
      <Field label={kind === 'loop-file' || kind === 'package-file' ? t('projects.filePathLabel') : t('common.name')} error={err || undefined}>
        <Input
          mono
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder={kind === 'loop-file' ? 'lib/helpers.ts' : kind === 'package-file' ? 'helpers.ts' : 'worker'}
          autoFocus
        />
      </Field>
    </Modal>
  )
}
