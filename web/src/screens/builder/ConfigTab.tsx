// The Config tab: the definition as a form. Every change goes through
// `patch`, which is what marks the builder dirty.
import { useState } from 'react'
import { ExternalLink, FileCode2 } from 'lucide-react'
import { Banner, Button, Checkbox, Chip, Field, Input, MultiSelect, Panel, Section, Select, Textarea, csvToList, listToCsv, type Option } from '@/components/ui'
import type { AgentRow, Catalog, StudioProject } from '@/api/types'
import { t } from '@/i18n'
import { useStudioShell } from '@/lib/studioShell'
import { AgentMemory } from './AgentMemory'
import { CapabilitiesPicker } from './CapabilitiesPicker'
import {
  AGENT_NAME_RE,
  DEFAULT_MODEL_LABEL_KEY,
  NAME_INVALID,
  budgetTokensValid,
  effectiveCapabilities,
  extrasError,
  historyValid,
  matchingTemplateSettings,
  memoryOptions,
  namedProfileOptions,
  netOptions,
  parseExtrasObject,
  safetyOptions,
  settingDescription,
  settingLabel,
  toggleCheck,
  updateExtrasSetting,
  type BuilderForm,
} from './model'

function CheckGrid({
  labels,
  selected,
  known,
  onToggle,
}: {
  labels: string[]
  selected: string[]
  /** The catalog's entries; anything else is flagged as unknown to this runtime. */
  known: string[]
  onToggle: (label: string, checked: boolean) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
      {labels.map((label) => (
        <Checkbox
          key={label}
          mono
          checked={selected.includes(label)}
          onChange={(checked) => onToggle(label, checked)}
          label={known.includes(label) ? label : <span title={t('builder.notInCatalogTitle')}>{t('builder.notInCatalog', { name: label })}</span>}
        />
      ))}
    </div>
  )
}

function ManageLink({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
    >
      <span>{t('builder.managePreset')}</span>
      <ExternalLink className="size-3" />
    </button>
  )
}

export interface LoopSummary {
  path: string
  fileCount: number
}

