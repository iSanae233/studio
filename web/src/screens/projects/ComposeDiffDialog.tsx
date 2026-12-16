import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import type { CompositionPlan } from '@/script/composition'

export function ComposeDiffDialog({
  open,
  entry,
  beforeSource,
  plan,
  stale,
  onRecompute,
  onCancel,
  onAccept,
}: {
  open: boolean
  entry: string
  beforeSource: string
  plan: Extract<CompositionPlan, { ok: true }> | null
  stale: boolean
  onRecompute: () => void
  onCancel: () => void
  onAccept: (applyConfig: boolean) => void
}) {
  if (!open || !plan) return null
  const afterSource = plan.nextFiles[entry] ?? beforeSource
  const hasConfigChanges =
    plan.configProposal.addCapabilities.length > 0 ||
    plan.configProposal.addSkills.length > 0 ||
    Boolean(plan.configProposal.manualYamlPatch)

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={t('projects.compose.reviewTitle')}
      subtitle={entry}
      width={860}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          {stale ? (
            <Button size="sm" variant="primary" onClick={onRecompute}>
              {t('projects.compose.recompute')}
            </Button>
          ) : (
            <>
              {hasConfigChanges && !plan.configProposal.manualYamlPatch && (
                <Button size="sm" onClick={() => onAccept(false)}>
                  {t('projects.compose.updateCodeOnly')}
                </Button>
              )}
              <Button size="sm" variant="primary" onClick={() => onAccept(true)}>
                {t('projects.compose.updateDraft')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        {stale && (
          <div role="status" className="rounded border border-warning/40 bg-tone-warning/10 px-3 py-2 text-text">
            {t('projects.compose.stalePreview')}
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <div className="mb-1 font-medium text-muted">{t('projects.compose.before')}</div>
            <pre className="max-h-64 overflow-auto rounded border border-line bg-bg p-2.5 font-mono text-[11px] text-muted">
              {beforeSource}
            </pre>
          </div>
          <div className="min-w-0">
            <div className="mb-1 font-medium text-text">{t('projects.compose.after')}</div>
            <pre className="max-h-64 overflow-auto rounded border border-line bg-bg p-2.5 font-mono text-[11px] text-text">
              {afterSource}
            </pre>
          </div>
        </div>

        {hasConfigChanges && (
          <div className="space-y-2 rounded border border-line bg-surface2/60 p-3">
            <div className="font-medium text-text">{t('projects.compose.configProposal')}</div>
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
              <div>
                <div className="mb-1 text-muted">{t('projects.compose.manualYamlHint')}</div>
                <pre className="overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-text">
                  {plan.configProposal.manualYamlPatch}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
