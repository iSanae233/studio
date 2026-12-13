// The Users screen's two modals: the per-person model and instruction layer,
// and the registration invite that is shown exactly once.
import { useEffect, useRef, useState, useMemo } from 'react'
import { Download, Save, Upload } from 'lucide-react'
import { errorMessage } from '@/api/client'
import type { BundleImportReport, Invite, Profile, UserSettings } from '@/api/types'
import { Banner, Button, CopyButton, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { t } from '@/i18n'
import { downloadBlob, orDash, shortID } from '@/lib/format'
import { useCatalog, useClient } from '@/state/session'
import { useAlive } from './helpers'

/** Mount it to open it: the form starts from the profile it was given. */
export function SettingsDialog({ profile, onClose, onSaved }: { profile: Profile; onClose: () => void; onSaved: () => void }) {
  const client = useClient()
  const catalog = useCatalog()
  const alive = useAlive()
  const [model, setModel] = useState(profile.model ?? '')
  const [instructions, setInstructions] = useState(profile.instructions_append ?? '')
  const [fallbackModels, setFallbackModels] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (catalog.models && catalog.models.length > 0) return
    const ctl = new AbortController()
    client
      .models(ctl.signal)
      .then((res) => {
        if (!ctl.signal.aborted) setFallbackModels((res.models ?? []).map((m) => m.name))
      })
      .catch(() => {})
    return () => ctl.abort()
  }, [client, catalog.models])

  // A model that has since left the registry stays selectable, so opening the
  // dialog never silently changes what the profile runs on.
  const models = useMemo(() => {
    const source = catalog.models && catalog.models.length > 0 ? catalog.models : fallbackModels
    const list = [...source]
    if (profile.model && !list.includes(profile.model)) list.push(profile.model)
    return list
  }, [catalog.models, fallbackModels, profile.model])

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const payload: UserSettings = { instructions_append: instructions }
      if (model !== (profile.model ?? '')) payload.model = model
      await client.setUserSettings(profile.user_id, payload)
    } catch (err) {
      if (alive.current) {
        setError(errorMessage(err))
        setSaving(false)
      }
      return
    }
    onSaved()
  }

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!saving}
      width={620}
      title={t('users.settings.title')}
      subtitle={t('users.settings.subtitle')}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={Save} loading={saving} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('users.settings.model')} hint={t('users.settings.modelHint')}>
          <Select value={model} onChange={setModel} options={models} placeholder={t('users.settings.agentDefault')} mono disabled={saving} />
        </Field>
        <Field label={t('users.settings.instructions')} hint={t('users.settings.instructionsHint')}>
          <Textarea mono rows={8} value={instructions} onChange={(e) => setInstructions(e.target.value)} disabled={saving} />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
      </div>
    </Modal>
  )
}

export function InviteDialog({ invite, onClose }: { invite: Invite | null; onClose: () => void }) {
  if (!invite) return null
  return (
    <Modal
      open
      dismissable={false}
      onClose={onClose}
      width={520}
      title={t('users.inviteDialog.title')}
      subtitle={t('users.inviteDialog.subtitle')}
      footer={
        <Button variant="primary" className="min-w-24" onClick={onClose} autoFocus>
          {t('common.done')}
        </Button>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 rounded-card border border-line bg-bg py-2 pl-3 pr-2">
          <code className="min-w-0 flex-1 select-all break-all font-mono text-md tracking-wide text-text">{invite.invite}</code>
          <CopyButton text={invite.invite} what={t('users.whatInviteCode')} size="md" />
        </div>
        <p className="break-words text-xs leading-snug text-faint">
          {t('users.inviteDialog.singleUse', { expires: orDash(invite.expires_in), hint: invite.hint ?? '' })}
        </p>
        <p className="text-xs leading-snug text-faint">{t('users.inviteDialog.registrationNote')}</p>
      </div>
    </Modal>
  )
}

export function ExportBundleDialog({ userId, onClose, onExported }: { userId: string; onClose: () => void; onExported: (name: string) => void }) {
  const client = useClient()
  const alive = useAlive()
  const [publicKey, setPublicKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const blob = await client.exportUserBundle(userId, publicKey.trim() || undefined)
      const name = `sandclave-user-${shortID(userId)}.zip`
      const saved = await downloadBlob(name, blob)
      if (!alive.current) return
      if (saved) onExported(saved)
      onClose()
    } catch (err) {
      if (alive.current) {
        setError(errorMessage(err))
        setBusy(false)
      }
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose()
      }}
      dismissable={!busy}
      width={540}
      title={t('users.bundle.exportTitle')}
      subtitle={t('users.bundle.exportSubtitle')}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={Download} loading={busy} onClick={submit}>
            {t('users.bundle.downloadZip')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('users.bundle.publicKey')} hint={t('users.bundle.publicKeyHint')}>
          <Input
            mono
            value={publicKey}
            placeholder={t('users.bundle.publicKeyPlaceholder')}
            onChange={(e) => setPublicKey(e.target.value)}
            disabled={busy}
          />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
      </div>
    </Modal>
  )
}

