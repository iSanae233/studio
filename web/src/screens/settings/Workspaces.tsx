import { useEffect, useState } from 'react'
import { Download, FolderOpen, Plus, Power, ScrollText, Square } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import { Button, Checkbox, Field, IconButton, Input, Section, StatusChip } from '@/components/ui'
import { t } from '@/i18n'
import { useStudioShell } from '@/lib/studioShell'
import { openFolder, workspaces, type WorkspaceStatus } from '@/lib/desktop'
import { useSession } from '@/state/session'
import { confirm, confirmDiscardIfDirty } from '@/state/ui'
import { DeployAgent } from './DeployAgent'

export function Workspaces({ disabled = false, onBusy, onAvailable }: {
  disabled?: boolean
  onBusy?: (value: boolean) => void
  onAvailable?: (available: boolean) => void
}) {
  const navigate = useNavigate()
  const client = useSession((s) => s.client)
  const current = client?.workspace
  const shell = useStudioShell()
  const [status, setStatus] = useState<WorkspaceStatus>()
  const [name, setName] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [installed, setInstalled] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const refresh = () => void workspaces.list().then((s) => {
      if (!live) return
      setStatus(s)
      onAvailable?.(s.available)
    }).catch((err) => { if (live) setError(errorMessage(err)) })
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [onAvailable])
  if (!status?.available) return error ? <p role="alert">{error}</p> : null

  async function run(action: () => Promise<void>) {
    onBusy?.(true)
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(errorMessage(err))
      await workspaces.list().then(setStatus).catch(() => {})
    } finally {
      onBusy?.(false)
      setBusy(false)
    }
  }

  function open(id: string, create = false) {
    void run(async () => {
      if (!(await confirmDiscardIfDirty())) return
      setStatus(await (create ? workspaces.create(id) : workspaces.open(id)))
      if (useSession.getState().client !== client) return
      await useSession.getState().connect('studio://' + id, '', { remember: false, viaProxy: true })
      setName('')
      if (useSession.getState().client?.workspace === id) navigate('/overview', { replace: true })
    })
  }

  function stop(id: string) {
    void run(async () => {
      if (current === id && !(await confirmDiscardIfDirty())) return
      if (!(await confirm({ title: t('workspace.stop', { name: id }), message: t('workspace.stopNote'), danger: true, confirmLabel: t('workspace.stopAction') }))) return
      setStatus(await workspaces.stop(id))
      if (useSession.getState().client?.workspace === id) useSession.getState().disconnect()
    })
  }

  const running = status.items.some((item) => item.running)
  const first = !status.items.length
  const id = name ?? (first ? 'personal' : '')
  const valid = /^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) && !status.items.some((item) => item.name === id)
  return (
    <Section title={t('workspace.title')} className={client ? 'col-span-full' : 'p-2'} subtitle={client ? t('workspace.intro') : undefined}>
      {!client && <p className="mb-3 text-sm text-muted">{t('workspace.intro')}</p>}
      <fieldset disabled={busy || disabled} className="flex min-w-0 flex-col gap-3">
        {status.missing_msb ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Button size="sm" icon={Download} onClick={() => void run(async () => {
              setStatus(await workspaces.installMicrosandbox())
              setInstalled(true)
            })}>{t('workspace.installMSB', { version: status.missing_msb })}</Button>
            <span>{t('workspace.installMSBHint')}</span>
          </div>
        ) : installed && running && <p role="status" className="text-xs text-muted">{t('workspace.restartMSB')}</p>}
        {status.items.map((item) => (
          <div key={item.name} className="rounded-ctl border border-line p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="min-w-0 flex-1 truncate" title={item.path}>{item.name}</strong>
              <StatusChip tone={item.running ? 'success' : 'neutral'}>{t(item.running ? 'workspace.running' : 'workspace.stopped')}</StatusChip>
              <IconButton icon={FolderOpen} label={t('workspace.folder')} onClick={() => void run(async () => {
                if (!(await openFolder(item.path)).ok) throw new Error(item.path)
              })} />
              {item.running && <IconButton icon={Square} label={t('workspace.stop', { name: item.name })} onClick={() => stop(item.name)} />}
              {item.name === current && item.running
                ? <Button size="sm" icon={ScrollText} onClick={() => navigate('/logs')}>{t('nav.logs')}</Button>
                : <Button size="sm" onClick={() => open(item.name)}>{t('workspace.open')}</Button>}
            </div>
            {item.name === current && item.running && shell && (
              <p role="status" className="mt-1 text-xs text-muted">{shell.message}</p>
            )}
            {item.error && <p className="mt-1 break-words text-xs text-danger">{item.error}</p>}
          </div>
        ))}
        <Field label={t('workspace.name')}>
          <div className="flex items-center gap-2">
            <Input aria-label={t('workspace.name')} className="min-w-0 flex-1" value={id} maxLength={48} placeholder="personal" onChange={(e) => setName(e.target.value.toLowerCase())}
              onKeyDown={(e) => { if (e.key === 'Enter' && valid) open(id, true) }} />
            <Button icon={Plus} variant={first ? 'primary' : 'default'} disabled={!valid} loading={busy} onClick={() => open(id, true)}>
              {t(first ? 'workspace.start' : 'workspace.create')}
            </Button>
          </div>
        </Field>
        {id && !valid && <p className="text-xs text-muted">{t('workspace.invalid')}</p>}
        {error && <p role="alert" className="break-words text-sm text-danger">{error}</p>}
        {!first && <Checkbox label={t('workspace.background')} hint={t('workspace.backgroundHint')} checked={status.background}
          onChange={(v) => void run(async () => setStatus(await workspaces.background(v)))} />}
        {running && status.background && <Button icon={Power} onClick={() => void run(async () => {
          if (await confirmDiscardIfDirty() && await confirm({ title: t('workspace.quit'), message: t('workspace.stopNote'), danger: true, confirmLabel: t('workspace.quit') })) await workspaces.quit()
        })}>{t('workspace.quit')}</Button>}
        {client && <span className="text-xs text-faint">Sandclave · {status.version}</span>}
      </fieldset>
      {client && current && status.items.some((item) => item.name === current && item.running) && <DeployAgent key={current} client={client} />}
    </Section>
  )
}
