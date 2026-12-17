// Groups and shared memory have independent routes and loaders. Identity
// provides optional labels and is never required to read the registries.
import { useCallback, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { RotateCw } from 'lucide-react'
import { isPathVisible } from '@/nav'
import { AsyncView, Banner, Button, IconButton, Page } from '@/components/ui'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { t } from '@/i18n'
import { shortID } from '@/lib/format'
import { useClient, useSession } from '@/state/session'
import { byText, useAlive, userTitle, type Notice } from './users/helpers'
import { GroupsPane } from './tenancy/Groups'
import { PoolsPane } from './tenancy/Pools'
import type { Directory } from './tenancy/shared'

export default function Sharing({ kind }: { kind: 'groups' | 'pools' }) {
  const client = useClient()
  const runtime = useSession(s => s.runtime)
  const runtimeAgents = runtime?.agents
  const usersVisible = isPathVisible('/users', runtime)
  const groupsVisible = isPathVisible('/groups', runtime)
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const alive = useAlive()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [rev, setRev] = useState(0)
  const selected = params.get('id') ?? ''
  const select = (id: string) => {
    setNotice(null)
    setParams(id ? { id } : {})
  }

  const { data, error, loading, reload } = useAsync(
    async (signal) => {
      const [groups, pools, users, agents] = await Promise.all([
        groupsVisible ? client.groups(signal).catch(err => {
          if (kind === 'groups') throw err
          return [] // Pool names and permissions still work without group labels.
        }) : [],
        kind === 'pools' ? client.pools(signal) : [],
        // Pickers only: a runtime without identity still has tenancy.
        usersVisible ? client.users(signal).then(
          (l) => l.users ?? [],
          () => [],
        ) : [],
        kind === 'pools' ? client.agents(signal).catch(() => []) : [],
      ])
      if (!signal.aborted) setNotice(null)
      return { groups, pools, users, agents }
    },
    [client, usersVisible, groupsVisible, kind],
  )

  const reloadAll = useCallback(() => {
    if (!alive.current) return
    reload()
    setRev((r) => r + 1)
  }, [alive, reload])
  const notify = useCallback(
    (n: Notice | null) => {
      if (alive.current) setNotice(n)
    },
    [alive],
  )
  useScreenActions({ refresh: reloadAll })

  const dir = useMemo<Directory>(() => {
    const names = new Map<string, string>()
    for (const u of data?.users ?? []) names.set(u.user_id, userTitle(u))
    const userIDs = [...names.keys()].sort((a, b) => byText(names.get(a)!, names.get(b)!))
    const cfgAgents = (data?.agents ?? []).filter((a) => !a.spawn).map((a) => a.name)
    const fallbackAgents = (runtimeAgents ?? []).map((a) => a.name)
    const agents = (cfgAgents.length > 0 ? cfgAgents : fallbackAgents).filter(Boolean)
    return {
      groups: [...(data?.groups ?? [])].sort((a, b) => byText(a.name, b.name)),
      pools: [...(data?.pools ?? [])].sort((a, b) => byText(a.name, b.name)),
      userOptions: userIDs.map((id) => {
        const n = names.get(id)
        return { value: id, label: n && n !== id ? `${n} · ${shortID(id)}` : id }
      }),
      agents: [...new Set(agents)].sort(byText),
      who: (id) => {
        if (!id) return '—'
        const n = names.get(id)
        return n !== undefined && n !== id ? n + ' · ' + shortID(id) : id
      },
    }
  }, [data, runtimeAgents])

  const Pane = kind === 'groups' ? GroupsPane : PoolsPane
  const setup = runtime?.administration?.identity === false && isPathVisible('/configuration/identity', runtime)
  return (
    <Page
      title={t(kind === 'groups' ? 'nav.groups' : 'nav.sharedMemory')}
      scroll={false}
      meta={<span>{t(kind === 'groups' ? 'nav.groupsHint' : 'nav.sharedMemoryHint')}</span>}
      banner={notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)}>{notice.text}</Banner>
      )}
      actions={
        <>
          {setup && <Button size="sm" onClick={() => navigate('/configuration/identity')}>{t('identity.configure')}</Button>}
          {kind === 'pools' && isPathVisible('/configuration/memory', runtime) &&
            <Button size="sm" onClick={() => navigate('/configuration/memory')}>{t('identity.profiles')}</Button>}
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={reloadAll} />
        </>
      }
    >
      <AsyncView loading={loading} error={error} hasData={!!data} retry={reloadAll} loadingText={t('common.loading')}>
        <Pane dir={dir} selected={selected} onSelect={select} rev={rev} reloadAll={reloadAll} notify={notify} />
      </AsyncView>
    </Page>
  )
}
