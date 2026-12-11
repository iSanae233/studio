import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Moon, Sun } from 'lucide-react'
import { ApiError, errorMessage } from '@/api/client'
import { Button, IconButton, Loading, Logo, cx } from '@/components/ui'
import { isPathVisible, visibleNav } from '@/nav'
import { parseConnectHash } from '@/lib/handoff'
import { mintCloudTicket, readStoredCloudSession } from '@/lib/cloudBridge'
import { useUI } from '@/state/ui'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { Overlays } from '@/components/ui/Overlays'
import { Shell } from '@/components/shell/Shell'
import { CommandPalette } from '@/components/shell/CommandPalette'
import { Shortcuts } from '@/components/shell/Shortcuts'
import { ShortcutsModal } from '@/components/shell/ShortcutsModal'
import { useSession } from '@/state/session'
import { useAppearance, useResolvedMode } from '@/state/appearance'
import { t, useLang } from '@/i18n'
import { LanguageToggle } from '@/components/shell/LanguageToggle'
import { LoginTitleBar, WindowControls, useWindowDrag } from '@/components/shell/WindowControls'
import { useFramelessWindow } from '@/lib/desktop'
import Login from '@/screens/Login'
import Overview from '@/screens/Overview'
import Agents from '@/screens/Agents'
import { NewAgentDialog } from '@/screens/NewAgentDialog'

// The heavier screens load on first visit; the editors alone are most of the
// bundle.
const Builder = lazy(() => import('@/screens/Builder'))
const Projects = lazy(() => import('@/screens/Projects'))
const Playground = lazy(() => import('@/screens/Playground'))
const Channels = lazy(() => import('@/screens/Channels'))
const Configuration = lazy(() => import('@/screens/Configuration'))
const Access = lazy(() => import('@/screens/Access'))
const Events = lazy(() => import('@/screens/Events'))
const Workers = lazy(() => import('@/screens/Workers'))
const Usage = lazy(() => import('@/screens/Usage'))
const Logs = lazy(() => import('@/screens/Logs'))
const Docs = lazy(() => import('@/screens/Docs'))
const Settings = lazy(() => import('@/screens/Settings'))

function Restoring() {
  const step = useSession((s) => s.restoreStep)
  const active = useSession((s) => s.restoring)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4">
      <Logo size={56} />
      <Loading text={step || t('shell.reconnecting')} className="py-0" />
      {/* Cancel opens the welcome screen, prefilled with this connection. */}
      {active && <Button onClick={() => useSession.getState().cancelRestore()}>{t('common.cancel')}</Button>}
    </div>
  )
}

function OfflineDocsShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const mode = useResolvedMode()
  const toggleTheme = useAppearance((s) => s.toggle)
  const frameless = useFramelessWindow()
  const drag = useWindowDrag()
  return (
    <div className="flex h-full flex-col bg-bg">
      <header className="shrink-0 border-b border-line bg-float" {...drag}>
        <div className={cx('flex h-11 items-center gap-2 pl-3', frameless ? 'pr-0' : 'pr-3')}>
          <Logo size={22} />
          <span className="text-base font-semibold text-text">Studio</span>
          <span className="text-faint">/</span>
          <span className="min-w-0 flex-1 truncate text-base text-muted">{t('docs.title')}</span>
          <Button size="sm" variant="primary" icon={ArrowLeft} onClick={() => navigate('/')}>
            {t('login.backToConnect')}
          </Button>
          <LanguageToggle />
          <IconButton icon={mode === 'light' ? Moon : Sun} label={t('shell.toggleTheme')} onClick={toggleTheme} />
          <WindowControls />
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
    </div>
  )
}

function firstVisiblePath(): string {
  const visible = visibleNav(useSession.getState().runtime)
  return visible[0]?.path ?? '/docs'
}

function isRouteVisible(path: string): boolean {
  return isPathVisible(path, useSession.getState().runtime)
}

function RedirectWithSearch({ to }: { to: string }) {
  const location = useLocation()
  return <Navigate to={to + location.search} replace />
}

function RedirectUserDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const location = useLocation()
  return <Navigate to={`/access/users/${encodeURIComponent(id)}${location.search}`} replace />
}

function VisibleRoute({ id, children }: { id: string; children: ReactNode }) {
  const runtime = useSession((s) => s.runtime)
  const visible = visibleNav(runtime)
  if (visible.some((it) => it.id === id)) return <>{children}</>
  return <Navigate to={visible[0]?.path ?? '/docs'} replace />
}

