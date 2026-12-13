import { Checkbox, Chip } from '@/components/ui'
import { t } from '@/i18n'
import {
  capabilityHint,
  effectiveSelectedCapabilities,
  groupCapabilities,
  isElevatedCapability,
  toggleCapability,
  toggleCapabilityGroup,
} from './capabilities'

export function CapabilitiesPicker({
  labels,
  selected,
  known,
  defaults,
  onChange,
}: {
  labels: string[]
  selected: string[]
  known: string[]
  defaults: string[]
  onChange: (next: string[]) => void
}) {
  const usingDefaults = selected.length === 0 && defaults.length > 0
  const active = effectiveSelectedCapabilities(labels, selected, defaults)
  const activeSet = new Set(active)
  const defaultSet = new Set(defaults)
  const knownSet = new Set(known)
  const groups = groupCapabilities(labels)

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {usingDefaults ? (
          <>
            <Chip tone="accent">{t('builder.capModeDefaults', { n: active.length })}</Chip>
            <span className="text-xs text-muted">{t('builder.capModeDefaultsHint')}</span>
          </>
        ) : (
          <Chip tone="neutral">{t('builder.capModeCustom', { selected: active.length, total: labels.length })}</Chip>
        )}
      </div>

      {groups.map((group) => {
        const groupActive = group.items.filter((item) => activeSet.has(item)).length
        const allInGroupActive = groupActive === group.items.length
        return (
          <div key={group.id} className="rounded border border-line/80 bg-surface/25 px-3 py-2.5">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-line/50 pb-1.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {t('builder.capGroup.' + group.id)}
                </span>
                <span className="font-mono text-xs text-muted">
                  {groupActive}/{group.items.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onChange(toggleCapabilityGroup(labels, selected, defaults, group.items, !allInGroupActive))}
                className="text-xs text-muted transition-colors hover:text-accent"
              >
                {allInGroupActive ? t('builder.capGroupClear') : t('builder.capGroupSelectAll')}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
              {group.items.map((cap) => {
                const isKnown = knownSet.has(cap)
                const isDefault = isKnown && defaultSet.has(cap)
                const isElevated = isKnown && isElevatedCapability(cap)
                return (
                  <Checkbox
                    key={cap}
                    mono
                    wrap
                    checked={activeSet.has(cap)}
                    onChange={(checked) => onChange(toggleCapability(labels, selected, defaults, cap, checked))}
                    hint={capabilityHint(cap)}
                    label={
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span>
                          {isKnown ? (
                            cap
                          ) : (
                            <span title={t('builder.notInCatalogTitle')}>{t('builder.notInCatalog', { name: cap })}</span>
                          )}
                        </span>
                        {isDefault && (
                          <span className="rounded border border-line bg-surface px-1 py-px font-sans text-[10px] font-medium text-muted">
                            {t('builder.capBadgeDefault')}
                          </span>
                        )}
                        {isElevated && (
                          <span className="rounded bg-tone-warning px-1 py-px font-sans text-[10px] font-medium text-warning">
                            {t('builder.capBadgeElevated')}
                          </span>
                        )}
                      </span>
                    }
                  />
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
