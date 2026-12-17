// Users: the profiles behind the identity layer. The list is on the left; the
// selected profile (handles, quota, model layer, audit trail) lives in the URL.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { RotateCw, Send, Upload, User } from 'lucide-react'
import { ApiError, errorMessage, featureOff } from '@/api/client'
import type { Invite } from '@/api/types'
import { AsyncView, Banner, Button, EmptyState, IconButton, Loading, Page, SearchBox } from '@/components/ui'
import { Split } from '@/components/ui/Split'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { t } from '@/i18n'
import { canInvite, isPathVisible } from '@/nav'
import { useClient, useSession } from '@/state/session'
import { info, toast, toastError } from '@/state/ui'
import { ImportBundleDialog, InviteDialog } from './users/dialogs'
import { byText, useAlive, userSummary, userTitle, type Notice } from './users/helpers'
import { PaneNote, RailRow } from './users/rail'
import { UserDetail } from './users/UserDetail'

export default function Users() {
  const client = useClient()
  const navigate = useNavigate()
  const runtime = useSession(s => s.runtime)
  const setup = isPathVisible('/configuration/identity', runtime)
  const invites = canInvite(runtime)
  const bundles = runtime?.administration?.bundles !== false
  const { id } = useParams<{ id: string }>()
  const alive = useAlive()
  const [filter, setFilter] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [invite, setInvite] = useState<Invite | null>(null)
  const [inviting, setInviting] = useState(false)
  const [importingBundle, setImportingBundle] = useState(false)

  const list = useAsync(
    async (signal) => {
      const l = await client.users(signal)
      // A list that loads again supersedes whatever the last action reported.
      if (!signal.aborted) setNotice(null)
      return l
    },
    [client],
  )
  const detail = useAsync((signal) => client.user(id ?? '', signal), [client, id], { enabled: !!id })

  const refresh = () => {
    list.reload()
    if (id) detail.reload()
  }
  useScreenActions({ refresh, back: id ? () => navigate('/users') : undefined })

  const users = useMemo(() => [...(list.data?.users ?? [])].sort((a, b) => byText(userTitle(a), userTitle(b))), [list.data])
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (q === '') return users
    return users.filter((u) => `${u.display_name ?? ''} ${u.email ?? ''} ${u.user_id}`.toLowerCase().includes(q))
  }, [users, filter])

  // Mints a single-use registration code and shows it once.
  const inFlight = useRef(false)
  const issueInvite = useCallback(async () => {
    if (!invites || inFlight.current) return
    inFlight.current = true
    setInviting(true)
    try {
      const inv = await client.issueInvite()
      if (alive.current) setInvite(inv)
    } catch (err) {
      const off = featureOff(err)
      if (off) void info({ title: t('users.invitesUnavailable'), message: off })
      else toastError(err)
    } finally {
      inFlight.current = false
      if (alive.current) setInviting(false)
    }
  }, [client, alive, invites])

  // Consume an explicit command-palette action once. A pasted URL must
  // never issue a registration code.
  const location = useLocation()
  const consumed = useRef('')
  useEffect(() => {
    if (!location.state?.issueInvite || consumed.current === location.key) return
    consumed.current = location.key
    navigate('/users', { replace: true, state: null })
    if (invites) void issueInvite()
  }, [location, invites, issueInvite, navigate])

  // Older runtimes report this only when the users endpoint is read.
  if (list.error instanceof ApiError && list.error.status === 503 && /identity/i.test(list.error.message)) {
    return (
      <Page title={t('nav.identity')}>
        <EmptyState title={t('identity.off')} guidance={t('identity.intro')}
          actionLabel={setup ? t('identity.configure') : undefined} onAction={() => navigate('/configuration/identity')} />
      </Page>
    )
  }

  const total = users.length
  const count = total === 0 ? t('users.countNone') : shown.length === 0 ? t('users.countNoMatch') : t('users.countShown', { shown: shown.length, total })
  // The detail on screen must be the selected profile's, not the previous one's.
  const current = id && detail.data?.profile?.user_id === id ? detail.data : undefined

  const empty = invites ? 'identity.emptyInvite' : runtime?.administration?.users_api ? 'identity.emptyOpen' : 'identity.empty'
  const left = (
    <div className="flex min-h-0 flex-1 flex-col gap-2 rounded-card border border-line bg-surface p-2.5">
      <SearchBox value={filter} onChange={setFilter} placeholder={t('users.filterPlaceholder')} />
      <div className="px-1 font-mono text-xs text-faint">{count}</div>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1">
        {total === 0 && <PaneNote>{t(empty)}</PaneNote>}
        {shown.map((u) => (
          <RailRow
            key={u.user_id}
            icon={User}
            title={userTitle(u)}
            caption={userSummary(u)}
            active={u.user_id === id}
            onClick={() => navigate('/users/' + encodeURIComponent(u.user_id))}
          />
        ))}
      </div>
    </div>
  )

  const right = (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {!id ? (
        total > 0 && <PaneNote lowered>{t('users.selectHint')}</PaneNote>
      ) : current ? (
        <UserDetail
          key={id}
          detail={current}
          onNotice={(n) => {
            if (alive.current) setNotice(n)
          }}
          onChanged={(scope) => {
            if (!alive.current) return
            setNotice(null)
            if (scope === 'all') list.reload()
            detail.reload()
          }}
          onDeleted={() => {
            if (!alive.current) return
            navigate('/users', { replace: true })
            list.reload()
          }}
        />
      ) : detail.error && !detail.loading ? (
        <Banner tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{errorMessage(detail.error)}</span>
            <Button size="sm" icon={RotateCw} onClick={() => detail.reload()}>
              {t('common.retry')}
            </Button>
          </div>
        </Banner>
      ) : (
        <Loading text={t('users.loadingProfile')} />
      )}
    </div>
  )

  return (
    <Page
      title={t('users.title')}
      subtitle={t('users.subtitle')}
      scroll={false}
      meta={
        list.data ? (
          <span>{t('users.meta', { n: total, day: list.data.day })}</span>
        ) : null
      }
      banner={
        notice ? (
          <Banner tone={notice.tone} onClose={() => setNotice(null)}>
            {notice.text}
          </Banner>
        ) : null
      }
      actions={
        <>
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={refresh} />
          {setup && <Button onClick={() => navigate('/configuration/identity')}>{t('identity.configure')}</Button>}
          {list.data && bundles && <Button icon={Upload} onClick={() => setImportingBundle(true)}>
            {t('users.importBundle')}
          </Button>}
          {list.data && invites && <Button variant="primary" icon={Send} loading={inviting} onClick={issueInvite}>
            {t('users.invite')}
          </Button>}
        </>
      }
    >
      <AsyncView loading={list.loading} error={list.error} hasData={!!list.data} retry={() => list.reload()} loadingText={t('common.loading')} offTitle={t('users.identityOff')}>
        <Split fixed="left" initial={340} min={260} max={560} storageKey="users" left={left} right={right} />
      </AsyncView>
      <InviteDialog invite={invite} onClose={() => setInvite(null)} />
      {bundles && importingBundle && (
        <ImportBundleDialog
          onClose={() => setImportingBundle(false)}
          onImported={() => {
            toast(t('users.bundle.importedToast'), 'success')
            list.reload()
          }}
        />
      )}
    </Page>
  )
}
