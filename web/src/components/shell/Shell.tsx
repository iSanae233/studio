// The shell: a command bar (where am I, jump anywhere, which runtime), a
// compact rail, and a status bar with the runtime's identity. In the desktop
// app on Windows and Linux the command bar is also the window's title bar.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpCircle, BookOpen, Check, ChevronDown, ExternalLink, Keyboard, Lock, LogOut, Moon, PanelLeft, Plus, RotateCw, Search, ShieldAlert, Settings, Sun, X } from 'lucide-react'
import { Dot, IconButton, Kbd, Logo, StatusChip, cx } from '@/components/ui'
import { MOD, SECTIONS, digitShortcut, hubTabForPath, navForPath, sectionKey, visibleNav } from '@/nav'
import { useAppearance, useResolvedMode } from '@/state/appearance'
import { useConnections } from '@/state/connections'
import { useSession } from '@/state/session'
import { confirmDiscardIfDirty, useUI } from '@/state/ui'
import { useUpdater } from '@/state/updater'
import { humanDuration, shortID } from '@/lib/format'
import { t } from '@/i18n'
import { WindowControls, useWindowDrag } from './WindowControls'
import { useDesktopShell, useDesktopVersion, useFramelessWindow } from '@/lib/desktop'
import { cloudLogout } from '@/lib/cloudBridge'

const APP_VERSION = '0.1.0'

interface Crumb {
  label: string
  to?: string
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v)
  } catch {
    return v
  }
}

// Where am I: the screen, and the item open in it. The rail already says
// which section a screen is in, so the crumb does not repeat it.
function useBreadcrumb(): Crumb[] {
  const { pathname } = useLocation()
  const it = navForPath(pathname)
  if (!it) return [{ label: 'Studio' }]
  const label = t(it.labelKey)
  if (pathname === '/new-agent') return [{ label, to: it.path }, { label: t('shell.newAgent') }]
  if (pathname.startsWith('/agents/')) {
    const name = pathname.slice('/agents/'.length).replace(/^\//, '')
    return name ? [{ label, to: it.path }, { label: safeDecode(name) }] : [{ label }]
  }
  const tab = hubTabForPath(pathname)
  if (tab) {
    const rest = pathname.slice(tab.path.length).replace(/^\//, '')
    const crumbs: Crumb[] = [
      { label, to: it.path },
      { label: t(tab.labelKey), to: rest ? tab.path : undefined },
    ]
    if (rest) crumbs.push({ label: safeDecode(rest) })
    return crumbs
  }
  const rest = pathname.slice(it.path.length).replace(/^\//, '')
  if (!rest || it.id === 'docs') return [{ label }]
  return [{ label, to: it.path }, { label: safeDecode(rest) }]
}

function ConnectionMenu() {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const desktop = useDesktopShell()
  const profiles = useConnections((s) => s.profiles)
  const active = useConnections((s) => s.active)
  const online = useSession((s) => s.online)
  const client = useSession((s) => s.client)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const update = () => {
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const width = Math.min(320, window.innerWidth - 16)
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
      const top = Math.round(rect.bottom + 6)
      const maxHeight = Math.max(160, Math.floor(window.innerHeight - top - 8))
      setPos({ top, left, width, maxHeight })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!ref.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const switchTo = async (name: string) => {
    setOpen(false)
    if (name === active) return
    if (!(await confirmDiscardIfDirty())) return
    useConnections.getState().select(name)
    useSession.getState().disconnect()
    // A profile with a token reconnects at once; without one the welcome
    // screen opens prefilled with its address.
    await useSession.getState().restore()
  }

  const item = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-base hover:bg-hover'
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={client?.displayURL}
        className="flex h-[1.875rem] max-w-56 items-center gap-2 rounded-ctl px-2.5 hover:bg-hover"
      >
        <Dot tone={online ? 'success' : 'danger'} pulse={!online} />
        <span className="min-w-0 flex-1 truncate text-left text-sm text-muted">
          {online
            ? active || client?.workspace || client?.displayURL || t('shell.notConnected')
            : t('shell.offlineName', { name: active || client?.workspace || client?.displayURL || t('shell.notConnected') })}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-faint" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            className="z-[60] animate-pop-in overflow-y-auto rounded-card border border-line bg-float p-1 shadow-float"
          >
            <div className="px-2 pb-1 pt-1.5 text-xs font-medium text-faint">{t('shell.connections')}</div>
            {profiles.length === 0 && <div className="px-2 py-1.5 text-xs text-muted">{t('shell.noConnections')}</div>}
            {profiles.map((p) => (
              <button key={p.name} type="button" role="menuitem" className={item} onClick={() => switchTo(p.name)}>
                <Dot tone={p.name === active ? 'success' : 'neutral'} />
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate', p.name === active && 'font-semibold')}>{p.name}</span>
                  <span className="block truncate font-mono text-xs text-muted">
                    {p.viaProxy ? t('shell.urlViaProxy', { url: p.url }) : p.url}
                  </span>
                </span>
                {p.name === active && <Check className="size-3.5 text-success" />}
              </button>
            ))}
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false)
                void confirmDiscardIfDirty().then((ok) => {
                  if (!ok) return
                  // Keep the saved profiles; only the active mirror is cleared so
                  // the welcome screen starts blank.
                  useConnections.getState().clearActive()
                  useSession.getState().disconnect()
                })
              }}
            >
              <Plus className="size-4 shrink-0 text-muted" /> <span className="min-w-0 truncate">{t('shell.useAnotherConnection')}</span>
            </button>
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); navigate('/settings') }}>
              <Settings className="size-4 shrink-0 text-muted" /> <span className="min-w-0 truncate">{t(desktop ? 'workspace.connections' : 'shell.connectionSettings')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false)
                void confirmDiscardIfDirty().then((ok) => {
                  if (ok) useSession.getState().lock()
                })
              }}
            >
              <Lock className="size-4 shrink-0 text-muted" /> <span className="min-w-0 truncate">{t(client?.workspace ? 'workspace.leave' : 'shell.lockForgetToken')}</span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}

