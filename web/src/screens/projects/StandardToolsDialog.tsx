import { useMemo, useState } from 'react'
import { Banner, Button, Checkbox, Chip, Field, Modal, SearchBox, Segmented, Tabs, Textarea, cx } from '@/components/ui'
import { DialogComparison, DialogPreview, catalogRow } from './DialogPreview'
import { errorMessage } from '@/api/client'
import { useClient } from '@/state/session'
import { t } from '@/i18n'
import { declaredStandardNames, configure, detached, editRegistration, groups, ids, mockToolRequest, presets, registration, registrations, type ToolId } from '@/script/standardTools'
import { standardCatalog, standardToolsDigest } from '@/script/standardTools.generated'
import type { CompositionIntent } from '@/script/composition'

const label = (key: string) => t('projects.standard.' + key)
const tabs = ['parameters', 'settings', 'source', 'compare', 'test'] as const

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
  const [mode, setMode] = useState<'tools' | 'presets'>('tools')
  const [presetIndex, setPresetIndex] = useState(0)
  const [preset, members] = presets[presetIndex]
  const excluded = presetExcludes[preset] ?? []
  const included = (members as readonly ToolId[]).filter(key => !excluded.includes(key))
  const overlaps = included.some(key => registered.has(standardCatalog.tools[key].name))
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
    if (id === next) return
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
  const addPreset = () => {
    if (props.onSelectForCompose) {
      props.onSelectForCompose({ kind: 'add-preset', preset, exclude: excluded.length ? excluded : undefined })
    } else {
      const opts = excluded.length ? `, ${JSON.stringify({ exclude: excluded })}` : ''
      onEdit?.(editRegistration(source, undefined, `tool.use("preset.${preset}"${opts});`))
    }
  }
  const addBatch = () => {
    const ready = batch.filter(tool => tool !== null)
    if (ready.length !== batch.length) return
    if (props.onSelectForCompose) {
      props.onSelectForCompose({ kind: 'add-tools', tools: ready.map(({ id, options }) => ({ id, options })) })
    } else {
      onEdit?.(editRegistration(source, undefined, ready.map(tool => tool.text).join('\n')))
    }
  }

  const matches = ids.filter(key => {
    const tool = standardCatalog.tools[key]
    return `${key} ${tool.name} ${tool.description}`.toLowerCase().includes(query.trim().toLowerCase())
  })
  const sidebar = (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line p-3 md:flex-col md:items-stretch md:p-4">
        <Segmented value={mode} onChange={next => { setMode(next); setReview(null) }} className="self-center"
          options={(['tools', 'presets'] as const).map(value => ({ value, label: label(value), disabled: testing }))} />
        {mode === 'tools' && <SearchBox className="min-w-0 flex-1 md:flex-none" aria-label={label('filter')}
          placeholder={label('filter')} value={query} onChange={setQuery} />}
      </div>
      <div className="min-h-14 flex-1 overflow-y-auto overscroll-contain p-2.5 [&>section+section]:mt-4">
        {mode === 'presets' ? presets.map(([name, tools], i) => (
          <button key={name} aria-pressed={i === presetIndex} className={catalogRow} onClick={() => setPresetIndex(i)}>
            <span className="min-w-0 flex-1 break-all font-mono text-sm">{name}</span>
            <Chip tone="neutral">{tools.length}</Chip>
          </button>
        )) : groups.map(group => {
          const rows = matches.filter(key => standardCatalog.tools[key].group === group)
          return rows.length > 0 && (
            <section key={group}>
              <h3 className="mb-1 flex items-center justify-between px-2 py-1 text-xs font-medium text-muted">
                {group}<span className="tabular-nums">{rows.length}</span>
              </h3>
              {rows.map(key => {
                const added = registered.has(standardCatalog.tools[key].name)
                return (
                  <div key={key} className={cx('flex items-center rounded-ctl hover:bg-hover', key === id && 'bg-tone-accent')}>
                    {/* Anchor the absolute screen-reader label here so WebKit doesn't extend the backdrop. */}
                    <Checkbox label={<span className="sr-only">{label('select')} {key}</span>} className="relative gap-0 px-2 py-2"
                      disabled={!compatible || added} checked={selected.includes(key) || added}
                      onChange={checked => {
                        setReview(null)
                        setSelected(checked ? [...selected, key] : selected.filter(v => v !== key))
                      }} />
                    <button disabled={testing} aria-pressed={id === key} onClick={() => select(key)}
                      className="min-h-9 min-w-0 flex-1 break-all py-2 pr-2 text-left font-mono text-sm text-muted hover:text-text aria-pressed:font-medium aria-pressed:text-text">
                      {key}
                    </button>
                  </div>
                )
              })}
            </section>
          )
        })}
        {mode === 'tools' && !matches.length && <p className="p-3 text-sm text-muted">{label('empty')}</p>}
      </div>
    </>
  )
  const actions = mode === 'presets' ? (
    <Button variant="primary" disabled={!compatible || !included.length || overlaps} onClick={addPreset}>
      {props.onSelectForCompose ? t('projects.compose.reviewChanges') : label('addPreset')} ({included.length})
    </Button>
  ) : batch.length ? (
    <>
      <span className="mr-auto text-sm text-muted">~{Math.ceil(batch.reduce((sum, b) => sum + (b?.schema.length ?? 0), 0) / 4)} {label('tokens')}</span>
      <Button onClick={() => setSelected([])}>{label('clear')}</Button>
      <Button variant="primary" disabled={!compatible || batch.some(b => !b)} onClick={addBatch}>
        {label('batch')} ({batch.length})
      </Button>
    </>
  ) : (
    <>
      <span className="mr-auto hidden truncate font-mono text-sm text-muted md:block">{id}</span>
      {!onEdit && <Button onClick={onClose}>{t('common.cancel')}</Button>}
      {onEdit && old && (['reset', 'remove'] as const).map(action => <Button key={action} disabled={blocked} onClick={() => {
        if (review === action) insert(action === 'reset' ? registration(id) : '')
        else { setTab('compare'); setReview(action) }
      }}>{label(review === action ? (action === 'reset' ? 'confirmReset' : 'confirmRemove') : action)}</Button>)}
      {!old?.detached && <>
        {onEdit && <>
          <Button disabled={blocked || !!problem} onClick={() => insert(definition)}>{label('detach')}</Button>
          <Button disabled={blocked || !!problem || target in files} onClick={() => onEdit(old ? editRegistration(source, old, '') : source, { path: target, code: '// af-prelude-version: 2\n' + definition + '\n' })}>{label('file')}</Button>
        </>}
        <Button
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
      </>}
    </>
  )

  return (
    <Modal open title={label('title')} subtitle={label('hint')} width={1180} onClose={onClose}
      sidebar={sidebar} detailKey={mode === 'presets' ? preset : id} footer={actions}>
      {!compatible && <Banner className="mb-4" tone="warning">{label('mismatch')}</Banner>}
      {mode === 'presets' ? (
        <section className="space-y-5">
          <h3 className="break-all font-mono text-lg font-semibold">preset.{preset}</h3>
          <p className="text-muted">{label('presetHint')}</p>
          {overlaps && <Banner tone="warning">{label('overlap')}</Banner>}
          <div className="grid gap-x-5 @min-[36rem]:grid-cols-2">
            {(members as readonly ToolId[]).map(member => {
              const tool = standardCatalog.tools[member]
              return (
                <div key={member} className="flex min-w-0 items-center gap-2 border-b border-line py-3">
                  <Checkbox className="flex-1" wrap mono label={member} checked={!excluded.includes(member)}
                    onChange={checked => setPresetExcludes({ ...presetExcludes, [preset]: checked
                      ? excluded.filter(x => x !== member) : [...excluded, member] })} />
                  {registered.has(tool.name) && <Chip tone="neutral">{label('registered')}</Chip>}
                  <Chip tone={tool.effect === 'read' ? 'neutral' : 'warning'}>{tool.effect}</Chip>
                </div>
              )
            })}
          </div>
        </section>
      ) : (
        <section className="space-y-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="break-all font-mono text-lg font-semibold">{id}</h3>
              <Chip tone={spec.effect === 'read' ? 'neutral' : 'warning'}>{spec.effect}</Chip>
              {registered.has(spec.name) && <Chip tone="neutral">{label('registered')}</Chip>}
            </div>
            <p className="leading-relaxed">{spec.description}</p>
            <p className="break-words text-sm text-muted"><code>{spec.name}</code> · {spec.capability} · ~{tokens} {label('tokens')}</p>
          </div>
          {missing.length > 0 && <Banner tone="warning">{label('missing')} · {missing.join(', ')}</Banner>}
          {blocked && compatible && <Banner tone="warning">{label('manual')}</Banner>}
          {old?.detached && <p className="text-muted">{label('detachedHint')}</p>}
          <Tabs className="flex-wrap" tabs={tabs.map(key => ({ id: key, label: label(key) }))} value={tab}
            onChange={next => { setReview(null); setTab(next) }} />
          {tab === 'parameters' && (
            <dl className="divide-y divide-line">
              {Object.entries(spec.params.properties).map(([key, field]) => (
                <div key={key} className="grid gap-1 py-3 first:pt-0 @min-[30rem]:grid-cols-[minmax(9rem,26%)_1fr] @min-[30rem]:gap-4">
                  <dt className="break-all font-mono text-sm">{key}{(spec.params.required as string[]).includes(key) && <span className="text-accent"> *</span>}</dt>
                  <dd className="min-w-0 break-words leading-relaxed text-muted"><span className="font-mono text-sm">{field.type}</span> · {field.description}</dd>
                </div>
              ))}
            </dl>
          )}
          {tab === 'settings' && <>
            <Field label={label('options')}>
              <Textarea mono rows={6} disabled={testing || !!old?.detached} value={raw} invalid={!!problem}
                onChange={e => { setEdits({ ...edits, [id]: e.target.value }); setResult('') }} />
            </Field>
            {'workspace' in spec.params.properties && <p className="text-sm leading-relaxed text-muted">{label('optionsHint')} <code>{'{"fixed":{"workspace":"app"}}'}</code></p>}
            {short && <DialogPreview>{short}</DialogPreview>}
          </>}
          {tab === 'source' && <DialogPreview>{definition}</DialogPreview>}
          {tab === 'compare' && <DialogComparison left={label('current')} right={label('builtin')} before={old?.text ?? short} after={detached(id)} />}
          {tab === 'test' && <>
            <p className="leading-relaxed text-muted">{label('mockHint')}</p>
            <div className="grid gap-4 @min-[36rem]:grid-cols-2">
              <Field label={label('arguments')}><Textarea mono disabled={testing} value={args} onChange={e => { setArgs(e.target.value); setResult('') }} /></Field>
              <Field label={label('response')}><Textarea mono disabled={testing} value={mock} onChange={e => { setMock(e.target.value); setResult('') }} /></Field>
            </div>
            <Button loading={testing} disabled={testing || !!problem || !compatible} onClick={() => void runTest()}>{label('run')}</Button>
            {result && <DialogPreview status>{result}</DialogPreview>}
          </>}
          {problem && <Banner>{problem}</Banner>}
        </section>
      )}
    </Modal>
  )
}
