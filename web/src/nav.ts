// The shell's destination list. The rail, the breadcrumb, the keyboard
// shortcuts and the command palette are all generated from it, so adding a
// screen is one entry here plus its route in App.tsx.
import {
  Activity,
  BookOpen,
  Boxes,
  Building2,
  Database,
  FileCog,
  FlaskConical,
  FolderKanban,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Network,
  Puzzle,
  Radio,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  type LucideIcon,
} from 'lucide-react'
import type { State } from '@/api/types'

export type Section = 'Home' | 'Build' | 'Configure' | 'Operate' | 'Administration' | 'Studio'

export const SECTIONS: Section[] = ['Home', 'Build', 'Configure', 'Operate', 'Administration', 'Studio']

/** The catalogue key of a section's heading ("nav.section.build"). */
export function sectionKey(section: Section): string {
  return 'nav.section.' + section.toLowerCase()
}

export interface NavItem {
  id: string
  /** Catalogue key of the screen's name. */
  labelKey: string
  section: Section
  icon: LucideIcon
  path: string
  /** Alt+<digit> jumps here; browsers keep Ctrl+<digit> for their own tabs. */
  digit?: number
  /** Catalogue key of the command palette's one-line description. */
  hintKey: string
}

export interface HubTabItem {
  tab: string
  /** Screen ID checked against cell.hidden_screens. */
  screenId: string
  parentId: 'configuration'
  labelKey: string
  hintKey: string
  icon: LucideIcon
  path: string
}

export const CONFIG_TABS: HubTabItem[] = [
  { tab: 'models', screenId: 'models', parentId: 'configuration', labelKey: 'nav.models', hintKey: 'nav.modelsHint', icon: Boxes, path: '/configuration/models' },
  { tab: 'memory', screenId: 'memory', parentId: 'configuration', labelKey: 'nav.memory', hintKey: 'nav.memoryHint', icon: Database, path: '/configuration/memory' },
  { tab: 'safety', screenId: 'safety', parentId: 'configuration', labelKey: 'nav.safety', hintKey: 'nav.safetyHint', icon: ShieldCheck, path: '/configuration/safety' },
  { tab: 'credentials', screenId: 'credentials', parentId: 'configuration', labelKey: 'nav.credentials', hintKey: 'nav.credentialsHint', icon: KeyRound, path: '/configuration/credentials' },
  { tab: 'identity', screenId: 'identity', parentId: 'configuration', labelKey: 'nav.identity', hintKey: 'nav.identityHint', icon: Users, path: '/configuration/identity' },
  { tab: 'limits', screenId: 'limits', parentId: 'configuration', labelKey: 'nav.limits', hintKey: 'nav.limitsHint', icon: Gauge, path: '/configuration/limits' },
  { tab: 'plugins', screenId: 'plugins', parentId: 'configuration', labelKey: 'nav.plugins', hintKey: 'nav.pluginsHint', icon: Puzzle, path: '/configuration/plugins' },
  { tab: 'yaml', screenId: 'config', parentId: 'configuration', labelKey: 'nav.configYaml', hintKey: 'nav.configHint', icon: FileCog, path: '/configuration/yaml' },
]

export const NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', section: 'Home', icon: LayoutDashboard, path: '/overview', digit: 1, hintKey: 'nav.overviewHint' },
  { id: 'projects', labelKey: 'nav.projects', section: 'Build', icon: FolderKanban, path: '/projects', digit: 2, hintKey: 'nav.projectsHint' },
  { id: 'playground', labelKey: 'nav.playground', section: 'Build', icon: FlaskConical, path: '/playground', digit: 3, hintKey: 'nav.playgroundHint' },
  { id: 'channels', labelKey: 'nav.channels', section: 'Configure', icon: Network, path: '/channels', digit: 4, hintKey: 'nav.channelsHint' },
  { id: 'configuration', labelKey: 'nav.configuration', section: 'Configure', icon: SlidersHorizontal, path: '/configuration', digit: 5, hintKey: 'nav.configurationHint' },
  { id: 'events', labelKey: 'nav.events', section: 'Operate', icon: Radio, path: '/events', digit: 7, hintKey: 'nav.eventsHint' },
  { id: 'usage', labelKey: 'nav.usage', section: 'Operate', icon: Activity, path: '/usage', digit: 8, hintKey: 'nav.usageHint' },
  { id: 'workers', labelKey: 'nav.workers', section: 'Operate', icon: Server, path: '/workers', hintKey: 'nav.workersHint' },
  { id: 'logs', labelKey: 'nav.logs', section: 'Operate', icon: ScrollText, path: '/logs', digit: 9, hintKey: 'nav.logsHint' },
  { id: 'users', labelKey: 'nav.users', section: 'Administration', icon: Users, path: '/users', digit: 6, hintKey: 'nav.usersHint' },
  { id: 'groups', labelKey: 'nav.groups', section: 'Administration', icon: Building2, path: '/groups', hintKey: 'nav.groupsHint' },
  { id: 'shared-memory', labelKey: 'nav.sharedMemory', section: 'Administration', icon: Database, path: '/shared-memory', hintKey: 'nav.sharedMemoryHint' },
  { id: 'docs', labelKey: 'nav.docs', section: 'Studio', icon: BookOpen, path: '/docs', hintKey: 'nav.docsHint' },
  { id: 'settings', labelKey: 'nav.settings', section: 'Studio', icon: Settings, path: '/settings', hintKey: 'nav.settingsHint' },
]

