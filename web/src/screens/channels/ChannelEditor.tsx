// The add / edit dialog for one gateway channel. Fields follow the selected
// type; secrets are write-only (blank keeps the stored value, the checkbox
// removes it). Validate dry-runs the draft, Save persists it.
import { useEffect, useState } from 'react'
import { Check, ExternalLink, RefreshCw, RotateCw, Sparkles } from 'lucide-react'
import { ApiError, errorMessage } from '@/api/client'
import type {
  Channel,
  ChannelList,
  DiscordBotInfo,
  EmailConnectionInfo,
  FeishuBotInfo,
  OneBot11BotInfo,
  OneBot12BotInfo,
  QQBotInfo,
  SlackBotInfo,
  TelegramBotInfo,
  TelegramManagedClaimResponse,
  TelegramManagedInitResponse,
} from '@/api/types'
import { Banner, Button, Checkbox, Chip, CopyButton, Field, Input, Modal, MultiSelect, QRCode, Segmented, Select, StatusChip, csvToList, listToCsv, type Tone } from '@/components/ui'
import { splitList } from '@/lib/format'
import { confirm } from '@/state/ui'
import { useClient, useSession } from '@/state/session'
import { t } from '@/i18n'
import {
  CHANNEL_TYPES,
  DISCORD_MODES,
  DISCORD_SCENES,
  EMAIL_MODES,
  FEISHU_LARK_API_BASE,
  FEISHU_MODES,
  FEISHU_SCENES,
  JOURNAL_MODES,
  ONEBOT11_SCENES,
  ONEBOT12_SCENES,
  ONEBOT_MODES,
  OPENAI_AUTH_MODES,
  QQ_MODES,
  QQ_SCENES,
  SLACK_MODES,
  SLACK_SCENES,
  TELEGRAM_MODES,
  buildDraft,
  channelTitle,
  formFor,
  keysPlaceholder,
  secretPlaceholder,
  type ChannelForm,
} from './model'
import { useAlive } from './useAlive'

function SecretField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  stored,
  clear,
  onClear,
  clearLabel,
}: {
  label: string
  hint?: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  /** A value is stored, so offering to remove it makes sense. */
  stored: boolean
  clear: boolean
  onClear: (v: boolean) => void
  clearLabel: string
}) {
  return (
    <Field label={label} hint={hint}>
      {/* new-password keeps a password manager from filling in an unrelated login. */}
      <Input type="password" autoComplete="new-password" mono value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {stored && <Checkbox checked={clear} onChange={onClear} label={clearLabel} />}
    </Field>
  )
}

