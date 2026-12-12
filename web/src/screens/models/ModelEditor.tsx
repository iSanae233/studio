// The add / edit dialog for one LLM endpoint. Saving applies the model to the
// running instance at once; the API key is write-only.
import { useState } from 'react'
import { Play } from 'lucide-react'
import { errorMessage } from '@/api/client'
import type { Model } from '@/api/types'
import { Banner, Button, ComboInput, Field, Input, Modal, MultiSelect, Select, csvToList, listToCsv, type Tone } from '@/components/ui'
import { useClient, useSession } from '@/state/session'
import { useAsync } from '@/lib/hooks'
import { t } from '@/i18n'
import { useAlive } from '../channels/useAlive'
import { MODEL_PROVIDERS, THINKING_LEVELS, SANDCLAVE_MODELS, buildDraft, fileOnly, formFor, serverToolSuggestions, testFailure, type ModelForm } from './model'

/** Keeps a stored value selectable even when the form would not offer it. */
function withCurrent(options: string[], current: string): string[] {
  return current === '' || options.includes(current) ? options : [...options, current]
}

export function ModelEditor({
  existing,
  autoPersist = false,
  onClose,
  onSaved,
}: {
  /** null adds a model. */
  existing: Model | null
  autoPersist?: boolean
  onClose: () => void
  onSaved: (name: string, persisted: boolean, persistErr?: string) => void
}) {
  const client = useClient()
  const alive = useAlive()
  const isVirtualCell = useSession((s) => s.runtime?.cell?.mode === 'virtual')
  const { data: credentialServices } = useAsync(
    async (s) => {
      try {
        const res = await client.credentials('', s)
        return (res.credentials ?? []).map((c) => c.service).sort()
      } catch {
        return [] as string[]
      }
    },
    [client],
  )
  const [form, setForm] = useState<ModelForm>(() => formFor(existing))
  const [initialForm] = useState(() => JSON.stringify(formFor(existing)))
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null)
  const [testedUnsaved, setTestedUnsaved] = useState(false)
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)

  const formDirty = existing !== null && JSON.stringify(form) !== initialForm

  const text = (key: keyof ModelForm) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  })

  // The runtime keeps the key of a model it is running. One that only the
  // config file holds has no live key to keep, so blank would save it keyless.
  const unloaded = existing !== null && fileOnly(existing)

  const save = async () => {
    if (busy) return
    const r = buildDraft(form, { virtualCell: isVirtualCell })
    if (r.error !== undefined) {
      setNotice({ tone: 'danger', text: r.error })
      return
    }
    setBusy('save')
    try {
      await client.putModel(r.name, r.draft)
      let persisted = false
      let persistErr: string | undefined
      if (autoPersist) {
        try {
          await client.persistModels()
          persisted = true
        } catch (err) {
          persistErr = errorMessage(err)
        }
      }
      if (alive.current) onSaved(r.name, persisted, persistErr)
    } catch (err) {
      if (!alive.current) return
      setNotice({ tone: 'danger', text: errorMessage(err) })
      setBusy(null)
    }
  }

  // Exercises the model as the instance runs it now, not the form's edits;
  // the answer stays in this dialog instead of stacking a second one on it.
  const test = async () => {
    if (busy || !existing || unloaded) return
    setBusy('test')
    setNotice(null)
    setTestedUnsaved(formDirty)
    try {
      const res = await client.testModel(existing.name)
      if (!alive.current) return
      setNotice(res.ok ? { tone: 'success', text: t('models.testOk', { name: existing.name, ms: res.latency_ms }) } : { tone: 'danger', text: t('models.testFailedDetail', { detail: testFailure(res) }) })
    } catch (err) {
      if (alive.current) setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  return (
    <Modal
      open
      // Stays open while a request is in flight; the answer decides what happens next.
      onClose={() => {
        if (!busy) onClose()
      }}
      title={existing ? t('models.editNamed', { name: existing.name }) : t('models.newModel')}
      subtitle={t('models.editorSubtitle')}
      width={640}
      footer={
        <>
          {existing && (
            <Button className="mr-auto" icon={Play} onClick={test} loading={busy === 'test'} disabled={unloaded || busy !== null}>
              {t('models.testLive')}
            </Button>
          )}
          <Button onClick={onClose} disabled={busy !== null}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={save} loading={busy === 'save'} disabled={busy !== null}>
            {busy === 'save' ? t('common.saving') : (autoPersist ? t('models.saveAndPersist') : t('common.save'))}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
        {testedUnsaved && formDirty && <Banner tone="warning">{t('models.testUnsavedHint')}</Banner>}
        {unloaded && form.keySource !== 'user' && (
          <Banner tone="warning">
            {t('models.unloadedBanner')}
          </Banner>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('common.name')}>
            <Input mono placeholder="assistant-default" disabled={existing !== null} {...text('name')} />
          </Field>
          <Field label={t('models.field.provider')}>
            <Select
              value={form.provider}
              onChange={(v) =>
                setForm((f) => ({
                  ...f,
                  provider: v,
                  model: v === 'sandclave' && f.model === '' ? 'sandclave/auto' : f.model,
                }))
              }
              options={withCurrent(MODEL_PROVIDERS, form.provider)}
            />
          </Field>
          <Field label={t('models.field.model')} hint={form.provider === 'sandclave' ? t('models.sandclaveModelsHint') : undefined}>
            {/* When editing, the name is locked, so typing starts here. */}
            <Input
              mono
              placeholder={
                form.provider === 'sandclave'
                  ? 'sandclave/auto'
                  : form.provider === 'openai-decisions'
                    ? 'gpt-6-luna'
                    : form.provider === 'gemini-decisions'
                      ? 'gemini-decision-1'
                      : form.provider === 'systemone'
                        ? 'jev-latest'
                        : 'gpt-4o-mini'
              }
              autoFocus={existing !== null}
              {...text('model')}
            />
          </Field>
          {form.provider === 'sandclave' && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted">{t('models.presetsLabel')}</span>
              {SANDCLAVE_MODELS.map((preset) => (
                <Button
                  key={preset}
                  size="sm"
                  variant={form.model === preset ? 'primary' : 'default'}
                  onClick={() => setForm((f) => ({ ...f, model: preset }))}
                >
                  {preset}
                </Button>
              ))}
            </div>
          )}
          {form.keySource !== 'user' && (
            <Field label={t('models.field.apiKey')}>
              {/* new-password keeps a password manager from filling in an unrelated login. */}
              <Input
                type="password"
                autoComplete="new-password"
                mono
                placeholder={
                  existing && !unloaded
                    ? t('models.keepStoredKey')
                    : form.provider === 'sandclave'
                      ? t('models.sandclaveKeyPlaceholder')
                      : 'sk-…'
                }
                {...text('apiKey')}
              />
            </Field>
          )}
          <Field label={t('models.field.baseUrl')}>
            <Input
              mono
              placeholder={
                form.provider === 'sandclave'
                  ? 'https://api.sandclave.cloud/v1'
                  : form.provider === 'systemone'
                    ? 'https://api.typesafe.ai/v1'
                    : t('common.optional')
              }
              {...text('baseURL')}
            />
          </Field>
          <Field label={t('models.field.timeout')}>
            <Input mono placeholder="60s" {...text('timeout')} />
          </Field>
          <Field label={t('models.field.retry')}>
            <Input mono inputMode="numeric" placeholder="0" {...text('retry')} />
          </Field>
          <Field label={t('models.field.maxTokens')}>
            <Input mono inputMode="numeric" placeholder="0" {...text('maxTokens')} />
          </Field>
          <Field label={t('models.field.thinking')}>
            <Select
              value={form.thinking}
              onChange={(v) => setForm((f) => ({ ...f, thinking: v }))}
              options={withCurrent(THINKING_LEVELS, form.thinking)}
              placeholder={t('models.providerDefault')}
            />
          </Field>
          <Field label={t('models.field.serverTools')}>
            <MultiSelect
              mono
              allowCustom
              value={csvToList(form.serverTools)}
              onChange={(next) => setForm((f) => ({ ...f, serverTools: listToCsv(next) }))}
              options={serverToolSuggestions(form.provider)}
              placeholder={t('models.placeholder.serverTools')}
            />
          </Field>
          <Field label={t('models.field.stream')}>
            <Select
              value={form.stream}
              onChange={(v) => setForm((f) => ({ ...f, stream: v }))}
              options={[
                { value: 'true', label: t('models.stream.true') },
                { value: 'false', label: t('models.stream.false') },
              ]}
              placeholder={t('models.providerDefault')}
            />
          </Field>
          {!isVirtualCell && (
            <>
              <Field label={t('models.field.keySource')}>
                <Select
                  value={form.keySource}
                  onChange={(v) => setForm((f) => ({ ...f, keySource: v }))}
                  options={[
                    { value: 'config', label: t('models.keySource.config') },
                    { value: 'user', label: t('models.keySource.user') },
                  ]}
                  placeholder={t('models.placeholder.keySourceDefault')}
                />
              </Field>
              {form.keySource === 'user' && (
                <Field label={t('models.field.credential')}>
                  <ComboInput mono options={credentialServices ?? []} placeholder="openai" {...text('credential')} />
                </Field>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
