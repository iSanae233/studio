import { useMemo, useState } from 'react'
import { Button, Chip, Modal, cx } from '@/components/ui'
import { errorMessage } from '@/api/client'
import { useClient } from '@/state/session'
import { t } from '@/i18n'
import { declaredStandardNames, configure, detached, editRegistration, groups, ids, mockToolRequest, presets, registration, registrations, type ToolId } from '@/script/standardTools'
import { standardCatalog, standardToolsDigest } from '@/script/standardTools.generated'
import type { CompositionIntent } from '@/script/composition'

const label = (key: string) => t('projects.standard.' + key)
const inputClass = 'w-full rounded-ctl border border-line bg-bg p-2 font-mono text-xs'
const codeClass = 'max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-bg p-2 font-mono text-[11px]'
const tabs = ['parameters', 'source', 'compare', 'test'] as const

interface Props {
  digest?: string
  source: string
  files: Record<string, string>
  capabilities: readonly string[] | null
  onClose(): void
  onEdit?(source: string, file?: { path: string; code: string }): void
  onSelectForCompose?(selection: Extract<CompositionIntent, { kind: 'add-tool' | 'add-tools' | 'add-preset' }>): void
}

export function StandardToolsDialog(props: Props) {
  const { source, files, capabilities, onClose, onEdit } = props
  const client = useClient()
  const compatible = props.digest === standardToolsDigest
  const existing = useMemo(() => registrations(source), [source])
  const registered = useMemo(() => new Set(declaredStandardNames([source, ...Object.values(files)])), [source, files])
  const [selected, setSelected] = useState<ToolId[]>([])
  const [query, setQuery] = useState('')
  const [id, setId] = useState<ToolId>(() => ids.find(key => existing.some(entry => entry.id === key)) ?? 'files.read')
  const [tab, setTab] = useState<typeof tabs[number]>('parameters')
  const [edits, setEdits] = useState<Partial<Record<ToolId, string>>>({})
  const [args, setArgs] = useState('{}')
  const [mock, setMock] = useState('{"ok":true}')
  const [result, setResult] = useState('')
  const [testing, setTesting] = useState(false)
  const [review, setReview] = useState<'reset' | 'remove' | null>(null)
  const [presetExcludes, setPresetExcludes] = useState<Record<string, ToolId[]>>({})
  const old = existing.find(entry => entry.id === id)
  const spec = standardCatalog.tools[id]
  const raw = edits[id] ?? JSON.stringify(old?.options ?? {}, null, 2)
  const target = 'tools/' + spec.name + '.ts'
  const blocked = !compatible || old?.kind === 'set' || old?.kind === 'custom' || (!old && registered.has(spec.name)) ||
    existing.filter(entry => entry.id === id).length > 1 || (!!old && !old.options && !old.detached)
  const missing = [...new Set(['tools', spec.capability])].filter(cap => capabilities && !capabilities.includes(cap))
  let options: Record<string, unknown> = {}
  let params: unknown
  let problem = ''
  try {
    options = JSON.parse(raw)
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error(label('object'))
    params = configure(id, options).params
  } catch (e) { problem = errorMessage(e) }
  const definition = problem ? '' : detached(id, options)
  const short = problem ? '' : registration(id, options)
  const batch = selected.map(key => {
    try {
      const settings = JSON.parse(edits[key] ?? '{}')
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
      const spec = configure(key, settings)
      return { id: key, options: settings, text: registration(key, settings), schema: JSON.stringify({name:spec.name, description:spec.description, parameters:spec.params}) }
    } catch { return null }
  })
  const tokens = Math.ceil(JSON.stringify({ name: spec.name, description: options?.description ?? spec.description, parameters: params }).length / 4)
  const select = (next: ToolId) => {
    setId(next)
    setArgs('{}')
    setResult('')
    setReview(null)
    setTab('parameters')
  }
  const runTest = async () => {
    setTesting(true)
    setResult('')
    try {
      const sample = JSON.parse(args)
      // Validate with a no-op callback. Only the runtime runs the tool itself.
      configure(id, options).handler(sample)
      const res = await client.runLoopTest(mockToolRequest(id, options, sample, JSON.parse(mock)))
      setResult(JSON.stringify({ sends: res.sends, ops: res.ops, error: res.error }, null, 2))
    } catch (e) {
      setResult(errorMessage(e))
    } finally {
      setTesting(false)
    }
  }
  const insert = (text: string) => onEdit?.(editRegistration(source, old, text))
  return (
    <Modal open title={label('title')} subtitle={label('hint')} width={980} onClose={onClose}>
      {!compatible && <p className="mb-3 text-xs text-warning">{label('mismatch')}</p>}
      <div className="grid min-w-0 gap-4 text-xs sm:grid-cols-[210px_minmax(0,1fr)]">
        <div>
          <input className={inputClass} aria-label={label('filter')} placeholder={label('filter')} value={query} onChange={e => setQuery(e.target.value)} />
          <div className="mt-2 max-h-36 overflow-auto sm:max-h-[52vh]">
            {groups.map(group => {
              const matches = ids.filter(key => standardCatalog.tools[key].group === group && (key + ' ' + standardCatalog.tools[key].name + ' ' + standardCatalog.tools[key].description).toLowerCase().includes(query.toLowerCase()))
              return matches.length > 0 && <div key={group} className="mb-2">
                <div className="px-2 py-1 font-medium text-muted">{group} · {matches.length}</div>
                {matches.map(key => <div key={key} className="flex items-center">
                  <input type="checkbox" aria-label={label('select') + ' ' + key}
                    disabled={!compatible || registered.has(standardCatalog.tools[key].name)}
                    checked={selected.includes(key) || registered.has(standardCatalog.tools[key].name)}
                    onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(v => v !== key))} />
                  <button disabled={testing} aria-pressed={id === key} onClick={() => select(key)}
                  className={cx('block w-full rounded px-2 py-1.5 text-left font-mono', key === id ? 'bg-tone-accent text-text' : 'text-muted hover:bg-hover')}>
                  {key}
                </button></div>)}
              </div>
            })}
          </div>
          {batch.length > 0 && <div className="mt-2 space-y-1 border-t border-line pt-2">
            <p>~{Math.ceil(batch.reduce((sum, b) => sum + (b?.schema.length ?? 0), 0) / 4)} {label('tokens')}</p>
            <Button size="sm" disabled={!compatible || batch.some(b => !b)}
              onClick={() => {
                const ready = batch.filter((tool) => tool !== null)
                if (ready.length !== batch.length) return
                if (props.onSelectForCompose) {
                  props.onSelectForCompose({ kind: 'add-tools', tools: ready.map(({ id, options }) => ({ id, options })) })
                } else {
                  onEdit?.(editRegistration(source, undefined, ready.map((tool) => tool.text).join('\n')))
                }
              }}>
              {label('batch')} ({batch.length})
            </Button>
          </div>}
        </div>
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="font-mono text-sm">{spec.name}</strong>
            <Chip tone={spec.effect === 'read' ? 'neutral' : 'warning'}>{spec.effect}</Chip>
            <span className="text-muted">{spec.capability} · ~{tokens} {label('tokens')}</span>
          </div>
          <p>{spec.description}</p>
          {missing.length > 0 && <p className="text-warning">{label('missing')} {missing.join(', ')}</p>}
          {blocked && compatible && <p className="text-warning">{label('manual')}</p>}
          {old?.detached && <p className="text-muted">{label('detachedHint')}</p>}
          <div className="flex flex-wrap gap-1">
            {tabs.map(key => <Button key={key} size="sm" variant={tab === key ? 'primary' : undefined} onClick={() => { setReview(null); setTab(key) }}>{label(key)}</Button>)}
          </div>
          {tab === 'parameters' && <>
            <div className="max-h-40 overflow-auto">
              {Object.entries(spec.params.properties).map(([key, field]) => (
                <div key={key} className="grid grid-cols-[135px_1fr] gap-2 border-b border-line py-1.5">
                  <code>{key}{(spec.params.required as string[]).includes(key) ? ' *' : ''}</code>
                  <span className="text-muted">{field.type} · {field.description}</span>
                </div>
              ))}
            </div>
            <label className="block">{label('options')}
              <textarea rows={4} disabled={testing || !!old?.detached} className={inputClass + ' mt-1'} value={raw}
                onChange={e => { setEdits({ ...edits, [id]: e.target.value }); setResult('') }} />
            </label>
            {'workspace' in spec.params.properties && <p className="text-muted">{label('optionsHint')} <code>{'{"fixed":{"workspace":"app"}}'}</code></p>}
            <pre className={codeClass}>{short}</pre>
          </>}
          {tab === 'source' && <pre className={codeClass}>{definition}</pre>}
          {tab === 'compare' && <div className="grid min-w-0 gap-2 md:grid-cols-2">
            <div className="min-w-0">{label('current')}<pre className={codeClass}>{old?.text ?? short}</pre></div>
            <div className="min-w-0">{label('builtin')}<pre className={codeClass}>{detached(id)}</pre></div>
          </div>}
          {tab === 'test' && <>
            <p className="text-muted">{label('mockHint')}</p>
            <div className="grid gap-2 md:grid-cols-2">
              <label>{label('arguments')}<textarea rows={4} disabled={testing} value={args} className={inputClass} onChange={e => { setArgs(e.target.value); setResult('') }} /></label>
              <label>{label('response')}<textarea rows={4} disabled={testing} value={mock} className={inputClass} onChange={e => { setMock(e.target.value); setResult('') }} /></label>
            </div>
            <Button size="sm" disabled={testing || !!problem || !compatible} onClick={() => void runTest()}>{label('run')}</Button>
            {result && <pre role="status" className={codeClass}>{result}</pre>}
          </>}
          {problem && <p role="alert" className="text-danger">{problem}</p>}
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            {!old?.detached && <>
              <Button
                size="sm"
                variant="primary"
                disabled={blocked || !!problem}
                onClick={() => {
                  if (props.onSelectForCompose) {
                    props.onSelectForCompose({ kind: 'add-tool', id, options })
                    return
                  }
                  insert(short)
                }}
              >
                {props.onSelectForCompose ? t('projects.compose.reviewChanges') : label(old ? 'update' : 'add')}
              </Button>
              {onEdit && <>
                <Button size="sm" disabled={blocked || !!problem} onClick={() => insert(definition)}>{label('detach')}</Button>
                <Button size="sm" disabled={blocked || !!problem || target in files} onClick={() => onEdit(old ? editRegistration(source, old, '') : source, { path: target, code: '// af-prelude-version: 2\n' + definition + '\n' })}>{label('file')}</Button>
              </>}
            </>}
            {onEdit && old && (['reset', 'remove'] as const).map(action => <Button key={action} size="sm" disabled={blocked} onClick={() => {
              if (review === action) insert(action === 'reset' ? registration(id) : '')
              else { setTab('compare'); setReview(action) }
            }}>{label(review === action ? (action === 'reset' ? 'confirmReset' : 'confirmRemove') : action)}</Button>)}
          </div>
          <details open>
            <summary className="cursor-pointer font-medium text-text">{label('presets')}</summary>
            <div className="mt-2 space-y-2">
              {presets.map(([key, values]) => {
                const excluded = new Set(presetExcludes[key] ?? [])
                const activeMembers = (values as ToolId[]).filter((v) => !excluded.has(v))
                const hasRegistered = activeMembers.some((name) => registered.has(standardCatalog.tools[name].name))
                return (
                  <div key={key} className="rounded border border-line bg-bg p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-text">preset.{key}</span>
                      <Button
                        size="sm"
                        disabled={!compatible || activeMembers.length === 0 || hasRegistered}
                        onClick={() => {
                          const exc = presetExcludes[key] ?? []
                          if (props.onSelectForCompose) {
                            props.onSelectForCompose({ kind: 'add-preset', preset: key, exclude: exc.length ? exc : undefined })
                            return
                          }
                          const opts = exc.length ? `, ${JSON.stringify({ exclude: exc })}` : ''
                          onEdit?.(editRegistration(source, undefined, `tool.use("preset.${key}"${opts});`))
                        }}
                      >
                        + {key}
                      </Button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {(values as ToolId[]).map((member) => {
                        const checked = !excluded.has(member)
                        const mSpec = standardCatalog.tools[member]
                        return (
                          <label key={member} className="inline-flex items-center gap-1 text-[11px] text-muted">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? (presetExcludes[key] ?? []).filter((x) => x !== member)
                                  : [...(presetExcludes[key] ?? []), member]
                                setPresetExcludes({ ...presetExcludes, [key]: next })
                              }}
                            />
                            <span>{member}</span>
                            <Chip tone={mSpec.effect === 'read' ? 'neutral' : 'warning'}>{mSpec.effect}</Chip>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </details>
        </section>
      </div>
    </Modal>
  )
}
