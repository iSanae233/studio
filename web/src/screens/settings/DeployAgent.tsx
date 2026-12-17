import { useState } from 'react'
import { CloudUpload, ExternalLink } from 'lucide-react'
import { cloudOrigin, deployment } from './deployment'
import { Client, errorMessage } from '@/api/client'
import type { AgentDetail, AgentRow, ValidateRequest } from '@/api/types'
import { Button, Checkbox, Field, Input, Select } from '@/components/ui'
import { t } from '@/i18n'
import { openExternalURL } from '@/lib/desktop'

interface Target {
  remote: Client
  id: string
  models: string[]
  agents: AgentRow[]
}

export function DeployAgent({ client }: { client: Client }) {
  const [open, setOpen] = useState(false)
  if (!open) return <Button className="mt-3" icon={CloudUpload} onClick={() => setOpen(true)}>{t('workspace.deploy')}</Button>
  return <DeploymentForm client={client} close={() => setOpen(false)} />
}

function DeploymentForm({ client, close }: { client: Client; close: () => void }) {
  const [url, setURL] = useState('')
  const [token, setToken] = useState('')
  const [target, setTarget] = useState<Target>()
  const [detail, setDetail] = useState<AgentDetail>()
  const [name, setName] = useState('')
  const [model, setModel] = useState('')
  const [review, setReview] = useState<ValidateRequest>()
  const [checked, setChecked] = useState(false)
  const [validated, setValidated] = useState<string[]>()
  const [success, setSuccess] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }

  async function load(row: AgentRow) {
    const agent = await client.agent(row.name, undefined, { spawn: row.spawn })
    if (!agent.persisted) throw new Error(t('workspace.noAgent'))
    setDetail(agent)
    setName(agent.name)
    setModel('')
  }

  async function connect() {
    const remote = new Client({ url: cloudOrigin(url), token, viaProxy: true })
    const state = await remote.state()
    if (!state.cell?.id || state.config_store !== 'cell' || !state.can_import_agent) throw new Error(t('workspace.unsupported'))
    const catalog = await remote.catalog()
    const agents = (await client.agents()).filter((a) => a.persisted)
    if (!agents.length) throw new Error(t('workspace.noAgent'))
    await load(agents[0])
    setTarget({ remote, id: state.cell.id, models: catalog.models ?? [], agents })
    setToken('')
  }

  async function validate() {
    if (!target || !review || !checked) return
    const result = await target.remote.validateAgent(review)
    if (!result.ok) throw new Error(result.errors?.join('\n') || t('workspace.invalidAgent'))
    setValidated(result.warnings ?? [])
  }

  async function deploy() {
    if (!target || !review || !validated) return
    const result = await target.remote.createCellAgent(review)
    if (!(result.ok && result.applied && result.persisted)) throw new Error(result.persist_error || t('workspace.incomplete'))
    target.remote.setToken('')
    setSuccess(true)
  }

  return (
    <fieldset disabled={busy} className="mt-4 flex min-w-0 flex-col gap-3 border-t border-line pt-3">
      <div className="flex items-center justify-between">
        <strong>{t('workspace.deploy')}</strong>
        <Button size="sm" onClick={close}>{t('common.close')}</Button>
      </div>
      {!target && <>
        <p className="text-sm text-muted">{t('workspace.endpointHint')}</p>
        <Field label={t('workspace.endpoint')}>
          <Input value={url} placeholder="https://…" onChange={(e) => setURL(e.target.value)} />
        </Field>
        <Field label={t('workspace.token')}>
          <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} disabled={!url || !token.trim()} onClick={() => void run(connect)}>{t('workspace.check')}</Button>
          <Button variant="ghost" icon={ExternalLink} onClick={() => void run(async () => {
            await openExternalURL('https://sandclave.com/app/settings')
          })}>{t('workspace.tokens')}</Button>
        </div>
      </>}
      {target && detail && <>
        <p className="break-all text-sm">{target.remote.displayURL} · {target.id}</p>
        {success ? <p role="status" className="text-success">{t('workspace.done', { name })}</p> : <>
          {!review && <>
            <Field label={t('workspace.source')}>
              <Select value={String(target.agents.findIndex((a) => a.name === detail.name && a.spawn === detail.spawn))}
                options={target.agents.map((a, i) => ({ value: String(i), label: a.name + (a.spawn ? ' (spawn)' : '') }))}
                onChange={(i) => void run(() => load(target.agents[Number(i)]))} />
            </Field>
            <Field label={t('workspace.target')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('workspace.model')}>
              <Select value={model} placeholder={detail.model || t('workspace.original')} options={target.models} onChange={setModel} />
            </Field>
            <Button disabled={!/^[a-zA-Z0-9._-]{1,64}$/.test(name)} onClick={() => void run(async () => setReview(deployment(detail, name, model)))}>
              {t('workspace.preview')}
            </Button>
          </>}
          {review && <>
            <p className="text-sm text-muted">{t('workspace.scope')}</p>
            <div className="max-h-80 overflow-auto rounded-ctl border border-line bg-bg text-xs">
              {[
                [review.name + (review.spawn ? ' (spawn)' : '') + '.yaml', review.agent_yaml],
                ...(review.instructions ? [['instructions.md', review.instructions]] : []),
                ...(review.loop ? [[review.name + '.ts', review.loop]] : []),
                ...Object.entries(review.loop_files ?? {}),
              ].map(([path, text], i) => (
                <div key={i}>
                  <div className="sticky top-0 break-all bg-surface2 px-2 py-1 font-medium">
                    {path}{path === review.loop_entry ? ' · ' + t('workspace.entry') : ''}
                  </div>
                  <pre className="whitespace-pre-wrap break-all p-2">{text}</pre>
                </div>
              ))}
            </div>
            {!validated && <Checkbox checked={checked} onChange={setChecked} label={t('workspace.review')} />}
            {validated?.map((warning, i) => <p key={i} className="text-sm text-warning">{warning}</p>)}
            {validated && <p className="text-sm">{t('workspace.activate', { name })}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { setReview(undefined); setChecked(false); setValidated(undefined); setError('') }}>{t('workspace.back')}</Button>
              <Button variant="primary" loading={busy} disabled={!checked} onClick={() => void run(validated ? deploy : validate)}>
                {t(validated ? 'workspace.publish' : 'workspace.validate')}
              </Button>
            </div>
          </>}
        </>}
      </>}
      {error && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-danger">{error}</p>}
    </fieldset>
  )
}
