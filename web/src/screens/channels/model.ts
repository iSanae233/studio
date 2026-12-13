// Channel helpers shared by the list and the editor: titles, the form model
// and the draft the API takes. The rules mirror build() in the desktop app's
// channels.go so both clients send the same thing.
import type { Channel, ChannelDraft } from '@/api/types'
import { splitList } from '@/lib/format'
import { t } from '@/i18n'

export const CHANNEL_TYPES = ['webhook', 'telegram', 'qq', 'feishu', 'wecom', 'discord', 'slack', 'onebot11', 'onebot12', 'email', 'ghhook', 'bridge', 'openai']
export const TELEGRAM_MODES = ['polling', 'webhook', 'auto']
export const QQ_MODES = ['websocket', 'webhook']
export const FEISHU_MODES = ['websocket', 'webhook']
export const FEISHU_LARK_API_BASE = 'https://open.larksuite.com'
export const DISCORD_MODES = ['gateway', 'interactions']
export const SLACK_MODES = ['socket', 'events']
export const ONEBOT_MODES = ['ws', 'ws_reverse', 'webhook']
export const EMAIL_MODES = ['idle', 'polling']
/** QQ scenes in display order, each with the key of its label; the runtime listens to the first three when none are listed. */
export const QQ_SCENES = [
  { id: 'c2c', labelKey: 'channels.scene.c2c' },
  { id: 'group', labelKey: 'channels.scene.group' },
  { id: 'group_all', labelKey: 'channels.scene.groupAll' },
  { id: 'guild', labelKey: 'channels.scene.guild' },
  { id: 'dm', labelKey: 'channels.scene.dm' },
]
export const QQ_DEFAULT_SCENES = ['c2c', 'group', 'guild']
export const FEISHU_SCENES = [
  { id: 'p2p', labelKey: 'channels.scene.p2p' },
  { id: 'group', labelKey: 'channels.scene.group' },
  { id: 'group_all', labelKey: 'channels.scene.groupAll' },
]
export const FEISHU_DEFAULT_SCENES = ['p2p', 'group']
export const DISCORD_SCENES = [
  { id: 'dm', labelKey: 'channels.scene.discordDm' },
  { id: 'guild', labelKey: 'channels.scene.discordGuild' },
  { id: 'guild_all', labelKey: 'channels.scene.discordGuildAll' },
]
export const DISCORD_DEFAULT_SCENES = ['dm', 'guild']
export const SLACK_SCENES = [
  { id: 'dm', labelKey: 'channels.scene.slackDm' },
  { id: 'mention', labelKey: 'channels.scene.slackMention' },
  { id: 'channel_all', labelKey: 'channels.scene.slackChannelAll' },
]
export const SLACK_DEFAULT_SCENES = ['dm', 'mention']
export const ONEBOT11_SCENES = [
  { id: 'private', labelKey: 'channels.scene.onebotPrivate' },
  { id: 'group', labelKey: 'channels.scene.onebotGroup' },
  { id: 'group_all', labelKey: 'channels.scene.onebotGroupAll' },
]
export const ONEBOT11_DEFAULT_SCENES = ['private', 'group']
export const ONEBOT12_SCENES = [
  { id: 'private', labelKey: 'channels.scene.onebotPrivate' },
  { id: 'group', labelKey: 'channels.scene.onebotGroup' },
  { id: 'group_all', labelKey: 'channels.scene.onebotGroupAll' },
  { id: 'channel', labelKey: 'channels.scene.onebotChannel' },
  { id: 'channel_all', labelKey: 'channels.scene.onebotChannelAll' },
]
export const ONEBOT12_DEFAULT_SCENES = ['private', 'group', 'channel']
export const OPENAI_AUTH_MODES = ['key', 'user_token', 'none']
export const JOURNAL_MODES = ['metadata', 'full', 'off']

