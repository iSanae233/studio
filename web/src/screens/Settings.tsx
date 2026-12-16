// Settings: appearance, language and connection in one place, plus the keyboard
// reference and what this build is.
import { useNavigate } from 'react-router-dom'
import { BookOpen } from 'lucide-react'
import { Button, Kbd, Page, Section, cx } from '@/components/ui'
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

function AboutSection() {
  const navigate = useNavigate()
  const catalog = useCatalog()
  const desktop = useDesktopShell()
  const desktopVersion = useDesktopVersion()
  const version = useSession((s) => s.runtime?.version ?? '')
  const mode = useAppearance((s) => s.mode)
  const palette = useAppearance((s) => s.palette)
  const semanticAssist = useEditorPrefs((s) => s.semanticAssist)
  const setSemanticAssist = useEditorPrefs((s) => s.setSemanticAssist)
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
        <Fact label={t('settings.semanticAssist')} hint={t('settings.semanticAssistHint')}>
          <Button
            size="sm"
            aria-pressed={semanticAssist}
            onClick={() => setSemanticAssist(!semanticAssist)}
            className={cx(!semanticAssist && 'bg-surface2 text-muted hover:border-faint hover:text-text')}
          >
            <span
              aria-hidden
              className={cx(
                'size-1.5 shrink-0 rounded-full transition-colors duration-100',
                semanticAssist ? 'bg-success' : 'border border-faint bg-transparent',
              )}
            />
            {semanticAssist ? t('common.enabled') : t('common.disabled')}
          </Button>
        </Fact>
      </div>
    </Section>
  )
}

export default function Settings() {
  const embedded = useUI((s) => s.embedded)
  const cloudSession = useUI((s) => s.cloudSession)
  return (
    <Page title={t('nav.settings')} subtitle={t('settings.subtitle')}>
      <div className="flex max-w-[1080px] flex-col gap-3">
        <AppearanceSection />
        <LanguageSection />
        {!embedded && !cloudSession && <ConnectionSection />}
        <UpdatesSection />
        <ShortcutsSection />
        <AboutSection />
      </div>
    </Page>
  )
}
