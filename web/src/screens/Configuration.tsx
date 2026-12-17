// Configuration Hub: consolidates Models, Memory, Safety, Credentials,
// Limits & Presets, Plugins, and Raw YAML into one tabbed workspace.
import { Suspense, lazy } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { EmbeddedPageScope, Hint, Loading, Tabs } from '@/components/ui'
import { t } from '@/i18n'
import { CONFIG_TABS, visibleHubTabs, visibleNav } from '@/nav'
import { useSession } from '@/state/session'

const Models = lazy(() => import('@/screens/Models'))
const Memory = lazy(() => import('@/screens/Memory'))
const Safety = lazy(() => import('@/screens/Safety'))
const Credentials = lazy(() => import('@/screens/Credentials'))
const Identity = lazy(() => import('@/screens/Identity'))
const Limits = lazy(() => import('@/screens/Limits'))
const Plugins = lazy(() => import('@/screens/Plugins'))
const Config = lazy(() => import('@/screens/Config'))

export default function Configuration() {
  const { tab = '' } = useParams<{ tab?: string }>()
  const navigate = useNavigate()
  const runtime = useSession((s) => s.runtime)

  const visibleTabs = visibleHubTabs(CONFIG_TABS, runtime)
  if (visibleTabs.length === 0) {
    const fallback = visibleNav(runtime)[0]?.path ?? '/docs'
    return <Navigate to={fallback} replace />
  }

  const active = visibleTabs.find((x) => x.tab === tab)
  if (!active) {
    return <Navigate to={visibleTabs[0].path} replace />
  }

  let pane: React.ReactNode
  switch (active.tab) {
    case 'models':
      pane = <Models />
      break
    case 'memory':
      pane = <Memory />
      break
    case 'safety':
      pane = <Safety />
      break
    case 'credentials':
      pane = <Credentials />
      break
    case 'identity':
      pane = <Identity />
      break
    case 'limits':
      pane = <Limits />
      break
    case 'plugins':
      pane = <Plugins />
      break
    case 'yaml':
      pane = <Config />
      break
    default:
      pane = <Models />
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line px-5 pt-2.5">
        <div className="mb-1.5 flex min-h-[28px] items-center gap-2">
          <h1 className="min-w-0 truncate text-lg font-semibold">{t('nav.configuration')}</h1>
          <Hint text={t('nav.configurationHint')} />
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
          <Suspense fallback={<Loading />}>{pane}</Suspense>
        </EmbeddedPageScope>
      </div>
    </div>
  )
}