/** The agents a channel routes to: an openai channel may expose several. */
export function channelAgents(ch: Channel): string {
  const agents = ch.agents ?? []
  return agents.length > 0 ? agents.join(', ') : ch.agent
}

export function channelTitle(ch: Channel): string {
  return ch.name ? ch.name : `${ch.type} #${ch.index + 1}`
}

/** "8 MiB" for a byte limit; exact multiples stay exact, the rest get one decimal. */
export function humanBytes(n: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let v = n
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return `${Number.isInteger(v) ? v : v.toFixed(1)} ${units[u]}`
}

/** What the form holds: every control's text, whatever the selected type shows. */
export interface ChannelForm {
  name: string
  type: string
  agent: string
  path: string
  mode: string
  token: string
  secret: string
  secretToken: string
  clearToken: boolean
  clearSecret: boolean
  clearSecretToken: boolean
  allowUsers: string
  timeout: string
  deliverURL: string
  async: boolean
  mediaAllow: string
  mediaMax: string
  // openai
  agents: string
  auth: string
  keys: string
  clearKeys: boolean
  journal: string
  maxRequestBytes: string
  exposeReasoning: boolean
  // qq / feishu / wecom / discord / slack
  qqMode: string
  feishuMode: string
  feishuScenes: string[]
  discordMode: string
  discordScenes: string[]
  publicKey: string
  slackMode: string
  slackScenes: string[]
  onebot11Mode: string
  onebot11Scenes: string[]
  onebot12Mode: string
  onebot12Scenes: string[]
  appToken: string
  clearAppToken: boolean
  appID: string
  corpID: string
  agentID: string
  encryptKey: string
  clearEncryptKey: boolean
  scenes: string[]
  apiBase: string
  markdown: boolean
  // email
  emailMode: string
  imapHost: string
  imapPort: string
  smtpHost: string
  smtpPort: string
  username: string
  password: string
  clearPassword: boolean
  smtpUsername: string
  smtpPassword: string
  clearSMTPPassword: boolean
  fromAddress: string
  mailbox: string
  pollInterval: string
  markSeen: boolean
  allowFrom: string
  allowDomains: string
}