export default function App() {
  const client = useSession((s) => s.client)
  const restoring = useSession((s) => s.restoring)
  const location = useLocation()
  const navigate = useNavigate()
  const [booted, setBooted] = useState(false)
  const embedded = useUI((s) => s.embedded)
  const cloudSession = useUI((s) => s.cloudSession)
  const bootTaskRef = useRef<{ promise: Promise<void> } | null>(null)
  // Subscribing keeps the document's theme attributes in step with the store.
  useAppearance((s) => s.mode)
  // Subscribing re-renders the whole tree when the language changes; t() reads
  // the store directly, so no screen has to subscribe on its own.
  useLang()
  // The desktop window without a native title bar (Windows): see LoginTitleBar.
  const frameless = useFramelessWindow()

  // Connect via control-plane hash handoff (#connect=...&token=...&tour=1),
  // or reconnect automatically when a URL and token were remembered.
  // Cached in bootTaskRef so React.StrictMode double-invocation attaches to the same task.
  useEffect(() => {
    let live = true
    if (!bootTaskRef.current) {
      const handoff = parseConnectHash(window.location.hash, window.location.origin)
      if (handoff) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
        useUI.getState().setGuidedTour(handoff.tour)
        useUI.getState().setEmbedded(handoff.embed)
        if (handoff.theme) {
          useAppearance.getState().setMode(handoff.theme)
        }
        if (handoff.cloud) {
          useUI.getState().setCloudSession({
            scope: handoff.scope,
            cellId: handoff.cellId,
            returnTo: handoff.returnTo,
            origin: handoff.url,
          })
        } else {
          useUI.getState().setCloudSession(null)
        }
        const promise = useSession
          .getState()
          .connect(handoff.url, handoff.token, { remember: !(handoff.embed || handoff.cloud), viaProxy: handoff.viaProxy })
          .then(() => {
            if (handoff.route && isRouteVisible(handoff.route)) {
              navigate(handoff.route, { replace: true })
            }
            if (handoff.embed && window.parent !== window) {
              window.parent.postMessage({ type: 'sandclave:ready' }, window.location.origin)
            }
          })
          .catch((err: unknown) => {
            useSession.setState({ restoreError: errorMessage(err), restoreCause: err })
          })
        bootTaskRef.current = { promise }
      } else {
        const storedCloud = readStoredCloudSession()
        if (storedCloud) {
          useUI.getState().setCloudSession(storedCloud)
          const routeHint = window.location.pathname.replace(/^\/studio/, '') || '/overview'
          const promise = mintCloudTicket(storedCloud, routeHint + window.location.search)
            .then((minted) =>
              useSession.getState().connect(storedCloud.origin || window.location.origin, minted.ticket, {
                remember: false,
                viaProxy: true,
              }),
            )
            .then(() => undefined)
            .catch(() => {
              useUI.getState().setCloudSession(null)
              return useSession.getState().restore().then(() => undefined)
            })
          bootTaskRef.current = { promise }
        } else {
          const promise = useSession.getState().restore().then(() => undefined)
          bootTaskRef.current = { promise }
        }
      }
    }
    void bootTaskRef.current.promise.finally(() => {
      if (live) setBooted(true)
    })
    return () => {
      live = false
    }
  }, [navigate])

  useEffect(() => {
    if (!embedded) return
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'sandclave:refresh-token' && typeof msg.token === 'string' && msg.token.trim()) {
        const sess = useSession.getState()
        sess.client?.setToken(msg.token)
        void sess.ping()
      } else if (msg.type === 'sandclave:navigate' && typeof msg.path === 'string' && msg.path.startsWith('/') && !msg.path.startsWith('//')) {
        if (isRouteVisible(msg.path)) navigate(msg.path)
      } else if (msg.type === 'sandclave:theme' && (msg.mode === 'dark' || msg.mode === 'light' || msg.mode === 'system')) {
        useAppearance.getState().setMode(msg.mode)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [embedded, navigate])

  // In standalone Cloud tab mode, silently renew the short-lived Studio ticket every 10 minutes.
  useEffect(() => {
    if (!cloudSession || embedded) return
    const timer = setInterval(() => {
      void mintCloudTicket(cloudSession, location.pathname + location.search)
        .then((minted) => {
          const sess = useSession.getState()
          sess.client?.setToken(minted.ticket)
          void sess.ping()
        })
        .catch(() => {})
    }, 10 * 60 * 1000)
    return () => clearInterval(timer)
  }, [cloudSession, embedded, location.pathname, location.search])

  // Also while switching to another saved connection: the welcome screen
  // mounts once the attempt is over, so it can say why one failed.
  if (!booted || (restoring && !client)) {
    return (
      <>
        <Restoring />
        {/* A reconnect can take a while: the window can still be moved and closed. */}
        <LoginTitleBar>{null}</LoginTitleBar>
      </>
    )
  }
  if (!client) {
    return (
      <>
        <ErrorBoundary resetKey={location.pathname} onHome={() => navigate('/')}>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/docs" element={<OfflineDocsShell><Docs /></OfflineDocsShell>} />
              <Route path="/docs/:slug" element={<OfflineDocsShell><Docs /></OfflineDocsShell>} />
              <Route
                path="*"
                element={
                  <>
                    <Login />
                    {/* Before a connection there is no command bar to hold the switch.
                        In the frameless desktop window it sits in the title strip. */}
                    <LoginTitleBar>
                      <LanguageToggle className={frameless ? undefined : 'fixed right-4 top-4 z-30'} />
                    </LoginTitleBar>
                  </>
                }
              />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        <Overlays />
      </>
    )
  }
  return (
    <>
      <Shell>
        <ErrorBoundary resetKey={location.pathname} onHome={() => navigate('/overview')}>
          <Suspense fallback={<Loading />}>
            {/* Keyed by connection: switching runtimes remounts every screen. */}
            <Routes key={client.displayURL}>
              <Route path="/" element={<Navigate to={firstVisiblePath()} replace />} />
              <Route path="/overview" element={<VisibleRoute id="overview"><Overview /></VisibleRoute>} />
              <Route path="/agents" element={<VisibleRoute id="agents"><Agents /></VisibleRoute>} />
              {/* Creating has its own path so an agent may be called anything, "new" included. */}
              <Route path="/new-agent" element={<VisibleRoute id="agents"><Builder /></VisibleRoute>} />
              <Route path="/agents/:name" element={<VisibleRoute id="agents"><Builder /></VisibleRoute>} />
              <Route path="/projects" element={<VisibleRoute id="projects"><Projects /></VisibleRoute>} />
              <Route path="/projects/:project" element={<VisibleRoute id="projects"><Projects /></VisibleRoute>} />
              <Route path="/playground" element={<VisibleRoute id="playground"><Playground /></VisibleRoute>} />
              <Route path="/channels" element={<VisibleRoute id="channels"><Channels /></VisibleRoute>} />
              <Route path="/configuration" element={<VisibleRoute id="configuration"><Configuration /></VisibleRoute>} />
              <Route path="/configuration/:tab" element={<VisibleRoute id="configuration"><Configuration /></VisibleRoute>} />
              <Route path="/access" element={<VisibleRoute id="access"><Access /></VisibleRoute>} />
              <Route path="/access/users/:id" element={<VisibleRoute id="access"><Access forcedTab="users" /></VisibleRoute>} />
              <Route path="/access/:tab" element={<VisibleRoute id="access"><Access /></VisibleRoute>} />
              {/* Legacy routes preserved as query-preserving redirects into the consolidated hubs. */}
              <Route path="/models" element={<RedirectWithSearch to="/configuration/models" />} />
              <Route path="/memory" element={<RedirectWithSearch to="/configuration/memory" />} />
              <Route path="/safety" element={<RedirectWithSearch to="/configuration/safety" />} />
              <Route path="/credentials" element={<RedirectWithSearch to="/configuration/credentials" />} />
              <Route path="/plugins" element={<RedirectWithSearch to="/configuration/plugins" />} />
              <Route path="/config" element={<RedirectWithSearch to="/configuration/yaml" />} />
              <Route path="/users" element={<RedirectWithSearch to="/access/users" />} />
              <Route path="/users/:id" element={<RedirectUserDetail />} />
              <Route path="/tenancy" element={<RedirectWithSearch to="/access/tenancy" />} />
              <Route path="/events" element={<VisibleRoute id="events"><Events /></VisibleRoute>} />
              <Route path="/workers" element={<VisibleRoute id="workers"><Workers /></VisibleRoute>} />
              <Route path="/usage" element={<VisibleRoute id="usage"><Usage /></VisibleRoute>} />
              <Route path="/logs" element={<VisibleRoute id="logs"><Logs /></VisibleRoute>} />
              <Route path="/docs" element={<VisibleRoute id="docs"><Docs /></VisibleRoute>} />
              <Route path="/docs/:slug" element={<VisibleRoute id="docs"><Docs /></VisibleRoute>} />
              <Route path="/settings" element={<VisibleRoute id="settings"><Settings /></VisibleRoute>} />
              <Route path="*" element={<Navigate to={firstVisiblePath()} replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </Shell>
      <NewAgentDialog />
      <CommandPalette />
      <Shortcuts />
      <ShortcutsModal />
      <Overlays />
    </>
  )
}
