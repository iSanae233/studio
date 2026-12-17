import { useState } from 'react'
import { DialogComparison, DialogPreview, catalogRow } from './DialogPreview'
import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import { standardLoopsDescriptor } from '@/script/standardLoops.generated'
import { LOOP_RECIPES, type LoopRecipe } from '@/script/starters'

export function RecipesDialog({
  open,
  preludeVersion,
  compatibleLoops, available, granted,
  currentCode,
  targetLabel,
  onClose,
  onInsert,
}: {
  open: boolean
  preludeVersion: number
  compatibleLoops: boolean
  available: readonly string[]
  granted: readonly string[]
  currentCode?: string
  targetLabel?: string
  onClose: () => void
  onInsert: (recipe: LoopRecipe, code: string) => void
}) {
  const [selected, setSelected] = useState<string>(LOOP_RECIPES[0].id)
  const [filter, setFilter] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const recipes = LOOP_RECIPES.filter(r => !r.standard || compatibleLoops)
  const topics = (r: LoopRecipe) => {
    const source = r.code(preludeVersion)
    return Object.entries(standardLoopsDescriptor.groups)
      .filter(([, methods]) => methods.some(m => source.includes('loops.' + m + '(')))
      .map(([group]) => t('projects.topic.' + group))
  }
  const matches = recipes.filter(r =>
    [r.id, t(r.titleKey), t(r.summaryKey), ...topics(r), ...r.requiredCapabilities].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  const recipe = matches.find(r => r.id === selected) ?? matches[0] ?? LOOP_RECIPES[0]
  const code = recipe.code(preludeVersion)
  const close = () => {
    setPreviewing(false)
    setFilter('')
    onClose()
  }
  const hasExisting = Boolean(currentCode && currentCode.trim() && currentCode !== code)

  return (
    <Modal open={open} onClose={close} title={t('projects.recipes.title')} subtitle={targetLabel} width={1180}
      detailKey={recipe.id + String(previewing)}
      sidebar={
        <div className="space-y-1 p-3">
          <input type="search" value={filter} onChange={event => { setFilter(event.target.value); setPreviewing(false) }}
            aria-label={t('projects.recipes.search')} placeholder={t('projects.recipes.search')}
            className="mb-2 w-full rounded-ctl border border-line bg-bg px-3 py-2 text-sm" />
          {matches.map(r => (
            <button key={r.id} type="button" aria-pressed={r.id === recipe.id} className={catalogRow}
              onClick={() => { setSelected(r.id); setPreviewing(false) }}>
              {t(r.titleKey)}
            </button>
          ))}
        </div>
      }
      footer={<>
        <Button onClick={close}>{t('common.cancel')}</Button>
        {matches.length === 0 ? null : hasExisting && !previewing ? (
          <Button variant="primary" onClick={() => setPreviewing(true)}>{t('projects.compose.reviewChanges')}</Button>
        ) : (
          <Button variant="primary" onClick={() => { onInsert(recipe, code); close() }}>{t('projects.recipes.insert')}</Button>
        )}
      </>}>
      {matches.length === 0 ? <p role="status" className="text-muted">{t('common.noMatches')}</p> : (
      <section className="space-y-5">
        <div className="space-y-2 leading-relaxed">
          <h3 className="text-lg font-semibold">{t(recipe.titleKey)}</h3>
          {topics(recipe).length > 0 && <p className="text-xs text-accent">{topics(recipe).join(' · ')}</p>}
          <p>{t(recipe.summaryKey)}</p>
          <p className="text-muted">{t(recipe.teachesKey)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">{t('projects.recipes.grants')}</span>
          {recipe.requiredCapabilities.length === 0
            ? <Chip tone="neutral">{t('projects.recipes.noGrants')}</Chip>
            : recipe.requiredCapabilities.map(c => (
              <Chip key={c} tone={granted.includes(c) ? 'accent' : 'neutral'}>
                {c} · {t(!available.includes(c) ? 'projects.grantUnavailable' :
                  granted.includes(c) ? 'projects.granted' : 'projects.grantNeeded')}
              </Chip>
            ))}
        </div>
        {previewing && hasExisting ? (
          <DialogComparison before={currentCode ?? ''} after={code} />
        ) : (
          <>
            <DialogPreview title={t('builder.loopSourceTitle')}>{code}</DialogPreview>
            <DialogPreview title={t('projects.compose.mockScenario')}>{recipe.scenarioYaml}</DialogPreview>
          </>
        )}
      </section>)}
    </Modal>
  )
}