export function formFor(existing: Channel | null, agents: string[], virtualCell = false): ChannelForm {
  const form: ChannelForm = {
    name: '',
    type: virtualCell ? 'telegram' : 'webhook',
    agent: agents[0] ?? '',
    path: '',
    mode: virtualCell ? 'webhook' : 'polling',
    token: '',
    secret: '',
    secretToken: '',
    clearToken: false,
    clearSecret: false,
    clearSecretToken: false,
    allowUsers: '',
    timeout: '',
    deliverURL: '',
    async: false,
    mediaAllow: '',
    mediaMax: '',
    agents: '',
    auth: 'key',
    keys: '',
    clearKeys: false,
    journal: 'metadata',
    maxRequestBytes: '',
    exposeReasoning: false,
    qqMode: 'websocket',
    feishuMode: 'websocket',
    feishuScenes: [...FEISHU_DEFAULT_SCENES],
    discordMode: 'gateway',
    discordScenes: [...DISCORD_DEFAULT_SCENES],
    publicKey: '',
    slackMode: 'socket',
    slackScenes: [...SLACK_DEFAULT_SCENES],
    onebot11Mode: 'ws',
    onebot11Scenes: [...ONEBOT11_DEFAULT_SCENES],
    onebot12Mode: 'ws',
    onebot12Scenes: [...ONEBOT12_DEFAULT_SCENES],
    appToken: '',
    clearAppToken: false,
    appID: '',
    corpID: '',
    agentID: '',
    encryptKey: '',
    clearEncryptKey: false,
    scenes: [...QQ_DEFAULT_SCENES],
    apiBase: '',
    markdown: false,
    emailMode: 'idle',
    imapHost: '',
    imapPort: '993',
    smtpHost: '',
    smtpPort: '465',
    username: '',
    password: '',
    clearPassword: false,
    smtpUsername: '',
    smtpPassword: '',
    clearSMTPPassword: false,
    fromAddress: '',
    mailbox: 'INBOX',
    pollInterval: '',
    markSeen: true,
    allowFrom: '',
    allowDomains: '',
  }
  if (!existing) return form
  // A file may use the agent: shorthand for an openai channel's single agent.
  // Without the fallback the list would open empty and saving the form
  // unchanged would be refused for having no agents.
  const exposed = existing.agents ?? []
  const agentList = exposed.length > 0 ? exposed.join(', ') : existing.type === 'openai' ? (existing.agent ?? '') : ''
  // Optional fields are omitted on the wire when empty, hence the fallbacks.
  // A type, agent or mode the form cannot offer is left unselected so saving
  // asks for a choice instead of silently picking one.
  return {
    ...form,
    name: existing.name ?? '',
    type: CHANNEL_TYPES.includes(existing.type) ? existing.type : '',
    agent: agents.includes(existing.agent) ? existing.agent : '',
    path: existing.path ?? '',
    mode: virtualCell ? 'webhook' : TELEGRAM_MODES.includes(existing.mode) ? existing.mode : 'polling',
    timeout: existing.timeout ?? '',
    deliverURL: existing.deliver_url ?? '',
    allowUsers: (existing.allow_users ?? []).join(', '),
    async: existing.async ?? false,
    mediaAllow: (existing.media_allow ?? []).join(', '),
    mediaMax: existing.media_max_bytes > 0 ? String(existing.media_max_bytes) : '',
    agents: agentList,
    // An auth or journal mode the file does not state stays unselected: the
    // runtime asks for an auth mode, and a blank journal keeps the stored one.
    auth: OPENAI_AUTH_MODES.includes(existing.auth ?? '') ? (existing.auth as string) : '',
    journal: JOURNAL_MODES.includes(existing.journal ?? '') ? (existing.journal as string) : '',
    maxRequestBytes: (existing.max_request_bytes ?? 0) > 0 ? String(existing.max_request_bytes) : '',
    exposeReasoning: existing.expose_reasoning ?? false,
    qqMode: existing.type === 'qq' && QQ_MODES.includes(existing.mode) ? existing.mode : 'websocket',
    feishuMode: existing.type === 'feishu' && FEISHU_MODES.includes(existing.mode) ? existing.mode : 'websocket',
    feishuScenes:
      existing.type === 'feishu' && (existing.scenes ?? []).length > 0
        ? (existing.scenes ?? []).map((s) => s.toLowerCase())
        : [...FEISHU_DEFAULT_SCENES],
    discordMode: existing.type === 'discord' && DISCORD_MODES.includes(existing.mode) ? existing.mode : 'gateway',
    discordScenes:
      existing.type === 'discord' && (existing.scenes ?? []).length > 0
        ? (existing.scenes ?? []).map((s) => s.toLowerCase())
        : [...DISCORD_DEFAULT_SCENES],
    publicKey: existing.public_key ?? '',
    slackMode: existing.type === 'slack' && SLACK_MODES.includes(existing.mode) ? existing.mode : 'socket',
    slackScenes:
      existing.type === 'slack' && (existing.scenes ?? []).length > 0
        ? (existing.scenes ?? []).map((s) => s.toLowerCase())
        : [...SLACK_DEFAULT_SCENES],
    onebot11Mode: existing.type === 'onebot11' && ONEBOT_MODES.includes(existing.mode) ? existing.mode : 'ws',
    onebot11Scenes:
      existing.type === 'onebot11' && (existing.scenes ?? []).length > 0
        ? (existing.scenes ?? []).map((s) => s.toLowerCase())
        : [...ONEBOT11_DEFAULT_SCENES],
    onebot12Mode: existing.type === 'onebot12' && ONEBOT_MODES.includes(existing.mode) ? existing.mode : 'ws',
    onebot12Scenes:
      existing.type === 'onebot12' && (existing.scenes ?? []).length > 0
        ? (existing.scenes ?? []).map((s) => s.toLowerCase())
        : [...ONEBOT12_DEFAULT_SCENES],
    appID: existing.app_id ?? '',
    corpID: existing.corp_id ?? '',
    agentID: (existing.agent_id ?? 0) > 0 ? String(existing.agent_id) : '',
    scenes: existing.type === 'qq' && (existing.scenes ?? []).length > 0 ? (existing.scenes ?? []).map((s) => s.toLowerCase()) : [...QQ_DEFAULT_SCENES],
    apiBase: existing.api_base ?? '',
    markdown: existing.markdown ?? false,
    emailMode: existing.type === 'email' && EMAIL_MODES.includes(existing.mode) ? existing.mode : 'idle',
    imapHost: existing.imap_host ?? '',
    imapPort: (existing.imap_port ?? 0) > 0 ? String(existing.imap_port) : '993',
    smtpHost: existing.smtp_host ?? '',
    smtpPort: (existing.smtp_port ?? 0) > 0 ? String(existing.smtp_port) : '465',
    username: existing.username ?? '',
    smtpUsername: existing.smtp_username ?? '',
    fromAddress: existing.from_address ?? '',
    mailbox: existing.mailbox ?? 'INBOX',
    pollInterval: existing.poll_interval ?? '',
    markSeen: existing.mark_seen ?? true,
    allowFrom: (existing.allow_from ?? []).join(', '),
    allowDomains: (existing.allow_domains ?? []).join(', '),
  }
}

