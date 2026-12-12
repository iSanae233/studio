// Access & Tenancy Hub: consolidates Users & Quotas and Tenancy (Groups & Pools)
// into one tabbed workspace.
import { Suspense, lazy } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { EmbeddedPageScope, Hint, Loading, Tabs } from '@/components/ui'
import { t } from '@/i18n'
import { ACCESS_TABS, visibleHubTabs, visibleNav } from '@/nav'
import { useSession } from '@/state/session'

const Users = lazy(() => import('@/screens/Users'))
const Tenancy = lazy(() => import('@/screens/Tenancy'))

export default function Access({ forcedTab }: { forcedTab?: 'users' | 'tenancy' }) {
  const { tab = '' } = useParams<{ tab?: string }>()
  const navigate = useNavigate()
  const runtime = useSession((s) => s.runtime)

  const visibleTabs = visibleHubTabs(ACCESS_TABS, runtime)
  if (visibleTabs.length === 0) {
    const fallback = visibleNav(runtime)[0]?.path ?? '/docs'
    return <Navigate to={fallback} replace />
  }

  const resolvedTab = forcedTab ?? tab
  const active = visibleTabs.find((x) => x.tab === resolvedTab)
  if (!active) {
    return <Navigate to={visibleTabs[0].path} replace />
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line px-5 pt-2.5">
        <div className="mb-1.5 flex min-h-[28px] items-center gap-2">
          <h1 className="min-w-0 truncate text-lg font-semibold">{t('nav.access')}</h1>
          <Hint text={t('nav.accessHint')} />
        </div>
        <Tabs
          value={active.tab}
          onChange={(next) => {
            const target = visibleTabs.find((x) => x.tab === next)
            if (target) navigate(target.path)
          }}
          tabs={visibleTabs.map((x) => ({ id: x.tab, label: t(x.labelKey), icon: x.icon }))}
        />
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <EmbeddedPageScope>
          <Suspense fallback={<Loading />}>{active.tab === 'tenancy' ? <Tenancy /> : <Users />}</Suspense>
        </EmbeddedPageScope>
      </div>
    </div>
  )
}
