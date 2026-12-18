import { useMemo } from 'react'
import type { MemoryStoreDraft } from '@/api/types'
import { Banner, Button, Chip, Loading } from '@/components/ui'
import { t } from '@/i18n'
import { shortID } from '@/lib/format'
import { useAsync } from '@/lib/hooks'
import { isPathVisible } from '@/nav'
import { useClient, useSession } from '@/state/session'
import { userTitle } from '../users/helpers'
import { MEMORY_BUILTIN, MEMORY_INLINE, type BuilderForm } from './model'

type Store = Pick<MemoryStoreDraft, 'name' | 'scope' | 'pool' | 'retention'>

// Named profiles come from Studio's memory API. Inline definitions use the
// runtime's map format and may still be an unsaved part of the agent draft.
function inlineStores(inline: BuilderForm['memoryInline']): Store[] {
  const stores = inline?.stores
  if (!stores || typeof stores !== 'object') return []
  return Object.entries(stores).map(([name, raw]) => ({
    name,
    scope: typeof raw?.scope === 'string' ? raw.scope : undefined,
    pool: typeof raw?.pool === 'string' ? raw.pool : undefined,
    retention: typeof raw?.retention === 'string' ? raw.retention : undefined,
  }))
}

export function AgentMemory({ form, onNavigate }: { form: BuilderForm; onNavigate?: (path: string) => void }) {
  const runtime = useSession(s => s.runtime)
  const client = useClient()
  const profile = form.memory
  const named = !!profile && profile !== MEMORY_BUILTIN && profile !== MEMORY_INLINE
  const visible = isPathVisible('/configuration/memory', runtime)
  const profiles = useAsync(signal => client.memory(signal), [client], { enabled: (named || profile === MEMORY_BUILTIN) && visible })
  const selected = profile === MEMORY_BUILTIN ? profiles.data?.builtin_profile : profiles.data?.profiles?.find(p => p.name === profile)
  const stores = useMemo(() => profile === MEMORY_INLINE ? inlineStores(form.memoryInline) : selected?.stores ?? [],
    [profile, form.memoryInline, selected])
  const pools = [...new Set(stores.flatMap(s => s.pool ? [s.pool] : []))]
  const identity = runtime?.administration?.identity
  const shared = isPathVisible('/shared-memory', runtime)
  const privateStores = profile === MEMORY_BUILTIN || stores.some(s => !s.pool && s.scope !== 'agent')
  return (
    <div className="flex flex-col gap-2 text-sm text-muted">
      {named && profiles.loading && <Loading />}
      {named && !profiles.loading && !selected && <Banner tone="warning">{t('identity.missingProfile')}</Banner>}
      {selected?.live === false && <Banner tone="warning">{t('identity.pending')}</Banner>}
      {privateStores && (
        <div className="flex flex-wrap items-center gap-2">
          <span>{t(identity === false ? 'identity.noPersonal' : 'identity.personal')}</span>
          {identity === false && onNavigate && isPathVisible('/configuration/identity', runtime) &&
            <Button size="sm" onClick={() => onNavigate('/configuration/identity')}>{t('identity.configure')}</Button>}
        </div>
      )}
      {profile === MEMORY_BUILTIN && !selected && <span>{t('identity.conversation')}</span>}
      {stores.map(s => (
        <div key={s.name} className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
          <code className="break-all text-text">{s.name}</code>
          <Chip>{s.pool ? t('identity.pool', { name: s.pool }) : t(s.scope === 'agent' ? 'memory.scopeAgent' : 'memory.scopeUser')}</Chip>
          {s.retention && <span>{t('identity.retention', { term: s.retention })}</span>}
        </div>
      ))}
      {shared && pools.length > 0 && <PoolPermissions key={JSON.stringify(pools)} names={pools} agent={form.name.trim()} onNavigate={onNavigate} />}
      {shared && onNavigate && <Button size="sm" className="self-start" onClick={() => onNavigate('/shared-memory')}>{t('nav.sharedMemory')}</Button>}
    </div>
  )
}

function PoolPermissions({ names, agent, onNavigate }: {
  names: string[]; agent: string; onNavigate?: (path: string) => void
}) {
  const client = useClient()
  const users = useSession(s => isPathVisible('/users', s.runtime))
  // Only fetch permissions for pools referenced by the selected profile.
  // Filtering by the draft name is local, so typing never starts a request.
  const { data, loading, error, reload } = useAsync(async signal => {
    const pools = await client.pools(signal)
    const bindings = await Promise.all(names.map(async name => {
      const pool = pools.find(p => p.name === name)
      const grants = pool ? await client.grants(pool.uuid, signal) : []
      return { name, pool, grants }
    }))
    const labels = new Map<string, string>()
    if (users && bindings.some(b => b.grants.some(g => g.tenant && g.tenant !== '*'))) {
      const directory = await client.users(signal).catch(() => undefined)
      for (const u of directory?.users ?? []) labels.set(u.user_id, userTitle(u) + ' · ' + shortID(u.user_id))
    }
    return { bindings, labels }
  }, [client, users])
  if (loading) return <Loading />
  if (error || !data) return <Banner tone="warning">{t('identity.unknownAccess')} <Button size="sm" onClick={() => reload()}>{t('common.retry')}</Button></Banner>
  return (
    <>
      <p>{t('identity.permissions')}</p>
      {data.bindings.map(({ name, pool, grants }) => {
        if (!pool) return <Banner key={name} tone="warning">{t('identity.missingPool', { name })}</Banner>
        const rows = grants.filter(g => g.agent === agent)
        return (
          <div key={name} className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => onNavigate?.('/shared-memory?id=' + encodeURIComponent(pool.uuid))}>{name}</Button>
            <span>{t('tenancy.pools.retentionValue', { days: pool.retention_days })}</span>
            {!rows.length && <span className="text-warning">{t(agent ? 'identity.noPermission' : 'identity.nameFirst')}</span>}
            {rows.map(g => (
              <Chip key={g.tenant}>
                {!g.tenant || g.tenant === '*' ? t(pool.owner.group ? 'tenancy.pools.everyMember' : 'identity.ownerOnly') : data.labels.get(g.tenant) ?? g.tenant}
                {' · '}{t(g.mode === 'rw' ? 'tenancy.pools.modeRW' : 'tenancy.pools.modeR')}
              </Chip>
            ))}
          </div>
        )
      })}
    </>
  )
}