const LEGACY_MAP: Record<string, string> = {
  '/models': '/configuration/models',
  '/memory': '/configuration/memory',
  '/safety': '/configuration/safety',
  '/credentials': '/configuration/credentials',
  '/plugins': '/configuration/plugins',
  '/config': '/configuration/yaml',
  '/access/users': '/users',
  '/access/tenancy': '/groups',
  '/tenancy': '/groups',
  '/access': '/users',
}

/** Normalizes legacy screen paths into the consolidated hub routes. */
export function canonicalPath(rawPath: string): string {
  const clean = rawPath.split(/[?#]/, 1)[0] || '/'
  if (clean === '/agents') return '/projects'
  for (const [oldPrefix, nextPrefix] of Object.entries(LEGACY_MAP)) {
    if (clean === oldPrefix || clean.startsWith(oldPrefix + '/')) {
      return nextPrefix + clean.slice(oldPrefix.length)
    }
  }
  return clean
}

/** Filters hub tabs according to hidden_screens when running inside a virtual cell. */
export function visibleHubTabs(tabs: readonly HubTabItem[], state: State | null | undefined): HubTabItem[] {
  const hidden = state?.cell?.hidden_screens
  const hide = new Set(hidden)
  if (hide.has('configuration')) return []
  return tabs.filter(it => !hide.has(it.screenId) && (it.tab !== 'identity' ||
    (!state?.cell && !hide.has('config') && !hide.has('users') && !hide.has('access'))))
}

/** Resolves the active hub tab for a pathname (including legacy paths). */
export function hubTabForPath(pathname: string): HubTabItem | undefined {
  const canon = canonicalPath(pathname)
  for (const tab of CONFIG_TABS) {
    if (canon === tab.path || canon.startsWith(tab.path + '/')) return tab
  }
  return undefined
}

/** The destination a path belongs to (the builder highlights Projects). */
export function navForPath(pathname: string): NavItem | undefined {
  const canon = canonicalPath(pathname)
  if (canon === '/new-agent' || canon.startsWith('/agents/')) return NAV.find((it) => it.id === 'projects')
  return NAV.find((it) => canon === it.path || canon.startsWith(it.path + '/'))
}

/** Filters NAV entries according to hidden_screens when running inside a virtual cell. */
export function visibleNav(state: State | null | undefined): NavItem[] {
  const hidden = state?.cell?.hidden_screens
  const hide = new Set(hidden)
  const hasConfigTabs = visibleHubTabs(CONFIG_TABS, state).length > 0
  return NAV.filter((it) => {
    if (hide.has(it.id)) return false
    if (it.id === 'configuration' && !hasConfigTabs) return false
    if (it.section === 'Administration') {
      // These APIs are host-only. Preserve the legacy access and tenancy restrictions.
      if (state?.cell || hide.has('access')) return false
      if (it.id === 'users') return state?.administration?.identity !== false
      return !hide.has('tenancy') && state?.administration?.tenancy !== false
    }
    return true
  })
}

/** Checks whether a path (including legacy paths and hub tabs) is accessible in the current runtime. */
export function isPathVisible(rawPath: string, state: State | null | undefined): boolean {
  const canon = canonicalPath(rawPath)
  const nav = navForPath(canon)
  if (nav) {
    const visible = visibleNav(state)
    if (!visible.some((it) => it.id === nav.id)) return false
  }
  const tab = hubTabForPath(canon)
  if (tab) {
    const tabs = visibleHubTabs(CONFIG_TABS, state)
    if (!tabs.some((it) => it.tab === tab.tab)) return false
  }
  return true
}

export function canInvite(state: State | null | undefined): boolean {
  const admin = state?.administration
  return !!admin?.identity && admin.users_api && admin.registration === 'invite' && isPathVisible('/users', state)
}

/** Builds a deep link to open a specific agent or spawn profile in Projects. */
export function projectLoopPath(
  project: string | undefined,
  name: string,
  spawn = false,
  open: 'loop' | 'config' | 'prompt' = 'loop',
): string {
  const base = project ? '/projects/' + encodeURIComponent(project) : '/projects'
  const qs = new URLSearchParams({ agent: name, open })
  if (spawn) qs.set('spawn', 'true')
  return `${base}?${qs.toString()}`
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The label for the platform's command modifier. */
export const MOD = isMac ? '⌘' : 'Ctrl'
export const ALT = isMac ? '⌥' : 'Alt'

export function digitShortcut(n: number): string {
  return isMac ? `⌥${n}` : `Alt+${n}`
}
