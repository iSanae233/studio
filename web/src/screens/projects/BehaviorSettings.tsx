import { useState } from 'react'
import { Button, Input, Textarea } from '@/components/ui'
import { t } from '@/i18n'
import { ranges, validSettings, type BehaviorCall, type Settings } from '@/script/behaviors'

export function BehaviorSettings({ call, disabled, onReview, contacts, persistent }: {
  contacts: string
  persistent: boolean
  call: BehaviorCall
  disabled: boolean
  onReview: (settings: Settings) => void
}) {
  const [values, setValues] = useState(() => Object.fromEntries(
    Object.entries(call.settings).map(([key, value]) => [key, Array.isArray(value) ? value.join('\n') : String(value)]),
  ))
  const settings: Settings = {}
  const fields = Object.entries(call.behavior.defaults).map(([key, initial]) => {
    const value = values[key]
    const numeric = typeof initial === 'number' && key !== 'every'
    const list = Array.isArray(initial)
    if (key === 'every') settings[key] = /^\d*\.?\d+$/.test(value.trim()) ? Number(value) : value.trim()
    else if (list) settings[key] = value.split('\n').map(line => line.trim())
    else settings[key] = numeric ? Number(value) : value
    const label = t('projects.behavior.' + key)
    const props = {
      value, disabled, 'aria-label': label,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setValues({ ...values, [key]: event.target.value }),
    }
    return (
      <label key={key} className="block space-y-1">
        <span className="block text-muted">{label}</span>
        {list || key === 'prompt' || key === 'criteria'
          ? <Textarea rows={list ? 3 : 2} {...props} />
          : numeric
            ? <Input type="number" min={ranges[key][0]} max={ranges[key][1]} step={1} {...props} />
            : <Input {...props} />}
      </label>
    )
  })
  const approved = contacts.split(/[,\s]+/)
  const destinations = settings.address ? [String(settings.address)] : (settings.workers as string[] | undefined) ?? []
  const missing = destinations.map(address => address.slice('agent:'.length)).filter(name => !approved.includes(name))
  const valid = validSettings(call.behavior, settings)
  const changed = Object.keys(settings).some(key => JSON.stringify(settings[key]) !== JSON.stringify(call.settings[key]))
  return (
    <div className="space-y-2">
      {fields}
      {call.behavior.id === 'monitor' && <p className="text-xs text-muted">{t('projects.behavior.optionalPush')}</p>}
      {valid && missing.length > 0 && <p className="break-words text-xs text-warning">{t('projects.behavior.contacts', { names: missing.join(', ') })}</p>}
      {settings.every !== undefined && !persistent && <p className="text-xs text-muted">{t('projects.behavior.persist')}</p>}
      {!valid && <p className="text-warning" role="status">{t('projects.behavior.invalid')}</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={disabled || !valid || !changed} onClick={() => onReview(settings)}>
          {t('projects.compose.reviewChanges')}
        </Button>
      </div>
    </div>
  )
}
