// Settings: appearance, language and connection in one place, plus the keyboard
// reference and what this build is.
import { Workspaces } from './settings/Workspaces'
import { useNavigate } from 'react-router-dom'
import { BookOpen } from 'lucide-react'
import { Button, Checkbox, Kbd, Page, Section, cx } from '@/components/ui'
import { APP_VERSION } from '@/components/shell/Shell'
import { useDesktopShell, useDesktopVersion } from '@/lib/desktop'
import { orDash } from '@/lib/format'
import { useAppearance } from '@/state/appearance'
import { useEditorPrefs } from '@/state/editorPrefs'
import { useCatalog, useSession } from '@/state/session'
import { useUI } from '@/state/ui'
import { AppearanceSection } from './settings/Appearance'
import { t } from '@/i18n'
import { ConnectionSection } from './settings/Connection'
import { LanguageSection } from './settings/Language'
import { ShortcutsSection } from './settings/Shortcuts'
import { UpdatesSection } from './settings/Updates'
import { Fact, themeSummary, useShownTheme } from './settings/parts'

function EditorSection() {
  const semanticAssist = useEditorPrefs((s) => s.semanticAssist)
  const setSemanticAssist = useEditorPrefs((s) => s.setSemanticAssist)
  return (
    <Section title={t('projects.viewEditor')}>
      <Checkbox checked={semanticAssist} onChange={setSemanticAssist} wrap
        label={t('settings.semanticAssist')} hint={t('settings.semanticAssistHint')} />
    </Section>
  )
}

function AboutSection() {
  const navigate = useNavigate()
  const catalog = useCatalog()
  const desktop = useDesktopShell()
  const desktopVersion = useDesktopVersion()
  const version = useSession((s) => s.runtime?.version ?? '')
  const mode = useAppearance((s) => s.mode)
  const palette = useAppearance((s) => s.palette)
  const shown = useShownTheme()
  const studioVersion = desktop && desktopVersion ? desktopVersion : APP_VERSION
  return (
    <Section
      title={t('settings.about')}
      action={
        <Button size="sm" icon={BookOpen} onClick={() => navigate('/docs')}>
          {t('nav.docs')} <Kbd>F1</Kbd>
        </Button>
      }
    >
      <div className="flex flex-col">
        <Fact label={t('settings.studioVersion')}>
          <span className="font-mono text-xs">{studioVersion}</span>
          <span className="text-xs text-muted">{desktop ? t('settings.desktopBuild') : t('settings.webBuild')}</span>
        </Fact>
        <Fact label={t('settings.runtimeApi')}>
          {t('settings.adminApi')}
          <span className="font-mono text-xs text-muted">{orDash(version)}</span>
        </Fact>
        <Fact label={t('settings.preludeVersion')} hint={t('settings.preludeHint', { marker: '// af-prelude-version' })}>
          <span className="font-mono text-xs">v{catalog.prelude_version}</span>
        </Fact>
        <Fact label={t('settings.activeTheme')}>{themeSummary(palette, mode, shown)}</Fact>
      </div>
    </Section>
  )
}

export default function Settings() {
  const embedded = useUI((s) => s.embedded)
  const cloudSession = useUI((s) => s.cloudSession)
  const desktop = useDesktopShell()
  const showConnection = !embedded && !cloudSession
  return (
    <Page className="@container" title={t('nav.settings')} subtitle={t('settings.subtitle')}>
      <div className={cx('mx-auto grid w-full max-w-[60rem] grid-cols-1 gap-4 py-2',
        showConnection && '@min-[72rem]:max-w-[98rem] @min-[72rem]:grid-cols-2 @min-[72rem]:gap-6',
      )}>
        {showConnection && desktop && <Workspaces />}
        <div className="flex min-w-0 flex-col gap-4">
          <AppearanceSection />
          <LanguageSection />
          <EditorSection />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {showConnection && <ConnectionSection />}
          <UpdatesSection />
          <AboutSection />
        </div>
        <div className="col-span-full min-w-0">
          <ShortcutsSection />
        </div>
      </div>
    </Page>
  )
}