/** The placeholder of the write-only openai keys field. */
export function keysPlaceholder(existing: Channel | null): string {
  const refs = existing?.key_refs ?? []
  if (refs.length > 0) return t('channels.placeholder.keysStoredRefs', { refs: refs.join(', ') })
  if (existing?.has_keys) return t('channels.placeholder.keepStoredKeys')
  return '${COMPAT_API_KEY}'
}

/**
 * The placeholder of a write-only secret field: the reference when the config
 * stores one, the keep-on-blank rule when it stores a value, else what to type.
 */
export function secretPlaceholder(set: boolean, ref: string | undefined, empty: string): string {
  if (ref) return t('channels.placeholder.storedRef', { ref })
  if (set) return t('channels.placeholder.keepStoredValue')
  return empty
}

const INTEGER = /^[+-]?\d+$/

export type DraftResult = { draft: ChannelDraft; error?: undefined } | { draft?: undefined; error: string }

/** Checks the form and builds the draft; the runtime validates the rest. */
export function buildDraft(f: ChannelForm): DraftResult {
  const draft: ChannelDraft = { name: f.name.trim(), type: f.type, agent: f.agent }
  if (draft.name === '') return { error: t('channels.error.nameRequired') }
  if (draft.type === '') return { error: t('channels.chooseType') }
  // An openai channel names its agents in a list of its own.
  if (draft.type !== 'openai' && draft.agent === '') return { error: t('channels.chooseAgent') }

  const path = f.path.trim()
  if (path) draft.path = path
  // Secrets go out as typed even when the selected type hides their field,
  // as the desktop app does; a blank one keeps the stored value.
  if (f.token) draft.token = f.token
  if (f.secret) draft.secret = f.secret
  if (f.secretToken) draft.secret_token = f.secretToken
  if (f.clearToken) draft.clear_token = true
  if (f.clearSecret) draft.clear_secret = true
  if (f.clearSecretToken) draft.clear_secret_token = true

  switch (draft.type) {
    case 'telegram': {
      draft.mode = f.mode
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (draft.mode === 'polling') {
        delete draft.path
        delete draft.secret_token
        delete draft.clear_secret_token
      }
      const ids: number[] = []
      for (const part of splitList(f.allowUsers)) {
        const id = Number(part)
        // An id past 2^53 would be rounded on its way through JSON.
        if (!INTEGER.test(part) || !Number.isSafeInteger(id)) return { error: t('channels.error.allowUserNotNumeric', { value: part }) }
        ids.push(id)
      }
      if (ids.length) draft.allow_users = ids
      break
    }
    case 'webhook': {
      const timeout = f.timeout.trim()
      if (timeout) draft.timeout = timeout
      if (f.async) draft.async = true
      break
    }
    case 'qq': {
      draft.mode = f.qqMode
      draft.app_id = f.appID.trim()
      if (draft.app_id === '') return { error: t('channels.error.appIdRequired') }
      const scenes = QQ_SCENES.map((s) => s.id).filter((id) => f.scenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (f.markdown) draft.markdown = true
      // The gateway needs no route; only webhook mode mounts one.
      if (f.qqMode === 'websocket') delete draft.path
      break
    }
    case 'feishu': {
      draft.mode = f.feishuMode || 'websocket'
      draft.app_id = f.appID.trim()
      if (draft.app_id === '') return { error: t('channels.error.appIdRequired') }
      const scenes = FEISHU_SCENES.map((s) => s.id).filter((id) => f.feishuScenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (f.markdown) draft.markdown = true
      if (f.encryptKey) draft.encrypt_key = f.encryptKey
      if (f.clearEncryptKey) draft.clear_encrypt_key = true
      if (draft.mode === 'websocket') delete draft.path
      break
    }
    case 'wecom': {
      draft.corp_id = f.corpID.trim()
      if (draft.corp_id === '') return { error: t('channels.error.corpIdRequired') }
      const aidRaw = f.agentID.trim()
      const aid = Number(aidRaw)
      if (!INTEGER.test(aidRaw) || !Number.isSafeInteger(aid) || aid <= 0) {
        return { error: t('channels.error.agentIdRequired') }
      }
      draft.agent_id = aid
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (f.markdown) draft.markdown = true
      if (f.encryptKey) draft.encrypt_key = f.encryptKey
      if (f.clearEncryptKey) draft.clear_encrypt_key = true
      break
    }
    case 'discord': {
      draft.mode = f.discordMode || 'gateway'
      const appID = f.appID.trim()
      if (appID) draft.app_id = appID
      const pk = f.publicKey.trim()
      if (pk) draft.public_key = pk
      const scenes = DISCORD_SCENES.map((s) => s.id).filter((id) => f.discordScenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (draft.mode === 'gateway') delete draft.path
      break
    }
    case 'slack': {
      draft.mode = f.slackMode || 'socket'
      if (f.appToken) draft.app_token = f.appToken
      if (f.clearAppToken) draft.clear_app_token = true
      const scenes = SLACK_SCENES.map((s) => s.id).filter((id) => f.slackScenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      const base = f.apiBase.trim()
      if (base) draft.api_base = base
      if (draft.mode === 'socket') delete draft.path
      break
    }
    case 'onebot11': {
      draft.mode = f.onebot11Mode || 'ws'
      const base = f.apiBase.trim()
      if ((draft.mode === 'ws' || draft.mode === 'webhook') && base === '') {
        return { error: t('channels.error.onebotApiBaseRequired') }
      }
      if (base) draft.api_base = base
      const scenes = ONEBOT11_SCENES.map((s) => s.id).filter((id) => f.onebot11Scenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      if (draft.mode === 'ws') delete draft.path
      break
    }
    case 'onebot12': {
      draft.mode = f.onebot12Mode || 'ws'
      const base = f.apiBase.trim()
      if ((draft.mode === 'ws' || draft.mode === 'webhook') && base === '') {
        return { error: t('channels.error.onebotApiBaseRequired') }
      }
      if (base) draft.api_base = base
      const scenes = ONEBOT12_SCENES.map((s) => s.id).filter((id) => f.onebot12Scenes.includes(id))
      if (scenes.length === 0) return { error: t('channels.error.sceneRequired') }
      draft.scenes = scenes
      if (draft.mode === 'ws') delete draft.path
      break
    }
    case 'email': {
      draft.mode = f.emailMode || 'idle'
      draft.imap_host = f.imapHost.trim()
      if (draft.imap_host === '') return { error: t('channels.error.imapHostRequired') }
      const imapPortRaw = f.imapPort.trim()
      if (imapPortRaw !== '') {
        const n = Number(imapPortRaw)
        if (!INTEGER.test(imapPortRaw) || !Number.isSafeInteger(n) || n < 1 || n > 65535) {
          return { error: t('channels.error.invalidPort') }
        }
        draft.imap_port = n
      }
      draft.smtp_host = f.smtpHost.trim()
      if (draft.smtp_host === '') return { error: t('channels.error.smtpHostRequired') }
      const smtpPortRaw = f.smtpPort.trim()
      if (smtpPortRaw !== '') {
        const n = Number(smtpPortRaw)
        if (!INTEGER.test(smtpPortRaw) || !Number.isSafeInteger(n) || n < 1 || n > 65535) {
          return { error: t('channels.error.invalidPort') }
        }
        draft.smtp_port = n
      }
      draft.username = f.username.trim()
      if (draft.username === '') return { error: t('channels.error.emailUsernameRequired') }
      if (f.password) draft.password = f.password
      if (f.clearPassword) draft.clear_password = true
      const smtpUser = f.smtpUsername.trim()
      if (smtpUser) draft.smtp_username = smtpUser
      if (f.smtpPassword) draft.smtp_password = f.smtpPassword
      if (f.clearSMTPPassword) draft.clear_smtp_password = true
      const fromAddr = f.fromAddress.trim()
      if (fromAddr) draft.from_address = fromAddr
      const mailbox = f.mailbox.trim()
      if (mailbox) draft.mailbox = mailbox
      const poll = f.pollInterval.trim()
      if (poll) draft.poll_interval = poll
      draft.mark_seen = f.markSeen
      const allowFrom = splitList(f.allowFrom)
      if (allowFrom.length) draft.allow_from = allowFrom
      const allowDomains = splitList(f.allowDomains)
      if (allowDomains.length) draft.allow_domains = allowDomains
      delete draft.path
      break
    }
    case 'bridge': {
      const deliver = f.deliverURL.trim()
      if (deliver) draft.deliver_url = deliver
      const timeout = f.timeout.trim()
      if (timeout) draft.timeout = timeout
      break
    }
    case 'openai': {
      draft.agent = ''
      const agents = splitList(f.agents)
      if (agents.length) draft.agents = agents
      if (f.auth) draft.auth = f.auth
      const keys = splitList(f.keys)
      if (keys.length) draft.keys = keys
      if (f.clearKeys) draft.clear_keys = true
      if (f.journal) draft.journal = f.journal
      if (f.exposeReasoning) draft.expose_reasoning = true
      const timeout = f.timeout.trim()
      if (timeout) draft.timeout = timeout
      const limit = f.maxRequestBytes.trim()
      if (limit !== '') {
        const n = Number(limit)
        if (!INTEGER.test(limit) || !Number.isSafeInteger(n) || n < 0) return { error: t('channels.error.maxRequestBytes') }
        if (n > 0) draft.max_request_bytes = n
      }
      break
    }
  }

  const allow = splitList(f.mediaAllow)
  if (allow.length) draft.media_allow = allow
  const max = f.mediaMax.trim()
  if (max !== '') {
    const n = Number(max)
    if (!INTEGER.test(max) || !Number.isSafeInteger(n) || n < 0) return { error: t('channels.error.mediaMax') }
    if (n > 0) draft.media_max_bytes = n
  }
  return { draft }
}
