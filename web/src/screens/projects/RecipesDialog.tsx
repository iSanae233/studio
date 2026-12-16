import { useState } from 'react'
import { DialogComparison, DialogPreview, catalogRow } from './DialogPreview'
import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import { LOOP_RECIPES, type LoopRecipe } from '@/script/starters'

export function RecipesDialog({
  open,
  preludeVersion,
  currentCode,
  targetLabel,
  onClose,
  onInsert,
}: {
  open: boolean
  preludeVersion: number
  currentCode?: string
  targetLabel?: string
  onClose: () => void
  onInsert: (recipe: LoopRecipe, code: string) => void
}) {
  const [selected, setSelected] = useState<string>(LOOP_RECIPES[0].id)
  const [previewing, setPreviewing] = useState(false)
  const recipe = LOOP_RECIPES.find((r) => r.id === selected) ?? LOOP_RECIPES[0]
  const code = recipe.code(preludeVersion)
  const close = () => {
    setPreviewing(false)
    onClose()
  }
  const hasExisting = Boolean(currentCode && currentCode.trim() && currentCode !== code)

  return (
    <Modal open={open} onClose={close} title={t('projects.recipes.title')} subtitle={targetLabel} width={1180}
      detailKey={recipe.id + String(previewing)}
      sidebar={
        <div className="space-y-1 p-3">
          {LOOP_RECIPES.map(r => (
            <button key={r.id} type="button" aria-pressed={r.id === recipe.id} className={catalogRow}
              onClick={() => { setSelected(r.id); setPreviewing(false) }}>
              {t(r.titleKey)}
            </button>
          ))}
        </div>
      }
      footer={<>
        <Button onClick={close}>{t('common.cancel')}</Button>
        {hasExisting && !previewing ? (
          <Button variant="primary" onClick={() => setPreviewing(true)}>{t('projects.compose.reviewChanges')}</Button>
        ) : (
          <Button variant="primary" onClick={() => { onInsert(recipe, code); close() }}>{t('projects.recipes.insert')}</Button>
        )}
      </>}>
      <section className="space-y-5">
        <div className="space-y-2 leading-relaxed">
          <h3 className="text-lg font-semibold">{t(recipe.titleKey)}</h3>
          <p>{t(recipe.summaryKey)}</p>
          <p className="text-muted">{t(recipe.teachesKey)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">{t('projects.recipes.grants')}</span>
          {recipe.requiredCapabilities.length === 0
            ? <Chip tone="neutral">{t('projects.recipes.noGrants')}</Chip>
            : recipe.requiredCapabilities.map(c => <Chip key={c} tone="accent">{c}</Chip>)}
        </div>
        {previewing && hasExisting ? (
          <DialogComparison before={currentCode ?? ''} after={code} />
        ) : (
          <>
            <DialogPreview title={t('builder.loopSourceTitle')}>{code}</DialogPreview>
            <DialogPreview title={t('projects.compose.mockScenario')}>{recipe.scenarioYaml}</DialogPreview>
          </>
        )}
      </section>
    </Modal>
  )
}
