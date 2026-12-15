import { useState } from 'react'
import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import { LOOP_RECIPES, type LoopRecipe } from '@/script/starters'

export function RecipesDialog({
  open,
  preludeVersion,
  onClose,
  onInsert,
}: {
  open: boolean
  preludeVersion: number
  onClose: () => void
  onInsert: (recipe: LoopRecipe, code: string) => void
}) {
  const [selected, setSelected] = useState<string>(LOOP_RECIPES[0].id)
  const recipe = LOOP_RECIPES.find((r) => r.id === selected) ?? LOOP_RECIPES[0]
  const code = recipe.code(preludeVersion)

  return (
    <Modal open={open} onClose={onClose} title={t('projects.recipes.title')} width={720}>
      <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
        <div className="space-y-1 border-r border-line pr-2">
          {LOOP_RECIPES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelected(r.id)}
              className={`w-full rounded px-2.5 py-2 text-left text-xs ${
                r.id === recipe.id ? 'bg-tone-accent font-medium text-text' : 'text-muted hover:bg-hover hover:text-text'
              }`}
            >
              <div>{t(r.titleKey)}</div>
            </button>
          ))}
        </div>

        <div className="min-w-0 space-y-2.5 text-xs">
          <div className="text-text">{t(recipe.summaryKey)}</div>
          <div className="text-muted">{t(recipe.teachesKey)}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-faint">{t('projects.recipes.grants')}</span>
            {recipe.requiredCapabilities.length === 0 ? (
              <Chip tone="neutral">{t('projects.recipes.noGrants')}</Chip>
            ) : (
              recipe.requiredCapabilities.map((c) => (
                <Chip key={c} tone="accent">
                  {c}
                </Chip>
              ))
            )}
          </div>
          <pre className="max-h-56 overflow-auto rounded border border-line bg-bg p-2.5 font-mono text-[11px] text-text">
            {code}
          </pre>
          <pre className="max-h-28 overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-muted">
            {recipe.scenarioYaml}
          </pre>
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onInsert(recipe, code)
                onClose()
              }}
            >
              {t('projects.recipes.insert')}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
