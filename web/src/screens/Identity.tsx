import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, FileCog, Users } from 'lucide-react'
import { Banner, Button, Chip, Page, Panel, cx } from '@/components/ui'
import { t } from '@/i18n'
import { useSession } from '@/state/session'
import { identityModes, type IdentityMode } from './config/identity'

export default function Identity() {
  const navigate = useNavigate()
  const state = useSession(s => s.runtime)
  const admin = state?.administration
  const live = !admin ? undefined : !admin.identity ? 'off' : admin.users_api ? admin.registration : 'private'
  const [choice, setChoice] = useState<IdentityMode>()
  const mode = choice ?? live
  return (
    <Page title={t('nav.identity')}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-3">
        <div className="flex items-center gap-2">
          <Users className="size-5 text-accent" />
          <h2 className="text-lg font-semibold">{t('nav.identity')}</h2>
          {live && <Chip tone={live === 'off' ? 'neutral' : 'success'}>{t('identity.live', { mode: t('identity.' + live) })}</Chip>}
        </div>
        <p className="text-sm leading-relaxed text-muted">{t('identity.intro')}</p>
        {!live && <Banner tone="neutral">{t('identity.unknown')}</Banner>}
        <Panel className="flex flex-col gap-3">
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="mb-2 font-semibold">{t('identity.registration')}</legend>
            {identityModes.map(value => (
              <label key={value} className={cx('flex cursor-pointer items-start gap-3 rounded-ctl border p-3',
                mode === value ? 'border-accent bg-accent-dim' : 'border-transparent hover:bg-hover')}>
                <input type="radio" className="mt-1 accent-accent" name="identity" checked={mode === value} onChange={() => setChoice(value)} />
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{t('identity.' + value)}</span>
                  <span className="text-sm leading-relaxed text-muted">{t('identity.' + value + 'Hint')}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="border-t border-line pt-3 text-sm text-muted">{t('identity.scope')}</p>
          {(mode === 'invite' || mode === 'open') && <Banner tone="warning">{t('identity.public')}</Banner>}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={FileCog} disabled={!mode}
              onClick={() => navigate('/configuration/yaml', { state: { identityMode: mode } })}>
              {t('identity.review')}
            </Button>
            {admin?.identity && <Button onClick={() => navigate('/users')}>{t('nav.users')}</Button>}
            <Button variant="ghost" icon={BookOpen} onClick={() => navigate('/docs/configuration?h=user-api')}>{t('identity.learn')}</Button>
          </div>
        </Panel>
      </div>
    </Page>
  )
}