function TopBar({ toggleMobile }: { toggleMobile: () => void }) {
  const crumb = useBreadcrumb()
  const navigate = useNavigate()
  const mode = useResolvedMode()
  const toggleTheme = useAppearance((s) => s.toggle)
  const toggleRail = useUI((s) => s.toggleRail)
  const setPalette = useUI((s) => s.setPalette)
  const setShortcuts = useUI((s) => s.setShortcuts)
  const embedded = useUI((s) => s.embedded)
  const cloudSession = useUI((s) => s.cloudSession)
  const cloudManaged = embedded || Boolean(cloudSession)
  const desktop = useDesktopShell()
  const updateStatus = useUpdater((s) => s.status)
  const dismissedVersion = useUpdater((s) => s.dismissedVersion)
  // In the desktop app on Windows and Linux this bar is also the window's title bar.
  const frameless = useFramelessWindow()
  const drag = useWindowDrag()
  return (
    <header className="shrink-0 border-b border-line bg-float" {...drag}>
      <div className={cx('flex h-11 min-w-0 items-center gap-2 pl-2.5', frameless ? 'pr-0' : 'pr-3')}>
        <button
          type="button"
          onClick={() => window.matchMedia('(min-width: 48rem)').matches ? toggleRail() : toggleMobile()}
          title={t('shell.toggleRail')}
          aria-label={t('shell.toggleRail')}
          className="group relative flex size-[1.875rem] shrink-0 items-center justify-center rounded-ctl hover:bg-hover"
        >
          <Logo size={22} className="hidden transition-opacity group-hover:opacity-0 md:block" />
          <PanelLeft className="absolute size-4 text-muted transition-opacity group-hover:opacity-100 md:opacity-0" />
        </button>
        <nav aria-label={t('shell.location')} className="flex min-w-0 items-center gap-1.5 text-base">
          {crumb.map((part, i) => {
            const last = i === crumb.length - 1
            return (
              <span key={i} className="flex min-w-0 items-center gap-1.5">
                {i > 0 && <span className="text-faint">/</span>}
                {part.to && !last ? (
                  <Link to={part.to} className="truncate text-muted transition-colors hover:text-text">
                    {part.label}
                  </Link>
                ) : (
                  <span className={cx('truncate', last ? 'font-medium text-text' : 'text-muted')}>{part.label}</span>
                )}
              </span>
            )
          })}
        </nav>
        <div className="flex-1" />
        <IconButton icon={Search} label={t('shell.withShortcut', { label: t('shell.goToHint'), key: `${MOD}+K` })} onClick={() => setPalette(true)} className="md:hidden" />
        <button
          type="button"
          onClick={() => setPalette(true)}
          className="hidden h-[1.875rem] w-44 min-w-0 shrink items-center gap-2 rounded-ctl border border-line bg-bg px-2.5 text-left transition-colors duration-100 hover:border-faint md:flex lg:w-64"
        >
          <Search className="size-3.5 shrink-0 text-faint" />
          <span className="min-w-0 flex-1 truncate text-base text-faint">{t('shell.goToHint')}</span>
          <Kbd>{MOD}+K</Kbd>
        </button>
        {desktop && updateStatus?.update_available && updateStatus.latest_version && updateStatus.latest_version !== dismissedVersion && (
          <div className="hidden h-[1.875rem] min-w-0 max-w-44 items-center overflow-hidden rounded-ctl border border-accent/40 bg-tone-accent text-xs font-medium text-accent transition hover:border-accent sm:inline-flex">
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="inline-flex h-full min-w-0 items-center gap-1.5 pl-2.5 pr-1.5 hover:bg-hover/40"
              title={t('shell.updateAvailable', { version: updateStatus.latest_version })}
            >
              <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{t('shell.updateAvailable', { version: updateStatus.latest_version })}</span>
            </button>
            <button
              type="button"
              onClick={() => useUpdater.getState().dismiss(updateStatus.latest_version!)}
              aria-label={t('common.dismiss')}
              title={t('common.dismiss')}
              className="inline-flex h-full items-center px-1.5 hover:bg-hover/60"
            >
              <X className="size-3" />
            </button>
          </div>
        )}
        {!cloudManaged && <ConnectionMenu />}
        {cloudSession && !embedded && (
          <div className="hidden items-center gap-1 rounded-ctl border border-line bg-bg px-1 py-0.5 text-xs sm:inline-flex">
            <a
              href={cloudSession.returnTo}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-text hover:bg-hover"
            >
              <span>
                {cloudSession.scope === 'host_admin'
                  ? t('shell.adminPanel')
                  : cloudSession.scope === 'cell_inspect'
                    ? t('shell.virtualCells')
                    : t('shell.cloudConsole')}
              </span>
              <ExternalLink className="size-3 text-muted" />
            </a>
            {cloudSession.scope === 'studio' && (
              <a href="/app/billing" className="rounded px-2 py-1 text-muted hover:bg-hover hover:text-text">
                {t('shell.billing')}
              </a>
            )}
            {cloudSession.scope === 'host_admin' && (
              <a href="/admin/cells" className="rounded px-2 py-1 text-muted hover:bg-hover hover:text-text">
                {t('shell.cells')}
              </a>
            )}
          </div>
        )}
        <div className="flex shrink-0 items-center">
          <IconButton icon={BookOpen} label={t('shell.withShortcut', { label: t('nav.docs'), key: 'F1' })} onClick={() => navigate('/docs')} />
          <IconButton icon={Keyboard} label={t('shell.withShortcut', { label: t('shell.shortcuts'), key: '?' })} onClick={() => setShortcuts(true)} />
          <IconButton icon={mode === 'light' ? Moon : Sun} label={t('shell.toggleTheme')} onClick={toggleTheme} />
          <IconButton icon={Settings} label={t('nav.settings')} onClick={() => navigate('/settings')} />
          {cloudSession && !embedded && (
            <IconButton
              icon={LogOut}
              label={t('shell.signOut')}
              onClick={() => {
                useUI.getState().setCloudSession(null)
                useSession.getState().lock()
                void cloudLogout().then(() => {
                  window.location.assign('/')
                })
              }}
            />
          )}
        </div>
        {!cloudManaged && <WindowControls />}
      </div>
    </header>
  )
}