export function ImportBundleDialog({ onClose, onImported }: { onClose: () => void; onImported: (report: BundleImportReport) => void }) {
  const client = useClient()
  const alive = useAlive()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [privateKey, setPrivateKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<BundleImportReport | null>(null)

  const submit = async () => {
    if (!file) {
      setError(t('users.bundle.fileRequired'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await client.importUserBundle(file, privateKey.trim() || undefined)
      if (!alive.current) return
      setReport(res.report)
      setBusy(false)
      onImported(res.report)
    } catch (err) {
      if (alive.current) {
        setError(errorMessage(err))
        setBusy(false)
      }
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose()
      }}
      dismissable={!busy}
      width={540}
      title={t('users.bundle.importTitle')}
      subtitle={t('users.bundle.importSubtitle')}
      footer={
        report ? (
          <Button variant="primary" onClick={onClose} autoFocus>
            {t('common.done')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon={Upload} loading={busy} disabled={!file} onClick={submit}>
              {t('users.bundle.importAction')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('users.bundle.fileLabel')} hint={t('users.bundle.fileHint')}>
          <input
            ref={fileRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setError('')
            }}
          />
          <div className="flex min-w-0 items-center gap-2">
            <Button icon={Upload} onClick={() => fileRef.current?.click()} disabled={busy || !!report}>
              {t('users.bundle.chooseFile')}
            </Button>
            <span className="truncate font-mono text-xs text-muted">{file ? file.name : t('users.bundle.noFileChosen')}</span>
          </div>
        </Field>
        <Field label={t('users.bundle.privateKey')} hint={t('users.bundle.privateKeyHint')}>
          <Input
            type="password"
            autoComplete="new-password"
            mono
            value={privateKey}
            placeholder={t('users.bundle.privateKeyPlaceholder')}
            onChange={(e) => setPrivateKey(e.target.value)}
            disabled={busy || !!report}
          />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
        {report && (
          <Banner tone={((report.groups_skipped?.length ?? 0) > 0 || (report.credentials_skipped ?? 0) > 0) ? 'warning' : 'success'}>
            <div>
              {t('users.bundle.importSummary', {
                identities: report.identities,
                memory: report.memory_rows,
                files: report.files,
                credentials: report.credentials,
                groups: report.groups_added,
                dropped: report.vectors_dropped ?? 0,
              })}
            </div>
            {((report.groups_skipped?.length ?? 0) > 0 || (report.credentials_skipped ?? 0) > 0) && (
              <div className="mt-1 text-xs">
                {t('users.bundle.importSkipped', {
                  groupsSkipped: report.groups_skipped?.length ?? 0,
                  credentialsSkipped: report.credentials_skipped ?? 0,
                })}
                {(report.groups_skipped?.length ?? 0) > 0 && ` (${report.groups_skipped!.join(', ')})`}
              </div>
            )}
          </Banner>
        )}
      </div>
    </Modal>
  )
}