export function ConfigTab({
  form,
  patch,
  catalog,
  isNew,
  isVirtualCell = false,
  rawDirty = false,
  onRebuild,
  hasToolDefs = false,
  capLabels,
  skillLabels,
  onConfigureModel,
  onNavigate,
  canEditRawConfig = false,
  loopSummary,
  projects,
  agents,
  credentialServices,
}: {
  form: BuilderForm
  patch: (p: Partial<BuilderForm>) => void
  catalog: Catalog
  isNew: boolean
  isVirtualCell?: boolean
  rawDirty?: boolean
  onRebuild?: () => void
  hasToolDefs?: boolean
  capLabels: string[]
  skillLabels: string[]
  onConfigureModel?: () => void
  onNavigate?: (path: string) => void
  canEditRawConfig?: boolean
  loopSummary?: LoopSummary
  projects?: StudioProject[]
  agents?: AgentRow[]
  credentialServices?: string[]
}) {
  const [draftNums, setDraftNums] = useState<Record<string, string>>({})
  const studioShell = useStudioShell()
  const shellProfiles = studioShell?.state === 'unavailable' && form.shell !== 'studio'
    ? catalog.shell_profiles?.filter((name) => name !== 'studio')
    : catalog.shell_profiles
  const models = catalog.models ?? []
  const modelOptions: Option[] = [{ value: '', label: t(DEFAULT_MODEL_LABEL_KEY) }, ...models]
  // A model or profile the definition names but the catalog no longer lists
  // stays selectable, so opening an agent never silently rewrites it.
  if (form.model !== '' && !models.includes(form.model)) {
    modelOptions.push({ value: form.model, label: t('builder.notInCatalog', { name: form.model }) })
  }
  const profiles = safetyOptions(catalog)
  const safetyChoices: Option[] = [...profiles]
  if (form.safety !== '' && !profiles.includes(form.safety)) {
    safetyChoices.push({ value: form.safety, label: t('builder.notInCatalog', { name: form.safety }) })
  }
  const nameBad = isNew && form.name.trim() !== '' && !AGENT_NAME_RE.test(form.name.trim())
  const historyBad = !historyValid(form.history)
  const budgetBad = !budgetTokensValid(form.budgetTokensPerDay)
  const extrasBad = extrasError(form.extras)
  const extrasObj = parseExtrasObject(form.extras)
  const starterSettings = matchingTemplateSettings(catalog, extrasObj)
  const projectOptions: Option[] = [{ value: '', label: t('builder.projectUnassigned') }]
  for (const p of projects ?? []) projectOptions.push({ value: p.name, label: p.name })
  if (form.project !== '' && !(projects ?? []).some((p) => p.name === form.project)) {
    projectOptions.push({ value: form.project, label: form.project })
  }
  const kindOptions: Option[] = [
    { value: 'agent', label: t('builder.kindAgent') },
    { value: 'spawn', label: t('builder.kindSpawn') },
  ]
  const caps = effectiveCapabilities(form.capabilities, catalog)
  const memoryNeedsCap = form.memory !== '' && caps.length > 0 && !caps.includes('memory')

  const goTo = onNavigate ?? ((p: string) => {
    if (p === '/configuration/models') onConfigureModel?.()
  })

  return (
    <div className="flex flex-col gap-3 pb-6 pt-3">
      {rawDirty && (
        <Banner tone="warning">
          <span className="flex flex-wrap items-center gap-2">
            <span>{t('builder.overridesFormTitle')}</span>
            {onRebuild && (
              <Button size="sm" onClick={onRebuild}>
                {t('builder.rebuild')}
              </Button>
            )}
          </span>
        </Banner>
      )}
      {models.length === 0 && (
        <Banner tone="warning">
          <span className="flex flex-wrap items-center gap-2">
            <span>{t('builder.noModelsWarning')}</span>
            {(onNavigate || onConfigureModel) && (
              <Button size="sm" onClick={() => goTo('/configuration/models')}>
                {t('builder.configureModel')}
              </Button>
            )}
          </span>
        </Banner>
      )}

      {loopSummary && (
        <Panel className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileCode2 className="size-4 shrink-0 text-accent" />
              <span className="text-sm font-semibold text-text">{t('builder.loopSourceTitle')}</span>
              <span className="min-w-0 max-w-full truncate font-mono text-xs text-muted" title={loopSummary.path}>{loopSummary.path}</span>
              {loopSummary.fileCount > 1 && (
                <Chip tone="accent">{t('builder.loopSourceFileCount', { n: loopSummary.fileCount })}</Chip>
              )}
            </div>
          </div>
        </Panel>
      )}

      <Section title={t('builder.identity')} subtitle={t('builder.identitySubtitle')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('common.name')} error={nameBad ? t(NAME_INVALID) : undefined}>
            <Input
              mono
              value={form.name}
              placeholder="researcher"
              disabled={!isNew}
              invalid={nameBad}
              autoFocus={isNew}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label={t('builder.kindLabel')}>
            <Select
              value={form.spawn ? 'spawn' : 'agent'}
              disabled={!isNew}
              onChange={(v) => patch({ spawn: v === 'spawn', persistent: v === 'spawn' ? false : form.persistent })}
              options={kindOptions}
            />
          </Field>
          <Field label={t('builder.projectLabel')}>
            <Select disabled={rawDirty} value={form.project} onChange={(project) => patch({ project })} options={projectOptions} />
          </Field>
          {!form.spawn && (
            <div className="flex items-end pb-1.5">
              <Checkbox disabled={rawDirty} checked={form.persistent} onChange={(persistent) => patch({ persistent })} label={t('builder.persistent')} />
            </div>
          )}
        </div>
      </Section>

      <fieldset disabled={rawDirty} inert={rawDirty} className="flex min-w-0 flex-col gap-3 disabled:opacity-60">
      <Section title={t('builder.presetsSection')} subtitle={t('builder.presetsSubtitle')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span>{t('builder.model')}</span>
                {(onNavigate || onConfigureModel) && <ManageLink onClick={() => goTo('/configuration/models')} />}
              </span>
            }
          >
            <Select value={form.model} onChange={(model) => patch({ model })} options={modelOptions} />
          </Field>
          <Field
            label={
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span>{t('builder.safetyProfile')}</span>
                {onNavigate && <ManageLink onClick={() => goTo('/configuration/safety')} />}
              </span>
            }
          >
            <Select
              value={form.safety}
              onChange={(safety) => patch({ safety })}
              options={safetyChoices}
              placeholder={form.safety === '' ? t('builder.selectOne') : undefined}
            />
          </Field>
          {!isVirtualCell && (
          <Field
            label={
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span>{t('builder.netProfile')}</span>
                {onNavigate && canEditRawConfig && <ManageLink onClick={() => goTo('/configuration/yaml')} />}
              </span>
            }
          >
            <Select value={form.net} onChange={(net) => patch({ net })} options={netOptions(catalog, form.net)} />
          </Field>
          )}
          {(!isVirtualCell || !!catalog.shell_profiles?.length) && (
              <Field
                hint={studioShell && (!form.shell || form.shell === 'studio') ? (
                  <span role="status">
                    {studioShell.message}{' '}
                    {onNavigate && (studioShell.state === 'unavailable' || studioShell.state === 'offline') && (
                      <button type="button" className="text-accent underline hover:no-underline" onClick={() => goTo('/logs')}>
                        {t('workspace.viewLogs')}
                      </button>
                    )}{' '}
                    {studioShell.state !== 'unavailable' && t('workspace.shellGrant')}
                  </span>
                ) : undefined}
                label={
                  <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span>{t('builder.shellProfile')}</span>
                    {!isVirtualCell && onNavigate && canEditRawConfig && <ManageLink onClick={() => goTo('/configuration/yaml')} />}
                  </span>
                }
              >
                <Select
                  mono
                  value={form.shell}
                  onChange={(shell) => patch({ shell })}
                  options={namedProfileOptions(shellProfiles, form.shell)}
                />
              </Field>
          )}
          {!isVirtualCell && (
            <>
              <Field
                label={
                  <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span>{t('builder.sshProfile')}</span>
                    {onNavigate && canEditRawConfig && <ManageLink onClick={() => goTo('/configuration/yaml')} />}
                  </span>
                }
              >
                <Select
                  mono
                  value={form.ssh}
                  onChange={(ssh) => patch({ ssh })}
                  options={namedProfileOptions(catalog.ssh_profiles, form.ssh)}
                />
              </Field>
            </>
          )}
        </div>
      </Section>

      <Section title={t('identity.memory')}>
        <div className="flex flex-col gap-3">
          <Field
            label={
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span>{t('builder.memoryProfile')}</span>
                {onNavigate && <ManageLink onClick={() => goTo('/configuration/memory')} />}
              </span>
            }
            error={memoryNeedsCap ? t('builder.memoryNeedsCap') : undefined}
            hint={t('builder.memoryHint')}
          >
            <Select aria-label={t('builder.memoryProfile')} value={form.memory} onChange={(memory) => patch({ memory })} options={memoryOptions(catalog, form.memory)} />
          </Field>
          <AgentMemory key={form.memory} form={form} onNavigate={onNavigate} />
        </div>
      </Section>

      <Section title={t('builder.limitsSection')} subtitle={t('builder.limitsSubtitle')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('builder.historyBudget')} error={historyBad ? t('builder.historyInvalid') : undefined}>
            <Input mono inputMode="numeric" value={form.history} invalid={historyBad} onChange={(e) => patch({ history: e.target.value })} />
          </Field>
          <Field
            label={t('builder.budgetTokensPerDay')}
            hint={t('builder.budgetTokensHint')}
            error={budgetBad ? t('builder.budgetTokensInvalid') : undefined}
          >
            <Input
              mono
              inputMode="numeric"
              placeholder="100000"
              value={form.budgetTokensPerDay}
              invalid={budgetBad}
              onChange={(e) => patch({ budgetTokensPerDay: e.target.value })}
            />
          </Field>
          <Field label={t('builder.budgetWindow')} hint={t('builder.budgetWindowHint')}>
            <Input
              mono
              placeholder="168h"
              value={form.budgetWindow}
              onChange={(e) => patch({ budgetWindow: e.target.value })}
            />
          </Field>
        </div>
      </Section>

      {starterSettings.length > 0 && (
        <Section title={t('builder.starterSettings')} subtitle={t('builder.starterSettingsSubtitle')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {starterSettings.map((setting) => {
              const rawVal = extrasObj && setting.key in extrasObj ? extrasObj[setting.key] : setting.default
              const label = settingLabel(setting)
              const description = settingDescription(setting)
              if (setting.type === 'bool') {
                return (
                  <div key={setting.key} className="sm:col-span-2">
                    <Checkbox
                      checked={Boolean(rawVal)}
                      onChange={(v) => patch({ extras: updateExtrasSetting(form.extras, setting.key, v) })}
                      label={label}
                      hint={description}
                    />
                  </div>
                )
              }
              if (setting.type === 'number') {
                const stored = rawVal === undefined || rawVal === null ? '' : String(rawVal)
                const numStr = setting.key in draftNums ? draftNums[setting.key] : stored
                return (
                  <Field key={setting.key} label={label} hint={description}>
                    <Input
                      type="number"
                      mono
                      min={setting.min}
                      max={setting.max}
                      value={numStr}
                      onChange={(e) => {
                        const raw = e.target.value
                        setDraftNums((d) => ({ ...d, [setting.key]: raw }))
                        if (raw === '' || raw === '-') return
                        const n = Number(raw)
                        if (Number.isFinite(n)) {
                          patch({ extras: updateExtrasSetting(form.extras, setting.key, n) })
                        }
                      }}
                      onBlur={() => {
                        setDraftNums((d) => {
                          if (!(setting.key in d)) return d
                          const next = { ...d }
                          delete next[setting.key]
                          return next
                        })
                      }}
                    />
                  </Field>
                )
              }
              if (setting.type === 'select') {
                return (
                  <Field key={setting.key} label={label} hint={description}>
                    <Select
                      value={rawVal === undefined || rawVal === null ? '' : String(rawVal)}
                      options={setting.options ?? []}
                      onChange={(v) => patch({ extras: updateExtrasSetting(form.extras, setting.key, v) })}
                    />
                  </Field>
                )
              }
              return (
                <Field key={setting.key} label={label} hint={description}>
                  <Input
                    mono
                    value={rawVal === undefined || rawVal === null ? '' : String(rawVal)}
                    placeholder={setting.placeholder}
                    onChange={(e) => patch({ extras: updateExtrasSetting(form.extras, setting.key, e.target.value) })}
                  />
                </Field>
              )
            })}
          </div>
        </Section>
      )}

      <Section
        title={t('builder.capabilities')}
        subtitle={t('builder.capabilitiesSubtitle')}
        action={
          <Button size="sm" variant="ghost" disabled={form.capabilities.length === 0} onClick={() => patch({ capabilities: [] })}>
            {t('builder.useDefaults')}
          </Button>
        }
      >
        <CapabilitiesPicker
          labels={capLabels}
          selected={form.capabilities}
          known={catalog.capabilities ?? []}
          defaults={catalog.default_capabilities ?? []}
          onChange={(next) => patch({ capabilities: next })}
        />
      </Section>

      <Section
        title={t('builder.tools')}
        subtitle={t('builder.toolsSubtitle')}
        action={hasToolDefs ? <Chip tone="accent">{t('builder.toolDefBadge')}</Chip> : undefined}
      >
        {skillLabels.length === 0 ? (
          <p className="text-xs text-muted">{hasToolDefs ? t('builder.toolDefOnlyHint') : t('builder.noTools')}</p>
        ) : (
          <div className={skillLabels.length > 8 ? 'max-h-[180px] overflow-y-auto pr-1' : undefined}>
            <CheckGrid
              labels={skillLabels}
              selected={form.skills}
              known={catalog.tools ?? []}
              onToggle={(label, checked) => patch({ skills: toggleCheck(skillLabels, form.skills, label, checked) })}
            />
          </div>
        )}
      </Section>

      <Section title={t('builder.advanced')} subtitle={t('builder.advancedSubtitle')}>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('builder.canContact')}>
              <MultiSelect
                mono
                allowCustom
                value={csvToList(form.canContact)}
                onChange={(next) => patch({ canContact: listToCsv(next) })}
                options={(agents ?? [])
                  .filter((a) => a.name !== form.name.trim())
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((a) => ({
                    value: a.name,
                    badge: a.spawn ? t('builder.spawnBadge') : undefined,
                  }))}
                placeholder={t('builder.canContactPlaceholder')}
                emptyLabel={t('builder.canContactEmpty')}
              />
            </Field>
            <Field
              label={
                <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span>{t('builder.credentials')}</span>
                  {onNavigate && <ManageLink onClick={() => goTo('/configuration/credentials')} />}
                </span>
              }
            >
              <MultiSelect
                mono
                allowCustom
                value={csvToList(form.credentials)}
                onChange={(next) => patch({ credentials: listToCsv(next) })}
                options={credentialServices ?? []}
                placeholder={t('builder.credentialsPlaceholder')}
                emptyLabel={t('builder.credentialsEmpty')}
              />
            </Field>
          </div>
          <Field label={t('builder.extras')} error={extrasBad || undefined}>
            <Textarea mono rows={3} value={form.extras} invalid={extrasBad !== ''} onChange={(e) => patch({ extras: e.target.value })} />
          </Field>
        </div>
      </Section>
      </fieldset>
    </div>
  )
}
