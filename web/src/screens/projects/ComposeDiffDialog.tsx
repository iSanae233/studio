import { DialogComparison, DialogPreview } from './DialogPreview'
import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import type { CompositionIntent, CompositionPlan } from '@/script/composition'

function changedLines(before: string, after: string) {
  const left = before.split('\n')
  const right = after.split('\n')
  let first = 0
  let end = 0
  while (first < Math.min(left.length, right.length) && left[first] === right[first]) first++
  while (end < Math.min(left.length, right.length) - first && left[left.length - 1 - end] === right[right.length - 1 - end]) end++
  const from = Math.max(0, first - 2)
  const contextEnd = Math.max(0, end - 2)
  return { from: from + 1, before: left.slice(from, left.length - contextEnd).join('\n'), after: right.slice(from, right.length - contextEnd).join('\n') }
}

export function ComposeDiffDialog({
  open,
  files,
  plan,
  intent,
  stale,
  onRecompute,
  onCancel,
  onAccept,
}: {
  open: boolean
  files: Record<string, string>
  plan: Extract<CompositionPlan, { ok: true }> | null
  intent?: CompositionIntent['kind']
  stale: boolean
  onRecompute: () => void
  onCancel: () => void
  onAccept: (applyConfig: boolean) => void
}) {
  if (!open || !plan) return null
  const changedFiles = [...new Set(plan.edits.map((edit) => edit.file))]
  const hasConfigChanges =
    Boolean(plan.configProposal.memory) ||
    plan.configProposal.addCapabilities.length > 0 ||
    plan.configProposal.addSkills.length > 0 ||
    Boolean(plan.configProposal.manualYamlPatch)

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={t('projects.compose.reviewTitle')}
      subtitle={changedFiles.join(', ')}
      width={1120}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          {stale ? (
            <Button variant="primary" onClick={onRecompute}>
              {t('projects.compose.reviewCurrentSource')}
            </Button>
          ) : (
            <>
              {hasConfigChanges && !plan.configProposal.manualYamlPatch && (
                <Button onClick={() => onAccept(false)}>
                  {t('projects.compose.updateCodeOnly')}
                </Button>
              )}
              <Button variant="primary" onClick={() => onAccept(true)}>
                {t('projects.compose.updateDraft')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-5 leading-relaxed">
        {!stale && (intent === 'customize-reply' || intent === 'expand-chat') && (
          <p className="text-sm leading-relaxed">{t(intent === 'customize-reply' ? 'projects.compose.handlerReview' : 'projects.compose.inboxReview')}</p>
        )}
        {stale && (
          <div role="status" className="rounded border border-warning/40 bg-tone-warning/10 px-3 py-2 text-text">
            {t('projects.compose.stalePreview')}
          </div>
        )}

        {!stale && changedFiles.map((file) => {
          const diff = changedLines(files[file] ?? '', plan.nextFiles[file] ?? '')
          return (
            <section key={file} className="space-y-2">
              <h3 className="break-all font-mono font-medium">{file}:{diff.from}</h3>
              <DialogComparison before={diff.before} after={diff.after} />
            </section>
          )
        })}

        {(hasConfigChanges || plan.configProposal.notes.length > 0) && (
          <div className="space-y-3 rounded-card border border-line bg-surface2/60 p-4">
            <div className="font-medium text-text">{t('projects.compose.configProposal')}</div>
            {plan.configProposal.memory && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted">{t('builder.memoryProfile')}</span>
                <Chip tone="accent">{plan.configProposal.memory}</Chip>
              </div>
            )}
            {plan.configProposal.addCapabilities.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted">{t('projects.compose.addCaps')}</span>
                {plan.configProposal.addCapabilities.map((c) => (
                  <Chip key={c} tone="accent">
                    {c}
                  </Chip>
                ))}
              </div>
            )}
            {plan.configProposal.addSkills.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted">{t('projects.compose.addSkills')}</span>
                {plan.configProposal.addSkills.map((s) => (
                  <Chip key={s} tone="neutral">
                    {s}
                  </Chip>
                ))}
              </div>
            )}
            {plan.configProposal.notes.map((note, idx) => (
              <p key={idx} className="text-muted">
                {note}
              </p>
            ))}
            {plan.configProposal.manualYamlPatch && (
              <DialogPreview title={t('projects.compose.manualYamlHint')}>{plan.configProposal.manualYamlPatch}</DialogPreview>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