export function ChannelEditor({
  existing,
  initialProvisionMode,
  editable = true,
  agents,
  runtimeOnlyAgents = [],
  mtime,
  reloading,
  onClose,
  onSaved,
  onReload,
}: {
  /** null adds a channel. */
  existing: Channel | null
  initialProvisionMode?: 'managed' | 'byo'
  editable?: boolean
  agents: string[]
  runtimeOnlyAgents?: string[]
  /** The list's mtime, passed back untouched so the runtime can detect a hand edit. */
  mtime: ChannelList['mtime']
  /** True while the list is being re-read after a conflict. */
  reloading: boolean
  onClose: () => void
  onSaved: (list: ChannelList) => void
  /** Re-reads the list after the file changed on disk. */
  onReload: () => void
}) {
  const client = useClient()
  const alive = useAlive()
  const isVirtualCell = useSession((s) => s.runtime?.cell?.mode === 'virtual')
  const tgManaged = useSession((s) => s.runtime?.cell?.telegram_managed)
  const tgManagedEnabled = Boolean(isVirtualCell && tgManaged?.enabled)
  const [form, setForm] = useState<ChannelForm>(() => formFor(existing, agents, isVirtualCell))
  const [provisionMode, setProvisionMode] = useState<'managed' | 'byo'>(() =>
    existing
      ? existing.source === 'managed'
        ? 'managed'
        : 'byo'
      : tgManagedEnabled && initialProvisionMode !== 'byo'
        ? 'managed'
        : 'byo',
  )
  const [suggestedName, setSuggestedName] = useState('')
  const [suggestedUsername, setSuggestedUsername] = useState('')
  const [claim, setClaim] = useState<TelegramManagedInitResponse | null>(null)
  const [claimState, setClaimState] = useState<TelegramManagedClaimResponse | null>(null)
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null)
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState<'validate' | 'save' | 'test' | 'init' | 'rotate' | null>(null)
  const [botInfo, setBotInfo] = useState<TelegramBotInfo | null>(null)
  const [qqInfo, setQQInfo] = useState<QQBotInfo | null>(null)
  const [feishuInfo, setFeishuInfo] = useState<FeishuBotInfo | null>(null)
  const [discordInfo, setDiscordInfo] = useState<DiscordBotInfo | null>(null)
  const [slackInfo, setSlackInfo] = useState<SlackBotInfo | null>(null)
  const [onebot11Info, setOnebot11Info] = useState<OneBot11BotInfo | null>(null)
  const [onebot12Info, setOnebot12Info] = useState<OneBot12BotInfo | null>(null)
  const [emailInfo, setEmailInfo] = useState<EmailConnectionInfo | null>(null)

  const set = <K extends keyof ChannelForm>(key: K, value: ChannelForm[K]) => setForm((f) => ({ ...f, [key]: value }))
  const changeType = (nextType: string) => {
    setForm((f) => ({
      ...f,
      type: nextType,
      token: '',
      secret: '',
      secretToken: '',
      clearToken: false,
      clearSecret: false,
      clearSecretToken: false,
      appToken: '',
      clearAppToken: false,
      encryptKey: '',
      clearEncryptKey: false,
      password: '',
      clearPassword: false,
      smtpPassword: '',
      clearSMTPPassword: false,
      keys: '',
      clearKeys: false,
    }))
    setBotInfo(null)
    setQQInfo(null)
    setFeishuInfo(null)
    setDiscordInfo(null)
    setSlackInfo(null)
    setOnebot11Info(null)
    setOnebot12Info(null)
    setEmailInfo(null)
    setNotice(null)
  }
  const text = (
    key:
      | 'name'
      | 'path'
      | 'allowUsers'
      | 'timeout'
      | 'deliverURL'
      | 'mediaAllow'
      | 'mediaMax'
      | 'agents'
      | 'maxRequestBytes'
      | 'appID'
      | 'publicKey'
      | 'corpID'
      | 'agentID'
      | 'apiBase'
      | 'imapHost'
      | 'imapPort'
      | 'smtpHost'
      | 'smtpPort'
      | 'username'
      | 'smtpUsername'
      | 'fromAddress'
      | 'mailbox'
      | 'pollInterval'
      | 'allowFrom'
      | 'allowDomains',
  ) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  })

  const index = existing ? existing.index : -1
  const hasToken = existing?.has_token ?? false
  const hasSecret = existing?.has_secret ?? false
  const hasSecretToken = existing?.has_secret_token ?? false
  const hasEncryptKey = existing?.has_encrypt_key ?? false
  const hasAppToken = existing?.has_app_token ?? false
  const hasPassword = existing?.has_password ?? false
  const hasSMTPPassword = existing?.has_smtp_password ?? false
  const hasKeys = existing?.has_keys ?? false
  const staleAgent = existing && existing.agent && !agents.includes(existing.agent) ? existing.agent : ''

  const draftOrReport = () => {
    const r = buildDraft(form)
    if (r.error !== undefined) {
      setNotice({ tone: 'danger', text: r.error })
      return null
    }
    return r.draft
  }

  const validate = async () => {
    if (busy) return
    const draft = draftOrReport()
    if (!draft) return
    setBusy('validate')
    try {
      const errors = await client.validateChannel(index, draft)
      if (!alive.current) return
      setNotice(errors.length > 0 ? { tone: 'danger', text: errors.join('\n') } : { tone: 'success', text: t('channels.valid') })
    } catch (err) {
      if (alive.current) setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const save = async () => {
    if (busy) return
    const draft = draftOrReport()
    if (!draft) return
    setBusy('save')
    try {
      const list = await client.saveChannel(index, draft, mtime)
      if (alive.current) onSaved(list)
    } catch (err) {
      if (!alive.current) return
      setNotice({ tone: 'danger', text: errorMessage(err) })
      setConflict(err instanceof ApiError && err.status === 409)
      setBusy(null)
    }
  }

  const testTelegram = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testTelegramToken({
        index: existing?.index,
        token: form.token.trim() || undefined,
        api_base: existing?.api_base || undefined,
      })
      if (!alive.current) return
      setBotInfo(info)
    } catch (err) {
      if (!alive.current) return
      setBotInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  useEffect(() => {
    if (!claim) return
    if (claimState && claimState.status !== 'pending') return
    let active = true
    let ctl: AbortController | null = null
    let timer = 0
    let failures = 0
    const poll = async () => {
      if (!active) return
      ctl = new AbortController()
      try {
        const res = await client.telegramManagedClaim(claim.claim_id, ctl.signal)
        if (!active || !alive.current) return
        failures = 0
        setClaimState(res)
        if (res.status === 'ready') {
          void useSession.getState().ping()
          return
        }
        if (res.status === 'failed' && res.error) {
          setNotice({ tone: 'danger', text: res.error })
          return
        }
        if (res.status === 'expired') return
      } catch (err) {
        if (!active || !alive.current || ctl.signal.aborted) return
        failures++
        if (err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 410)) {
          setNotice({ tone: 'danger', text: errorMessage(err) })
          return
        }
        if (failures >= 3) {
          setNotice({ tone: 'warning', text: t('channels.telegram.pollFailed', { message: errorMessage(err) }) })
        }
      }
      if (active) timer = window.setTimeout(() => void poll(), 2000)
    }
    timer = window.setTimeout(() => void poll(), 2000)
    return () => {
      active = false
      ctl?.abort()
      window.clearTimeout(timer)
    }
  }, [claim, claimState?.status, client, alive])

  const startManagedClaim = async () => {
    if (busy) return
    const name = form.name.trim()
    if (!name) {
      setNotice({ tone: 'danger', text: t('channels.error.nameRequired') })
      return
    }
    if (!form.agent) {
      setNotice({ tone: 'danger', text: t('channels.chooseAgent') })
      return
    }
    const allowUsers: number[] = []
    for (const part of splitList(form.allowUsers)) {
      const n = Number(part)
      if (!/^[+-]?\d+$/.test(part) || !Number.isSafeInteger(n)) {
        setNotice({ tone: 'danger', text: t('channels.error.allowUserNotNumeric', { value: part }) })
        return
      }
      allowUsers.push(n)
    }
    const mediaAllow = splitList(form.mediaAllow)
    let mediaMaxBytes: number | undefined
    const maxRaw = form.mediaMax.trim()
    if (maxRaw !== '') {
      const n = Number(maxRaw)
      if (!/^[+-]?\d+$/.test(maxRaw) || !Number.isSafeInteger(n) || n < 0) {
        setNotice({ tone: 'danger', text: t('channels.error.mediaMax') })
        return
      }
      if (n > 0) mediaMaxBytes = n
    }
    setBusy('init')
    setNotice(null)
    try {
      const init = await client.initManagedTelegram({
        name,
        agent: form.agent,
        suggested_name: suggestedName.trim() || undefined,
        suggested_username: suggestedUsername.trim() || undefined,
        allow_users: allowUsers.length ? allowUsers : undefined,
        media_allow: mediaAllow.length ? mediaAllow : undefined,
        media_max_bytes: mediaMaxBytes,
      })
      if (!alive.current) return
      setClaim(init)
      setClaimState({
        ok: true,
        claim_id: init.claim_id,
        status: 'pending',
        channel_name: name,
        agent: form.agent,
        expires_at: init.expires_at,
      })
    } catch (err) {
      if (alive.current) setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const rotateManagedToken = async () => {
    if (busy || !existing || !editable) return
    const ok = await confirm({
      title: t('channels.telegram.rotateTokenTitle'),
      message: t('channels.telegram.rotateTokenMessage', { name: channelTitle(existing) }),
      confirmLabel: t('channels.telegram.rotateToken'),
      danger: true,
    })
    if (!ok || !alive.current) return
    setBusy('rotate')
    setNotice(null)
    try {
      const nextList = await client.rotateChannelToken(existing.index)
      if (!alive.current) return
      onSaved(nextList)
    } catch (err) {
      if (alive.current) {
        setNotice({ tone: 'danger', text: errorMessage(err) })
        setBusy(null)
      }
    }
  }

  const testQQ = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testQQCredentials({
        index: existing?.index,
        app_id: form.appID.trim() || undefined,
        secret: form.secret.trim() || undefined,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
      })
      if (!alive.current) return
      setQQInfo(info)
    } catch (err) {
      if (!alive.current) return
      setQQInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testFeishu = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testFeishuCredentials({
        index: existing?.index,
        app_id: form.appID.trim() || undefined,
        secret: form.secret.trim() || undefined,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
      })
      if (!alive.current) return
      setFeishuInfo(info)
    } catch (err) {
      if (!alive.current) return
      setFeishuInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testEmail = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const portOrZero = (raw: string) => {
        const n = Number(raw.trim())
        return Number.isInteger(n) && n > 0 ? n : undefined
      }
      const info = await client.testEmailConnection({
        index: existing?.index,
        imap_host: form.imapHost.trim() || undefined,
        imap_port: portOrZero(form.imapPort),
        smtp_host: form.smtpHost.trim() || undefined,
        smtp_port: portOrZero(form.smtpPort),
        username: form.username.trim() || undefined,
        password: form.password.trim() || undefined,
        smtp_username: form.smtpUsername.trim() || undefined,
        smtp_password: form.smtpPassword.trim() || undefined,
        clear_smtp_password: form.clearSMTPPassword || undefined,
        mailbox: form.mailbox.trim() || undefined,
      })
      if (!alive.current) return
      setEmailInfo(info)
    } catch (err) {
      if (!alive.current) return
      setEmailInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testDiscord = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testDiscordCredentials({
        index: existing?.index,
        token: form.token.trim() || undefined,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
      })
      if (!alive.current) return
      setDiscordInfo(info)
    } catch (err) {
      if (!alive.current) return
      setDiscordInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testSlack = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testSlackCredentials({
        index: existing?.index,
        token: form.token.trim() || undefined,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
      })
      if (!alive.current) return
      setSlackInfo(info)
    } catch (err) {
      if (!alive.current) return
      setSlackInfo(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testOneBot11 = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testOneBot11Credentials({
        index: existing?.index,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
        token: form.token.trim() || undefined,
      })
      if (!alive.current) return
      setOnebot11Info(info)
    } catch (err) {
      if (!alive.current) return
      setOnebot11Info(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const testOneBot12 = async () => {
    if (busy) return
    setBusy('test')
    setNotice(null)
    try {
      const info = await client.testOneBot12Credentials({
        index: existing?.index,
        api_base: form.apiBase.trim() || existing?.api_base || undefined,
        token: form.token.trim() || undefined,
      })
      if (!alive.current) return
      setOnebot12Info(info)
    } catch (err) {
      if (!alive.current) return
      setOnebot12Info(null)
      setNotice({ tone: 'danger', text: errorMessage(err) })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const reloadAfterConflict = () => {
    setConflict(false)
    // A new channel is appended, so the form survives the reload. An edit is
    // addressed by index, which the hand edit may have shifted: the list
    // closes this dialog rather than let it save over the wrong channel.
    setNotice(existing ? null : { tone: 'accent', text: t('channels.reloadedSaveAgain') })
    onReload()
  }

  const secretField = (label: string, empty: string, hint?: string) => (
    <SecretField
      label={label}
      hint={hint}
      value={form.secret}
      onChange={(v) => set('secret', v)}
      placeholder={secretPlaceholder(hasSecret, existing?.secret_ref, empty)}
      stored={hasSecret}
      clear={form.clearSecret}
      onClear={(v) => set('clearSecret', v)}
      clearLabel={t('channels.clearSecret')}
    />
  )
  const tokenField = (label: string, empty: string, hint?: string) => (
    <SecretField
      label={label}
      hint={hint}
      value={form.token}
      onChange={(v) => set('token', v)}
      placeholder={secretPlaceholder(hasToken, existing?.token_ref, empty)}
      stored={hasToken}
      clear={form.clearToken}
      onClear={(v) => set('clearToken', v)}
      clearLabel={t('channels.clearToken')}
    />
  )

  const bridge = form.type === 'bridge'
  const openai = form.type === 'openai'
  const qq = form.type === 'qq'
  const feishu = form.type === 'feishu'
  const wecom = form.type === 'wecom'
  const discord = form.type === 'discord'
  const slack = form.type === 'slack'
  const onebot11 = form.type === 'onebot11'
  const onebot12 = form.type === 'onebot12'
  const email = form.type === 'email'
  const toggleScene = (id: string, on: boolean) =>
    set('scenes', on ? [...form.scenes.filter((s) => s !== id), id] : form.scenes.filter((s) => s !== id))
  const toggleFeishuScene = (id: string, on: boolean) =>
    set('feishuScenes', on ? [...form.feishuScenes.filter((s) => s !== id), id] : form.feishuScenes.filter((s) => s !== id))
  const toggleDiscordScene = (id: string, on: boolean) =>
    set('discordScenes', on ? [...form.discordScenes.filter((s) => s !== id), id] : form.discordScenes.filter((s) => s !== id))
  const toggleSlackScene = (id: string, on: boolean) =>
    set('slackScenes', on ? [...form.slackScenes.filter((s) => s !== id), id] : form.slackScenes.filter((s) => s !== id))
  const toggleOneBot11Scene = (id: string, on: boolean) =>
    set('onebot11Scenes', on ? [...form.onebot11Scenes.filter((s) => s !== id), id] : form.onebot11Scenes.filter((s) => s !== id))
  const toggleOneBot12Scene = (id: string, on: boolean) =>
    set('onebot12Scenes', on ? [...form.onebot12Scenes.filter((s) => s !== id), id] : form.onebot12Scenes.filter((s) => s !== id))
  const appTokenField = (label: string, empty: string, hint?: string) => (
    <SecretField
      label={label}
      hint={hint}
      value={form.appToken}
      onChange={(v) => set('appToken', v)}
      placeholder={secretPlaceholder(hasAppToken, existing?.app_token_ref, empty)}
      stored={hasAppToken}
      clear={form.clearAppToken}
      onClear={(v) => set('clearAppToken', v)}
      clearLabel={t('channels.clearAppToken')}
    />
  )
  const encryptKeyField = (label: string, empty: string, hint?: string) => (
    <SecretField
      label={label}
      hint={hint}
      value={form.encryptKey}
      onChange={(v) => set('encryptKey', v)}
      placeholder={secretPlaceholder(hasEncryptKey, existing?.encrypt_key_ref, empty)}
      stored={hasEncryptKey}
      clear={form.clearEncryptKey}
      onClear={(v) => set('clearEncryptKey', v)}
      clearLabel={t('channels.clearEncryptKey')}
    />
  )

  const closeModal = () => {
    if (busy) return
    if (claimState?.status === 'ready' && claimState.channels) onSaved(claimState.channels)
    else onClose()
  }

  return (
    <Modal
      open
      // Stays open while a request is in flight; the answer decides what happens next.
      onClose={closeModal}
      title={existing ? t('channels.editNamed', { name: channelTitle(existing) }) : t('channels.newChannel')}
      subtitle={t('channels.editorSubtitle')}
      width={660}
      footer={
        !existing && tgManagedEnabled && form.type === 'telegram' && provisionMode === 'managed' ? (
          claimState?.status === 'ready' ? (
            <Button
              variant="primary"
              onClick={() => {
                if (claimState.channels) onSaved(claimState.channels)
                else onClose()
              }}
            >
              {t('common.done')}
            </Button>
          ) : (
            <>
              <Button onClick={onClose} disabled={busy !== null}>
                {t('common.cancel')}
              </Button>
              {!claim ? (
                <Button variant="primary" icon={Sparkles} onClick={startManagedClaim} loading={busy === 'init'} disabled={busy !== null || reloading}>
                  {t('channels.telegram.createInTelegram')}
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setClaim(null)
                    setClaimState(null)
                  }}
                >
                  {t('channels.telegram.startOver')}
                </Button>
              )}
            </>
          )
        ) : (
          <>
            <Button onClick={onClose} disabled={busy !== null}>
              {t('common.cancel')}
            </Button>
            <Button icon={Check} onClick={validate} loading={busy === 'validate'} disabled={busy !== null || reloading}>
              {t('channels.validate')}
            </Button>
            <Button variant="primary" onClick={save} loading={busy === 'save'} disabled={busy !== null || reloading}>
              {t('common.save')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
        {!openai && form.agent && runtimeOnlyAgents.includes(form.agent) && (
          <Banner tone="warning">{t('channels.runtimeOnlyAgentWarn', { name: form.agent })}</Banner>
        )}
        {conflict && (
          <div className="flex items-center gap-3">
            <Button icon={RotateCw} onClick={reloadAfterConflict}>
              {t('channels.reloadChannels')}
            </Button>
            <span className="text-xs text-muted">
              {existing ? t('channels.conflictEdit') : t('channels.conflictNew')}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('common.name')}>
            <Input placeholder="telegram-main" {...text('name')} />
          </Field>
          <Field label={t('channels.field.type')}>
            <Select
              value={form.type}
              onChange={changeType}
              options={isVirtualCell ? (!existing || existing.type === 'telegram' ? ['telegram'] : [existing.type]) : CHANNEL_TYPES}
              placeholder={form.type === '' ? t('channels.chooseType') : undefined}
            />
          </Field>
          {openai ? (
            <Field label={t('channels.field.agentsExposed')} hint={t('channels.hint.agentsExposed')}>
              <MultiSelect
                mono
                allowCustom
                value={csvToList(form.agents)}
                onChange={(next) => set('agents', listToCsv(next))}
                options={agents}
                placeholder={t('channels.placeholder.agentsExposed')}
              />
            </Field>
          ) : (
            <Field label={t('channels.field.agent')} hint={staleAgent && form.agent === '' ? t('channels.hint.staleAgent', { name: staleAgent }) : undefined}>
              <Select value={form.agent} onChange={(v) => set('agent', v)} options={agents} mono placeholder={form.agent === '' ? t('channels.chooseAgent') : undefined} />
            </Field>
          )}
          {!isVirtualCell &&
            !email &&
            !(form.type === 'telegram' && (form.mode === '' || form.mode === 'polling')) &&
            !(qq && form.qqMode === 'websocket') &&
            !(feishu && form.feishuMode === 'websocket') &&
            !(discord && form.discordMode === 'gateway') &&
            !(slack && form.slackMode === 'socket') &&
            !(onebot11 && (form.onebot11Mode === '' || form.onebot11Mode === 'ws')) &&
            !(onebot12 && (form.onebot12Mode === '' || form.onebot12Mode === 'ws')) && (
            <Field
              label={t('channels.field.path')}
              hint={
                bridge
                  ? t('channels.hint.pathBridge')
                  : qq
                    ? t('channels.hint.pathQQ')
                    : feishu
                      ? t('channels.hint.pathFeishu')
                      : wecom
                        ? t('channels.hint.pathWeCom')
                        : discord
                          ? t('channels.hint.pathDiscord')
                          : slack
                            ? t('channels.hint.pathSlack')
                            : onebot11
                              ? form.onebot11Mode === 'ws_reverse'
                                ? t('channels.hint.pathOneBot11Reverse')
                                : t('channels.hint.pathOneBot11Webhook')
                              : onebot12
                                ? form.onebot12Mode === 'ws_reverse'
                                  ? t('channels.hint.pathOneBot12Reverse')
                                  : t('channels.hint.pathOneBot12Webhook')
                                : t('channels.hint.pathDefault')
              }
            >
              <Input
                mono
                placeholder={
                  bridge
                    ? t('channels.placeholder.pathBridge')
                    : qq
                      ? t('channels.placeholder.pathQQ')
                      : feishu
                        ? t('channels.placeholder.pathFeishu')
                        : wecom
                          ? t('channels.placeholder.pathWeCom')
                          : discord
                            ? t('channels.placeholder.pathDiscord')
                            : slack
                              ? t('channels.placeholder.pathSlack')
                              : onebot11
                                ? form.onebot11Mode === 'ws_reverse'
                                  ? t('channels.placeholder.pathOneBot11Reverse')
                                  : t('channels.placeholder.pathOneBot11Webhook')
                                : onebot12
                                  ? form.onebot12Mode === 'ws_reverse'
                                    ? t('channels.placeholder.pathOneBot12Reverse')
                                    : t('channels.placeholder.pathOneBot12Webhook')
                                  : t('channels.placeholder.pathDefault')
                }
                {...text('path')}
              />
            </Field>
          )}
        </div>

        {form.type === 'telegram' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tgManagedEnabled && !existing && (
              <div className="sm:col-span-2">
                <Segmented
                  value={provisionMode}
                  onChange={(v) => {
                    setProvisionMode(v)
                    setClaim(null)
                    setClaimState(null)
                    setNotice(null)
                  }}
                  options={[
                    { value: 'managed', label: t('channels.telegram.modeManaged') },
                    { value: 'byo', label: t('channels.telegram.modeByo') },
                  ]}
                />
              </div>
            )}

            {!existing && tgManagedEnabled && provisionMode === 'managed' ? (
              <>
                {!claim ? (
                  <>
                    <div className="rounded-ctl border border-line bg-surface2 px-3 py-2 text-xs text-muted sm:col-span-2">
                      {t('channels.telegram.managedCreateHint')}
                    </div>
                    <Field label={t('channels.telegram.suggestedName')} hint={t('channels.telegram.suggestedNameHint')}>
                      <Input
                        placeholder={t('channels.telegram.suggestedNamePlaceholder')}
                        value={suggestedName}
                        onChange={(e) => setSuggestedName(e.target.value)}
                      />
                    </Field>
                    <Field label={t('channels.telegram.suggestedUsername')} hint={t('channels.telegram.suggestedUsernameHint')}>
                      <Input
                        mono
                        placeholder={t('channels.telegram.suggestedUsernamePlaceholder')}
                        value={suggestedUsername}
                        onChange={(e) => setSuggestedUsername(e.target.value)}
                      />
                    </Field>
                    <Field label={t('channels.field.allowedUsers')} hint={t('channels.hint.allowedUsers')} className="sm:col-span-2">
                      <Input mono placeholder="123456789, 987654321" {...text('allowUsers')} />
                    </Field>
                  </>
                ) : claimState?.status === 'ready' ? (
                  <div className="flex flex-col gap-3 rounded-ctl border border-line bg-surface2 p-3 sm:col-span-2">
                    <Banner tone="success">{t('channels.telegram.claimReady', { username: claimState.bot_username || '' })}</Banner>
                    <div className="flex flex-wrap items-center gap-2">
                      {claimState.bot_username && <Chip tone="accent">@{claimState.bot_username}</Chip>}
                      {claimState.channel?.path && <span className="font-mono text-xs text-muted">{claimState.channel.path}</span>}
                      {claimState.bot_username && (
                        <a
                          href={`https://t.me/${claimState.bot_username}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-auto inline-flex items-center gap-1.5 rounded-ctl bg-accent px-3 py-1.5 text-sm font-medium text-on-primary hover:opacity-90"
                        >
                          <ExternalLink className="size-3.5" />
                          {t('channels.telegram.chatInTelegram', { username: claimState.bot_username })}
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 rounded-ctl border border-line bg-surface2 p-3 sm:col-span-2 sm:flex-row sm:items-center">
                    <QRCode
                      value={claim.deep_link}
                      size={148}
                      label={t('channels.telegram.qrLabel')}
                      fallback={
                        <div className="flex h-[148px] w-[148px] shrink-0 items-center justify-center rounded-ctl border border-line bg-surface p-2 text-center text-xs text-muted">
                          {t('channels.telegram.qrTooLong')}
                        </div>
                      }
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <div className="text-sm font-medium text-text">
                        {claimState?.status === 'expired'
                          ? t('channels.telegram.claimExpired')
                          : claimState?.status === 'failed'
                            ? t('channels.telegram.claimFailed')
                            : t('channels.telegram.claimWaiting', { username: claim.suggested_username })}
                      </div>
                      <div className="text-xs text-muted">{t('channels.telegram.claimScanHint')}</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={claim.deep_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-ctl bg-accent px-3 py-1.5 text-xs font-medium text-on-primary hover:opacity-90"
                        >
                          <ExternalLink className="size-3.5" />
                          {t('channels.telegram.openInTelegram')}
                        </a>
                        <CopyButton text={claim.deep_link} />
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                {isVirtualCell ? (
                  <div className="rounded-ctl border border-line bg-surface2 px-3 py-2 text-xs text-muted sm:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{t('channels.telegram.managedWebhookHint')}</span>
                      {existing?.source === 'managed' && (
                        <div className="flex items-center gap-2">
                          {existing.bot_username && <Chip tone="accent">@{existing.bot_username}</Chip>}
                          <Button size="sm" icon={RefreshCw} loading={busy === 'rotate'} disabled={!editable || busy !== null} onClick={rotateManagedToken}>
                            {t('channels.telegram.rotateToken')}
                          </Button>
                        </div>
                      )}
                    </div>
                    {existing?.path && <div className="mt-1 font-mono text-text">{existing.path}</div>}
                  </div>
                ) : (
                  <Field label={t('channels.field.telegramMode')} hint={t('channels.hint.telegramMode')}>
                    <Select
                      value={form.mode}
                      onChange={(v) => setForm((f) => ({ ...f, mode: v, path: v === 'polling' ? '' : f.path }))}
                      options={TELEGRAM_MODES}
                    />
                  </Field>
                )}
                <Field label={t('channels.field.allowedUsers')} hint={t('channels.hint.allowedUsers')}>
                  <Input mono placeholder="123456789, 987654321" {...text('allowUsers')} />
                </Field>
                {!(isVirtualCell && existing?.source === 'managed') && tokenField(t('channels.field.botToken'), t('channels.placeholder.botToken'))}
                {!isVirtualCell && (form.mode === 'webhook' || form.mode === 'auto') && (
                  <SecretField
                    label={t('channels.field.webhookSecretToken')}
                    value={form.secretToken}
                    onChange={(v) => set('secretToken', v)}
                    placeholder={secretPlaceholder(hasSecretToken, existing?.secret_token_ref, t('channels.placeholder.telegramWebhookSecret'))}
                    stored={hasSecretToken}
                    clear={form.clearSecretToken}
                    onClear={(v) => set('clearSecretToken', v)}
                    clearLabel={t('channels.clearWebhookSecret')}
                  />
                )}
                {!(isVirtualCell && existing?.source === 'managed') && (
                  <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-muted">
                        {(form.mode === '' || form.mode === 'polling')
                          ? t('channels.telegram.pollingLiveHint')
                          : t('channels.telegram.verifyHint')}
                      </div>
                      <Button
                        size="sm"
                        onClick={testTelegram}
                        loading={busy === 'test'}
                        disabled={busy !== null || reloading || (form.token.trim() === '' && !hasToken)}
                      >
                        {t('channels.telegram.testToken')}
                      </Button>
                    </div>
                    {botInfo && (
                      <div className="flex flex-col gap-1.5 border-t border-line/60 pt-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <Chip tone="accent">@{botInfo.username}</Chip>
                          <span className="font-mono text-faint">#{botInfo.bot_id}</span>
                          <StatusChip tone={botInfo.privacy_mode_enabled ? 'warning' : 'success'}>
                            {botInfo.privacy_mode_enabled
                              ? t('channels.telegram.privacyOn')
                              : t('channels.telegram.privacyOff')}
                          </StatusChip>
                        </div>
                        <div className="text-muted">
                          {botInfo.privacy_mode_enabled
                            ? t('channels.telegram.privacyOnDesc')
                            : t('channels.telegram.privacyOffDesc')}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {qq && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.appId')} hint={t('channels.hint.appId')}>
              <Input mono placeholder="102xxxxxx" {...text('appID')} />
            </Field>
            {secretField(t('channels.field.appSecret'), t('channels.placeholder.appSecret'), t('channels.hint.appSecret'))}
            <Field
              label={t('channels.field.eventDelivery')}
              hint={
                form.qqMode === 'webhook'
                  ? t('channels.hint.qqWebhook')
                  : t('channels.hint.qqWebsocket')
              }
            >
              <Select value={form.qqMode} onChange={(v) => set('qqMode', v)} options={QQ_MODES} />
            </Field>
            <Field label={t('channels.field.apiBase')} hint={t('channels.hint.apiBase')}>
              <Input mono placeholder="https://api.bot.qq.com" {...text('apiBase')} />
            </Field>
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.scenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {QQ_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.scenes.includes(s.id)} onChange={(v) => toggleScene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <Field
              label={t('channels.field.replies')}
              hint={t('channels.hint.replies')}
              className="sm:col-span-2"
            >
              <Checkbox checked={form.markdown} onChange={(v) => set('markdown', v)} label={t('channels.markdownReplies')} />
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.qqMode === '' || form.qqMode === 'websocket')
                    ? t('channels.qq.websocketLiveHint')
                    : t('channels.qq.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testQQ}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || form.appID.trim() === '' || (form.secret.trim() === '' && !hasSecret)}
                >
                  {t('channels.qq.testCredentials')}
                </Button>
              </div>
              <div className="text-xs text-faint">{t('channels.qq.groupAllHint')}</div>
              {qqInfo && (
                <div className="flex flex-col gap-1.5 border-t border-line/60 pt-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {qqInfo.username && <Chip tone="accent">{qqInfo.username}</Chip>}
                    <span className="font-mono text-faint">AppID {qqInfo.app_id}</span>
                    <StatusChip tone="success">{t('channels.qq.connected')}</StatusChip>
                    {typeof qqInfo.shards === 'number' && qqInfo.shards > 0 && (
                      <Chip>{t('channels.qq.shards', { n: qqInfo.shards })}</Chip>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {feishu && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.appId')} hint={t('channels.hint.feishuAppId')}>
              <Input mono placeholder="cli_xxxxxxxxxx" {...text('appID')} />
            </Field>
            {secretField(t('channels.field.appSecret'), t('channels.placeholder.feishuSecret'), t('channels.hint.feishuSecret'))}
            <Field
              label={t('channels.field.eventDelivery')}
              hint={form.feishuMode === 'webhook' ? t('channels.hint.feishuWebhook') : t('channels.hint.feishuWebsocket')}
            >
              <Select value={form.feishuMode} onChange={(v) => set('feishuMode', v)} options={FEISHU_MODES} />
            </Field>
            <Field label={t('channels.field.apiBase')} hint={t('channels.hint.feishuApiBase')}>
              <Input mono placeholder="https://open.feishu.cn" {...text('apiBase')} />
              <Checkbox
                checked={form.apiBase.trim() === FEISHU_LARK_API_BASE}
                onChange={(on) => set('apiBase', on ? FEISHU_LARK_API_BASE : '')}
                label={t('channels.feishu.larkIntl')}
              />
            </Field>
            {tokenField(t('channels.field.verificationToken'), t('channels.placeholder.feishuToken'), t('channels.hint.feishuToken'))}
            {encryptKeyField(t('channels.field.encryptKey'), t('channels.placeholder.feishuEncryptKey'), t('channels.hint.feishuEncryptKey'))}
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.feishuScenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {FEISHU_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.feishuScenes.includes(s.id)} onChange={(v) => toggleFeishuScene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <Field label={t('channels.field.replies')} hint={t('channels.hint.feishuReplies')} className="sm:col-span-2">
              <Checkbox checked={form.markdown} onChange={(v) => set('markdown', v)} label={t('channels.markdownReplies')} />
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.feishuMode === '' || form.feishuMode === 'websocket')
                    ? t('channels.feishu.websocketLiveHint')
                    : t('channels.feishu.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testFeishu}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || form.appID.trim() === '' || (form.secret.trim() === '' && !hasSecret)}
                >
                  {t('channels.feishu.testCredentials')}
                </Button>
              </div>
              {feishuInfo && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  {feishuInfo.app_name && <Chip tone="accent">{feishuInfo.app_name}</Chip>}
                  <span className="font-mono text-faint">{feishuInfo.app_id}</span>
                  {feishuInfo.open_id && <span className="font-mono text-faint">{feishuInfo.open_id}</span>}
                  <StatusChip tone="success">{t('channels.feishu.connected')}</StatusChip>
                </div>
              )}
            </div>
          </div>
        )}

        {wecom && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.corpId')} hint={t('channels.hint.corpId')}>
              <Input mono placeholder="wwxxxxxxxxxx" {...text('corpID')} />
            </Field>
            <Field label={t('channels.field.agentId')} hint={t('channels.hint.agentId')}>
              <Input mono inputMode="numeric" placeholder="1000002" {...text('agentID')} />
            </Field>
            {secretField(t('channels.field.corpSecret'), t('channels.placeholder.wecomSecret'), t('channels.hint.wecomSecret'))}
            {tokenField(t('channels.field.callbackToken'), t('channels.placeholder.wecomToken'), t('channels.hint.wecomToken'))}
            {encryptKeyField(t('channels.field.encodingAesKey'), t('channels.placeholder.wecomEncryptKey'), t('channels.hint.wecomEncryptKey'))}
            <Field label={t('channels.field.apiBase')} hint={t('channels.hint.wecomApiBase')}>
              <Input mono placeholder="https://qyapi.weixin.qq.com" {...text('apiBase')} />
            </Field>
            <Field label={t('channels.field.replies')} hint={t('channels.hint.wecomReplies')} className="sm:col-span-2">
              <Checkbox checked={form.markdown} onChange={(v) => set('markdown', v)} label={t('channels.markdownReplies')} />
            </Field>
          </div>
        )}

        {discord && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tokenField(t('channels.field.botToken'), t('channels.placeholder.discordToken'), t('channels.hint.discordToken'))}
            <Field
              label={t('channels.field.eventDelivery')}
              hint={form.discordMode === 'interactions' ? t('channels.hint.discordInteractions') : t('channels.hint.discordGateway')}
            >
              <Select value={form.discordMode} onChange={(v) => set('discordMode', v)} options={DISCORD_MODES} />
            </Field>
            <Field label={t('channels.field.appId')} hint={t('channels.hint.discordAppId')}>
              <Input mono placeholder="123456789012345678" {...text('appID')} />
            </Field>
            {form.discordMode === 'interactions' && (
              <Field label={t('channels.field.publicKey')} hint={t('channels.hint.discordPublicKey')}>
                <Input mono placeholder={t('channels.placeholder.discordPublicKey')} {...text('publicKey')} />
              </Field>
            )}
            <Field label={t('channels.field.apiBase')} hint={t('channels.hint.discordApiBase')} className="sm:col-span-2">
              <Input mono placeholder="https://discord.com/api/v10" {...text('apiBase')} />
            </Field>
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.discordScenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {DISCORD_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.discordScenes.includes(s.id)} onChange={(v) => toggleDiscordScene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.discordMode === '' || form.discordMode === 'gateway')
                    ? t('channels.discord.gatewayLiveHint')
                    : t('channels.discord.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testDiscord}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || (form.token.trim() === '' && !hasToken)}
                >
                  {t('channels.discord.testToken')}
                </Button>
              </div>
              {discordInfo && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  <Chip tone="accent">@{discordInfo.username}</Chip>
                  <span className="font-mono text-faint">#{discordInfo.bot_id}</span>
                  <StatusChip tone="success">{t('channels.discord.connected')}</StatusChip>
                </div>
              )}
            </div>
          </div>
        )}

        {slack && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tokenField(t('channels.field.botToken'), t('channels.placeholder.slackBotToken'), t('channels.hint.slackBotToken'))}
            <Field
              label={t('channels.field.eventDelivery')}
              hint={form.slackMode === 'events' ? t('channels.hint.slackEvents') : t('channels.hint.slackSocket')}
            >
              <Select value={form.slackMode} onChange={(v) => set('slackMode', v)} options={SLACK_MODES} />
            </Field>
            {(form.slackMode === '' || form.slackMode === 'socket') &&
              appTokenField(t('channels.field.appToken'), t('channels.placeholder.slackAppToken'), t('channels.hint.slackAppToken'))}
            {form.slackMode === 'events' &&
              secretField(t('channels.field.signingSecret'), t('channels.placeholder.slackSigningSecret'), t('channels.hint.slackSigningSecret'))}
            <Field label={t('channels.field.apiBase')} hint={t('channels.hint.slackApiBase')} className="sm:col-span-2">
              <Input mono placeholder="https://slack.com/api" {...text('apiBase')} />
            </Field>
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.slackScenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {SLACK_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.slackScenes.includes(s.id)} onChange={(v) => toggleSlackScene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.slackMode === '' || form.slackMode === 'socket')
                    ? t('channels.slack.socketLiveHint')
                    : t('channels.slack.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testSlack}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || (form.token.trim() === '' && !hasToken)}
                >
                  {t('channels.slack.testToken')}
                </Button>
              </div>
              {slackInfo && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  {slackInfo.team && <Chip tone="accent">{slackInfo.team}</Chip>}
                  {slackInfo.user && <Chip>@{slackInfo.user}</Chip>}
                  {slackInfo.user_id && <span className="font-mono text-faint">{slackInfo.user_id}</span>}
                  <StatusChip tone="success">{t('channels.slack.connected')}</StatusChip>
                </div>
              )}
            </div>
          </div>
        )}

        {onebot11 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('channels.field.eventDelivery')}
              hint={
                form.onebot11Mode === 'ws_reverse'
                  ? t('channels.hint.onebotReverse')
                  : form.onebot11Mode === 'webhook'
                    ? t('channels.hint.onebotWebhook')
                    : t('channels.hint.onebotWS')
              }
            >
              <Select value={form.onebot11Mode} onChange={(v) => set('onebot11Mode', v)} options={ONEBOT_MODES} />
            </Field>
            <Field
              label={t('channels.field.apiBase')}
              hint={form.onebot11Mode === 'ws_reverse' ? t('channels.hint.onebotApiBaseOptional') : t('channels.hint.onebot11ApiBase')}
            >
              <Input mono placeholder={form.onebot11Mode === 'ws' ? 'ws://127.0.0.1:3001' : 'http://127.0.0.1:3000'} {...text('apiBase')} />
            </Field>
            {tokenField(t('channels.field.accessToken'), t('channels.placeholder.onebotToken'), t('channels.hint.onebotToken'))}
            {form.onebot11Mode === 'webhook' &&
              secretField(t('channels.field.webhookHmacSecret'), t('channels.placeholder.onebot11Secret'), t('channels.hint.onebot11Secret'))}
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.onebot11Scenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {ONEBOT11_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.onebot11Scenes.includes(s.id)} onChange={(v) => toggleOneBot11Scene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.onebot11Mode === '' || form.onebot11Mode === 'ws')
                    ? t('channels.onebot.wsLiveHint')
                    : t('channels.onebot.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testOneBot11}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || (form.apiBase.trim() === '' && !existing?.api_base)}
                >
                  {t('channels.onebot.testConnection')}
                </Button>
              </div>
              {onebot11Info && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  {onebot11Info.nickname && <Chip tone="accent">{onebot11Info.nickname}</Chip>}
                  {onebot11Info.user_id > 0 && <span className="font-mono text-faint">#{onebot11Info.user_id}</span>}
                  {onebot11Info.app_name && <Chip>{onebot11Info.app_name}</Chip>}
                  <StatusChip tone="success">{t('channels.onebot.connected')}</StatusChip>
                </div>
              )}
            </div>
          </div>
        )}

        {onebot12 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('channels.field.eventDelivery')}
              hint={
                form.onebot12Mode === 'ws_reverse'
                  ? t('channels.hint.onebotReverse')
                  : form.onebot12Mode === 'webhook'
                    ? t('channels.hint.onebotWebhook')
                    : t('channels.hint.onebotWS')
              }
            >
              <Select value={form.onebot12Mode} onChange={(v) => set('onebot12Mode', v)} options={ONEBOT_MODES} />
            </Field>
            <Field
              label={t('channels.field.apiBase')}
              hint={form.onebot12Mode === 'ws_reverse' ? t('channels.hint.onebotApiBaseOptional') : t('channels.hint.onebot12ApiBase')}
            >
              <Input mono placeholder={form.onebot12Mode === 'ws' ? 'ws://127.0.0.1:8088' : 'http://127.0.0.1:8088'} {...text('apiBase')} />
            </Field>
            {tokenField(t('channels.field.accessToken'), t('channels.placeholder.onebotToken'), t('channels.hint.onebotToken'))}
            <Field label={t('channels.field.scenes')} hint={t('channels.hint.onebot12Scenes')} className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {ONEBOT12_SCENES.map((s) => (
                  <Checkbox key={s.id} checked={form.onebot12Scenes.includes(s.id)} onChange={(v) => toggleOneBot12Scene(s.id, v)} label={t(s.labelKey)} />
                ))}
              </div>
            </Field>
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">
                  {(form.onebot12Mode === '' || form.onebot12Mode === 'ws')
                    ? t('channels.onebot.wsLiveHint')
                    : t('channels.onebot.verifyHint')}
                </div>
                <Button
                  size="sm"
                  onClick={testOneBot12}
                  loading={busy === 'test'}
                  disabled={busy !== null || reloading || (form.apiBase.trim() === '' && !existing?.api_base)}
                >
                  {t('channels.onebot.testConnection')}
                </Button>
              </div>
              {onebot12Info && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  {onebot12Info.impl && <Chip tone="accent">{onebot12Info.impl}</Chip>}
                  {onebot12Info.version && <span className="font-mono text-faint">v{onebot12Info.version}</span>}
                  {onebot12Info.onebot_version && <Chip>OB{onebot12Info.onebot_version}</Chip>}
                  <StatusChip tone="success">{t('channels.onebot.connected')}</StatusChip>
                </div>
              )}
            </div>
          </div>
        )}

        {email && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.emailMode')} hint={t('channels.hint.emailMode')}>
              <Select value={form.emailMode} onChange={(v) => set('emailMode', v)} options={EMAIL_MODES} />
            </Field>
            <Field label={t('channels.field.mailbox')} hint={t('channels.hint.mailbox')}>
              <Input mono placeholder="INBOX" {...text('mailbox')} />
            </Field>
            <Field label={t('channels.field.imapHost')}>
              <Input mono placeholder="imap.example.com" {...text('imapHost')} />
            </Field>
            <Field label={t('channels.field.imapPort')}>
              <Input mono inputMode="numeric" placeholder="993" {...text('imapPort')} />
            </Field>
            <Field label={t('channels.field.smtpHost')}>
              <Input mono placeholder="smtp.example.com" {...text('smtpHost')} />
            </Field>
            <Field label={t('channels.field.smtpPort')}>
              <Input mono inputMode="numeric" placeholder="465" {...text('smtpPort')} />
            </Field>
            <Field label={t('channels.field.emailUsername')}>
              <Input mono placeholder="bot@example.com" {...text('username')} />
            </Field>
            <SecretField
              label={t('channels.field.emailPassword')}
              value={form.password}
              onChange={(v) => set('password', v)}
              placeholder={secretPlaceholder(hasPassword, existing?.password_ref, t('channels.placeholder.emailPassword'))}
              stored={hasPassword}
              clear={form.clearPassword}
              onClear={(v) => set('clearPassword', v)}
              clearLabel={t('channels.clearPassword')}
            />
            <Field label={t('channels.field.smtpUsername')} hint={t('channels.hint.smtpUsername')}>
              <Input mono placeholder="bot@example.com" {...text('smtpUsername')} />
            </Field>
            <SecretField
              label={t('channels.field.smtpPassword')}
              hint={t('channels.hint.smtpPassword')}
              value={form.smtpPassword}
              onChange={(v) => set('smtpPassword', v)}
              placeholder={secretPlaceholder(hasSMTPPassword, existing?.smtp_password_ref, t('channels.placeholder.smtpPassword'))}
              stored={hasSMTPPassword}
              clear={form.clearSMTPPassword}
              onClear={(v) => set('clearSMTPPassword', v)}
              clearLabel={t('channels.clearSMTPPassword')}
            />
            <Field label={t('channels.field.fromAddress')} hint={t('channels.hint.fromAddress')}>
              <Input mono placeholder={t('channels.placeholder.emailFromAddress')} {...text('fromAddress')} />
            </Field>
            <Field label={t('channels.field.pollInterval')} hint={t('channels.hint.pollInterval')}>
              <Input mono placeholder="30s" {...text('pollInterval')} />
            </Field>
            <Field label={t('channels.field.allowFrom')} hint={t('channels.hint.allowFrom')}>
              <Input mono placeholder={t('channels.placeholder.emailAllowFrom')} {...text('allowFrom')} />
            </Field>
            <Field label={t('channels.field.allowDomains')} hint={t('channels.hint.allowDomains')}>
              <Input mono placeholder={t('channels.placeholder.emailAllowDomains')} {...text('allowDomains')} />
            </Field>
            <Checkbox
              className="sm:col-span-2"
              checked={form.markSeen}
              onChange={(v) => set('markSeen', v)}
              label={t('channels.emailMarkSeen')}
              hint={t('channels.hint.emailMarkSeen')}
            />
            <div className="flex flex-col gap-2 rounded-ctl border border-line bg-surface2 p-2.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted">{t('channels.email.liveHint')}</div>
                <Button
                  size="sm"
                  onClick={testEmail}
                  loading={busy === 'test'}
                  disabled={
                    busy !== null ||
                    reloading ||
                    form.imapHost.trim() === '' ||
                    form.smtpHost.trim() === '' ||
                    form.username.trim() === '' ||
                    (form.password.trim() === '' && !hasPassword)
                  }
                >
                  {t('channels.email.testConnection')}
                </Button>
              </div>
              {emailInfo && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2 text-xs">
                  <StatusChip tone={emailInfo.imap_ok ? 'success' : 'danger'}>{t('channels.email.imapOk')}</StatusChip>
                  <StatusChip tone={emailInfo.smtp_ok ? 'success' : 'danger'}>{t('channels.email.smtpOk')}</StatusChip>
                  <Chip tone={emailInfo.idle_support ? 'accent' : 'neutral'}>
                    {emailInfo.idle_support ? t('channels.email.idleSupported') : t('channels.email.idleUnsupported')}
                  </Chip>
                  <Chip>{t('channels.email.mailboxCount', { mailbox: emailInfo.mailbox, n: emailInfo.messages })}</Chip>
                </div>
              )}
            </div>
          </div>
        )}

        {form.type === 'ghhook' && secretField(t('channels.field.webhookSecret'), t('channels.placeholder.githubSecret'), t('channels.hint.githubSecret'))}

        {form.type === 'webhook' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.replyTimeout')} hint={t('channels.hint.replyTimeout')}>
              <Input mono placeholder="55s" {...text('timeout')} />
            </Field>
            {/* Full width: the kit truncates a checkbox label that does not fit. */}
            <Checkbox className="sm:col-span-2" checked={form.async} onChange={(v) => set('async', v)} label={t('channels.asyncReply')} />
          </div>
        )}

        {bridge && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.deliverUrl')} hint={t('channels.hint.deliverUrl')}>
              <Input mono placeholder="https://adapter.example.com/deliver" {...text('deliverURL')} />
            </Field>
            <Field label={t('channels.field.deliveryTimeout')} hint={t('channels.hint.deliveryTimeout')}>
              <Input mono placeholder="10s" {...text('timeout')} />
            </Field>
            {secretField(t('channels.field.inboundSecret'), t('channels.placeholder.inboundSecret'), t('channels.hint.inboundSecret'))}
            {tokenField(t('channels.field.outboundToken'), t('channels.placeholder.outboundToken'), t('channels.hint.outboundToken'))}
          </div>
        )}

        {openai && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('channels.field.auth')}
              hint={
                form.auth === 'user_token'
                  ? t('channels.hint.authUserToken')
                  : form.auth === 'none'
                    ? t('channels.hint.authNone')
                    : undefined
              }
            >
              <Select value={form.auth} onChange={(v) => set('auth', v)} options={OPENAI_AUTH_MODES} placeholder={form.auth === '' ? t('channels.chooseAuth') : undefined} />
            </Field>
            {form.auth === 'key' ? (
              <SecretField
                label={t('channels.field.apiKeys')}
                hint={t('channels.hint.apiKeys')}
                value={form.keys}
                onChange={(v) => set('keys', v)}
                placeholder={keysPlaceholder(existing)}
                stored={hasKeys}
                clear={form.clearKeys}
                onClear={(v) => set('clearKeys', v)}
                clearLabel={t('channels.clearKeys')}
              />
            ) : (
              <div className="hidden sm:block" />
            )}
            <Field label={t('channels.field.journal')} hint={t('channels.hint.journal')}>
              <Select value={form.journal} onChange={(v) => set('journal', v)} options={JOURNAL_MODES} placeholder={form.journal === '' ? t('channels.placeholder.journalDefault') : undefined} />
            </Field>
            <Field label={t('channels.field.requestTimeout')} hint={t('channels.hint.requestTimeout')}>
              <Input mono placeholder="600s" {...text('timeout')} />
            </Field>
            <Field label={t('channels.field.maxRequestBytes')} hint={t('channels.hint.maxRequestBytes')}>
              <Input mono inputMode="numeric" placeholder="33554432" {...text('maxRequestBytes')} />
            </Field>
            <Checkbox
              className="sm:col-span-2"
              checked={form.exposeReasoning}
              onChange={(v) => set('exposeReasoning', v)}
              label={t('channels.exposeReasoning')}
              hint={t('channels.hint.exposeReasoning')}
            />
          </div>
        )}

        <div className="mt-1 border-t border-line pt-3">
          <h3 className="mb-2 text-base font-semibold">{t('channels.mediaHeading')}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('channels.field.mediaAllow')} hint={t('channels.hint.mediaAllow')}>
              <Input mono placeholder="image/*, application/pdf" {...text('mediaAllow')} />
            </Field>
            <Field label={t('channels.field.mediaMax')} hint={t('channels.hint.mediaMax')}>
              <Input mono inputMode="numeric" placeholder="8388608" {...text('mediaMax')} />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  )
}