// The rail lists screens and nothing else: creating an agent lives on the
// Projects screen, in the command palette and on Alt+N, and each screen's
// shortcut is in its tooltip rather than on every row.
function Rail({ mobileClose }: { mobileClose?: () => void }) {
  const collapsed = useUI((s) => s.railCollapsed)
  const runtime = useSession((s) => s.runtime)
  const activeID = navForPath(useLocation().pathname)?.id
  if (collapsed && !mobileClose) return null
  const visible = visibleNav(runtime)
  return (
    <nav className="flex w-[12.5rem] shrink-0 flex-col border-r border-line bg-float px-2 pb-2 pt-1" aria-label={t('shell.screens')}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {SECTIONS.map((section) => {
          const items = visible.filter((it) => it.section === section)
          if (items.length === 0) return null
          return (
            <div key={section}>
              {section !== 'Home' && (
                <div className="px-2.5 pb-1 pt-4 text-xs font-medium text-faint">{t(sectionKey(section))}</div>
              )}
              {items.map((it) => {
                const active = it.id === activeID
                return (
                  <Link
                    key={it.id}
                    to={it.path} onClick={mobileClose}
                    aria-current={active ? 'page' : undefined}
                    title={
                      it.digit
                        ? t('shell.withShortcut', { label: t(it.labelKey), key: digitShortcut(it.digit) })
                        : it.id === 'docs'
                          ? t('shell.withShortcut', { label: t(it.labelKey), key: 'F1' })
                          : t(it.labelKey)
                    }
                    className={cx(
                      'relative flex h-7 items-center gap-2 rounded-ctl px-2.5 text-base transition-colors duration-100',
                      active ? 'bg-hover font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
                    )}
                  >
                    {active && <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
                    <it.icon className={cx('size-4 shrink-0', active ? 'text-text' : 'text-faint')} strokeWidth={1.75} />
                    <span className="min-w-0 flex-1 truncate">{t(it.labelKey)}</span>
                  </Link>
                )
              })}
            </div>
          )
        })}
      </div>
    </nav>
  )
}

function StatusBar() {
  const online = useSession((s) => s.online)
  const client = useSession((s) => s.client)
  const st = useSession((s) => s.runtime)
  const prelude = useSession((s) => s.catalog.prelude_version)
  const desktop = useDesktopShell()
  const desktopVersion = useDesktopVersion()
  const appVersion = desktop && desktopVersion ? desktopVersion : APP_VERSION
  const [retrying, setRetrying] = useState(false)
  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    try {
      await useSession.getState().ping()
    } finally {
      setRetrying(false)
    }
  }
  const facts: string[] = []
  if (client) facts.push(client.viaProxy && !client.local ? t('shell.urlProxy', { url: client.displayURL }) : client.displayURL)
  if (st) {
    if (st.cell?.mode === 'virtual') {
      facts.push(t('shell.cell', { id: st.cell.id }))
    } else if (st.instance) {
      facts.push(t('shell.instance', { id: shortID(st.instance) }))
    }
    if (st.region) facts.push(st.region)
    if (st.topology && st.cell?.mode !== 'virtual') facts.push(st.topology)
    if (st.version) facts.push(st.version)
    facts.push(t('shell.uptime', { duration: humanDuration(st.uptime_s) }), t('shell.sessions', { busy: st.sessions_active, idle: st.sessions_idle }))
  }
  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t border-line bg-float px-3 text-xs text-faint">
      <span className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap', online ? 'text-success' : 'text-danger')}>
        <Dot tone={online ? 'success' : 'danger'} className="!size-1.5" />
        {online ? t('common.connected') : t('common.offline')}
      </span>
      {!online && (
        <button
          type="button"
          onClick={() => void retry()}
          disabled={retrying}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-hover disabled:opacity-50"
        >
          <RotateCw className={cx('size-3', retrying && 'animate-spin')} />
          {t('shell.retryConnection')}
        </button>
      )}
      <span className="min-w-0 flex-1 truncate">{facts.join('  ·  ')}</span>
      <span className="shrink-0">
        {t('shell.versions', { prelude, version: appVersion })}
      </span>
    </footer>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const cloudSession = useUI((s) => s.cloudSession)
  const embedded = useUI((s) => s.embedded)
  const [open, setOpen] = useState(false)
  const location = useLocation()
  useEffect(() => setOpen(false), [location])
  useEffect(() => {
    if (!open) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  return (
    <div className="flex h-full flex-col bg-bg">
      <TopBar toggleMobile={() => setOpen(v => !v)} />
      {cloudSession && !embedded && cloudSession.scope === 'cell_inspect' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-tone-warning px-3 py-1.5 text-xs text-warning">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShieldAlert className="size-3.5 shrink-0" />
            <span className="font-medium">{t('shell.adminInspection')}</span>
            <span className="min-w-0 break-all font-mono">{t('shell.cell', { id: cloudSession.cellId })}</span>
          </div>
          <a href="/admin/cells" className="font-medium underline hover:opacity-80">
            {t('shell.backToVirtualCells')}
          </a>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className="hidden md:flex"><Rail /></div>
        {open && <div className="absolute inset-0 z-50 flex md:hidden">
          <Rail mobileClose={() => setOpen(false)} />
          <button className="flex-1 bg-black/30" aria-label={t('shell.toggleRail')} onClick={() => setOpen(false)} />
        </div>}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
      </div>
      <StatusBar />
    </div>
  )
}

export { APP_VERSION, StatusChip }
