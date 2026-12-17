import { BehaviorSettings } from './BehaviorSettings'
import { behaviors, type BehaviorId } from '@/script/behaviors'
import { DialogPreview } from './DialogPreview'
import { useId, useState } from 'react'
import { AlertTriangle, Code2, Eye, FlaskConical, Plus, Terminal, Trash2 } from 'lucide-react'
import { Button, Chip, Field, Input, Modal, Textarea } from '@/components/ui'
import { t } from '@/i18n'
import type { CompositionAnalysis, CompositionIntent, LoopTarget } from '@/script/composition'
import { standardLoopsDescriptor, standardLoopsLibrarySource } from '@/script/standardLoops.generated'

const inputClass = 'w-full rounded border border-line bg-bg px-2 py-1.5 text-text'
const commandPattern = /^\/[a-zA-Z0-9_-]+$/

interface ComposePanelProps {
  analysis: CompositionAnalysis
  contacts: string
  persistent: boolean
  entry: string
  targetId?: string
  activeFile?: string
  onSelectTarget: (id: string) => void
  onOpenEntry?: () => void
  onAddTools: (targetId?: string) => void
  onPlanIntent: (intent: CompositionIntent) => void
  onTestCommand?: (command: string) => void
  testing?: boolean
  onJumpToConfig?: () => void
  onJumpToSource?: (file: string, line: number) => void
}

export function selectedLoopTarget(analysis: CompositionAnalysis | null, targetId?: string): LoopTarget | undefined {
  const targets = analysis?.targets ?? []
  return targets.find((target) => target.id === targetId) ?? (targets.length === 1 ? targets[0] : undefined)
}

function Limits({
  target, disabled, onPlanIntent, onJump,
}: {
  target: LoopTarget
  disabled: boolean
  onPlanIntent: ComposePanelProps['onPlanIntent']
  onJump: () => void
}) {
  const defaults = standardLoopsDescriptor.defaults
  const bounds = standardLoopsDescriptor.bounds
  const withHistory = target.method === 'assistant' || target.method === 'respond'
  const [history, setHistory] = useState(String(target.history ?? 20))
  const [rounds, setRounds] = useState(String(target.maxToolRounds ?? defaults.maxToolRounds))
  const [calls, setCalls] = useState(String(target.maxToolCalls ?? defaults.maxToolCalls))
  const valid = (value: string, min: number, max: number) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
  const hasComputedOptions = target.dynamicFields.some((field) => !['tools', 'maxToolCalls', 'maxToolRounds'].includes(field))
  const roundsEditable = !hasComputedOptions && !target.dynamicFields.includes('maxToolRounds')
  const callsEditable = !hasComputedOptions && !target.dynamicFields.includes('maxToolCalls')
  const roundsChanged = roundsEditable && Number(rounds) !== (target.maxToolRounds ?? defaults.maxToolRounds)
  const callsChanged = callsEditable && Number(calls) !== (target.maxToolCalls ?? defaults.maxToolCalls)
  const historyChanged = withHistory && !hasComputedOptions && Number(history) !== (target.history ?? 20)
  const validHistory = !historyChanged || valid(history, 1, 100)
  const validRounds = !roundsEditable || valid(rounds, bounds.maxToolRounds.min, bounds.maxToolRounds.max)
  const validCalls = !callsEditable || valid(calls, bounds.maxToolCalls.min, bounds.maxToolCalls.max)
  const field = (label: string, value: string, setValue: (value: string) => void, range: { min: number; max: number }, editable: boolean, isValid: boolean) => editable ? (
    <label className="space-y-1">
      <span className="block text-muted">{label}</span>
      <Input mono
        type="number" value={value} onChange={(event) => setValue(event.target.value)}
        min={range.min} max={range.max} step={1} inputMode="numeric"
        disabled={disabled} aria-invalid={!isValid} invalid={!isValid}
      />
    </label>
  ) : (
    <div className="space-y-1">
      <span className="block text-muted">{label}</span>
      <Button size="sm" onClick={onJump} aria-label={`${label} · ${t('projects.compose.fromCode')}`}>
        {t('projects.compose.fromCode')}
      </Button>
    </div>
  )
  return (
    <section className="space-y-2 border-b border-line py-3">
      <h3 className="font-semibold">{t('projects.compose.limits')}</h3>
      <div className="grid grid-cols-2 gap-2">
        {withHistory && field(t('projects.compose.history'), history, setHistory, { min: 1, max: 100 }, !hasComputedOptions, validHistory)}
        {field(t('projects.compose.maxRounds', bounds.maxToolRounds), rounds, setRounds, bounds.maxToolRounds, roundsEditable, validRounds)}
        {field(t('projects.compose.maxCalls', bounds.maxToolCalls), calls, setCalls, bounds.maxToolCalls, callsEditable, validCalls)}
      </div>
      {(!validHistory || !validRounds || !validCalls) && <p role="status" className="text-warning">{t('projects.compose.invalidLimit')}</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={disabled || !validHistory || !validRounds || !validCalls || (!historyChanged && !roundsChanged && !callsChanged)}
          onClick={() => onPlanIntent({
            kind: 'set-limits', targetId: target.id,
            ...(historyChanged ? { history: Number(history) } : {}),
            ...(roundsChanged ? { maxToolRounds: Number(rounds) } : {}),
            ...(callsChanged ? { maxToolCalls: Number(calls) } : {}),
          })}
        >
          {t('projects.compose.reviewChanges')}
        </Button>
      </div>
    </section>
  )
}

type Command = { command: string; reply: string }

function CommandForm({ current, commands, onCancel, onSubmit }: {
  current?: Command
  commands: Command[]
  onCancel: () => void
  onSubmit: (command: string, reply: string) => void
}) {
  const formId = useId()
  const [command, setCommand] = useState(current?.command ?? (commands.length ? '/' : '/help'))
  const [reply, setReply] = useState(current?.reply ?? '')
  const duplicate = !current && commands.some((item) => item.command === command.trim())
  const valid = !duplicate && commandPattern.test(command.trim()) && reply.trim().length > 0 && reply !== current?.reply
  return (
    <Modal open onClose={onCancel} title={t(current ? 'projects.compose.editReply' : 'projects.compose.addCommand')} width={560}
      footer={<>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button type="submit" form={formId} variant="primary" disabled={!valid}>{t('projects.compose.reviewChanges')}</Button>
      </>}>
      <form id={formId} className="grid gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (valid) onSubmit(command.trim(), reply)
      }}>
        <Field label={t('projects.compose.command')} error={duplicate && t('projects.compose.duplicateCommand')}>
          <Input mono required readOnly={!!current} invalid={duplicate} aria-invalid={duplicate} value={command}
            onChange={event => setCommand(event.target.value)} />
        </Field>
        <Field label={t('projects.compose.commandReply')} hint={t('projects.compose.commandHint')}>
          <Textarea required value={reply} onChange={event => setReply(event.target.value)} />
        </Field>
      </form>
    </Modal>
  )
}

export function ComposePanel({
  analysis, contacts, persistent, entry, activeFile, targetId, onSelectTarget, onOpenEntry, onAddTools, onPlanIntent, onTestCommand, testing, onJumpToConfig, onJumpToSource,
}: ComposePanelProps) {
  const [implOpen, setImplOpen] = useState(false)
  const [commandForm, setCommandForm] = useState<'new' | Command | null>(null)
  const preset = analysis.preset
  const target = selectedLoopTarget(analysis, targetId)
  const withHistory = target?.method === 'assistant' || target?.method === 'respond'
  const task = target?.method === 'agent' || target?.method === 'execute'
  const jump = () => { if (target) onJumpToSource?.(target.file, target.line) }
  const canEditTools = target && analysis.compatibleLoops && target.dynamicFields.every((field) => field === 'history' || field === 'maxToolRounds' || field === 'maxToolCalls')
  const offered = new Set(target?.tools ?? [])
  const toolRows = new Map(analysis.registrations.tools.map((tool) => [tool.name, tool]))
  const registered = new Set(analysis.registrations.declaredNames)
  const [allTools, setAllTools] = useState(false)
  const toolNames = [...new Set([...offered, ...registered])]
  const showTargetChoice = analysis.targets.length > 1
  const incompatible = analysis.issues.some(issue => issue.code === 'incompatible-loops' || issue.code === 'incompatible-tools')
  const issues = analysis.issues.filter(issue => !['dynamic-option', 'registered-not-in-chat', 'incompatible-loops', 'incompatible-tools'].includes(issue.code))

  const missing = new Map<string, string[]>()
  for (const issue of issues) {
    if (issue.code === 'missing-capability' && issue.capability && issue.toolName) {
      const tools = missing.get(issue.capability) ?? []
      tools.push(issue.toolName)
      missing.set(issue.capability, tools)
    }
  }
  const simple = target?.canAddCommand && !showTargetChoice
  const canCustomize = target?.canExpand && target.canAddCommand
  const codeActions = target && (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" icon={Code2} onClick={jump} disabled={!onJumpToSource}>
        {t('projects.compose.sourceLocation', { file: target.file, line: target.line })}
      </Button>
      <Button size="sm" icon={Eye} onClick={() => setImplOpen(true)}>{t('projects.compose.viewImpl')}</Button>
      {target.canExpand && (
        <Button size="sm" onClick={() => onPlanIntent({ kind: 'expand-chat', targetId: target.id })}>
          {t(withHistory || task ? 'projects.compose.expandLoop' : 'projects.compose.expandChat')}
        </Button>
      )}
    </div>
  )
  return (
    <div className="p-4 text-sm">
      {incompatible && (
        <div role="alert" className="mb-3 flex items-start gap-2 rounded border border-line bg-bg p-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium">{t(analysis.compatibleTools ? 'projects.compose.loopMismatch'
              : analysis.compatibleLoops ? 'projects.compose.toolMismatch' : 'projects.compose.bothMismatch')}</p>
            <p className="mt-1 text-xs text-muted">{t('projects.compose.matchVersions')}</p>
          </div>
        </div>
      )}
      {issues.length > 0 && (
        <section className="space-y-1.5 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{t('projects.compose.issues')}</h3>
            {onJumpToConfig && <Button size="sm" onClick={onJumpToConfig}>{t('projects.compose.openConfig')}</Button>}
          </div>
          {[...missing].map(([capability, names]) => names.length > 1 && (
            <details key={capability} className="rounded border border-line bg-bg px-2.5 py-1.5">
              <summary className="cursor-pointer text-warning">{t('projects.compose.missingCapability', { capability, n: names.length })}</summary>
              <p className="mt-1 break-words font-mono text-xs text-muted">{names.join(', ')}</p>
            </details>
          ))}
          {issues.map((issue, idx) => {
            if (issue.code === 'missing-capability' && issue.toolName && issue.capability && (missing.get(issue.capability)?.length ?? 0) > 1) return null
            return (
              <div key={idx} className="flex items-start gap-2 rounded border border-line bg-bg px-2.5 py-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span className="text-muted">{issue.code === 'missing-memory' ? t('projects.compose.memoryRequired') : issue.message}</span>
              </div>
            )
          })}
        </section>
      )}

      {activeFile && activeFile !== entry && onOpenEntry && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded border border-line bg-surface2 px-2.5 py-2">
          <span className="truncate font-mono text-muted">{entry}</span>
          <Button size="sm" onClick={onOpenEntry}>{t('projects.compose.openEntry')}</Button>
        </div>
      )}

      <section className="space-y-2 border-b border-line pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('projects.compose.behavior')}</h3>
          {!preset && !target?.canExpand && (!showTargetChoice || target) && <Chip tone={target ? 'accent' : 'neutral'}>
            {t(withHistory ? 'agents.template.standard-assistant-v1.title' : task ? 'agents.template.standard-agent-v1.title' : target?.method === 'chat' ? 'projects.compose.modeChat' : target ? 'projects.compose.modeTurn' : 'projects.compose.modeCustom')}
          </Chip>}
        </div>
        {(preset || target?.canExpand) && (
          <select aria-label={t('projects.compose.behavior')} className={inputClass} disabled={!analysis.compatibleLoops}
            value={preset?.behavior.id ?? target?.method}
            onChange={e => onPlanIntent({ kind: 'set-behavior', behavior: e.target.value as BehaviorId, targetId: preset ? undefined : target?.id })}>
            {behaviors.map(({ id }) =>
              <option key={id} value={id}>{t('agents.template.standard-' + id + '-v1.title')}</option>)}
          </select>
        )}
        {preset && <>
          <p className="leading-relaxed text-muted">{t('agents.template.standard-' + preset.behavior.id + '-v1.description')}</p>
          <BehaviorSettings key={JSON.stringify([preset.behavior.id, preset.settings])} call={preset} contacts={contacts} persistent={persistent} disabled={!analysis.compatibleLoops}
            onReview={settings => onPlanIntent({ kind: 'set-behavior', behavior: preset.behavior.id, settings })} />
          <div className="flex flex-wrap gap-2">
            {onJumpToConfig && <Button size="sm" onClick={onJumpToConfig}>{t('projects.compose.openConfig')}</Button>}
            <Button size="sm" icon={Eye} onClick={() => setImplOpen(true)}>{t('projects.compose.viewImpl')}</Button>
          </div>
        </>}
        {target && <p className="leading-relaxed text-muted">{t(
          withHistory ? 'agents.template.standard-assistant-v1.description' :
          task ? 'agents.template.standard-agent-v1.description' :
          target.method === 'chat' ? 'projects.compose.chatHelp' :
          target.commands?.length ? (target.canAddCommand ? 'projects.compose.commandHelp' : 'projects.compose.mixedHelp') :
          target.canAddCommand ? 'projects.compose.handlerHelp' : 'projects.compose.turnHelp',
        )}</p>}
        {showTargetChoice && (
          <label className="block space-y-1">
            <span className="block text-muted">{t('projects.compose.selectTarget')}</span>
            <select value={target?.id ?? ''} onChange={(event) => onSelectTarget(event.target.value)} className={inputClass}>
              <option value="">{t('projects.compose.pickTarget')}</option>
              {analysis.targets.map((call) => {
                const sameLine = analysis.targets.filter((c) => c.file === call.file && c.line === call.line && c.method === call.method)
                const ordinal = sameLine.length > 1 ? ` (#${sameLine.indexOf(call) + 1})` : ''
                return <option key={call.id} value={call.id}>{`${call.binding}.${call.method}() · ${call.file}:${call.line}${ordinal}`}</option>
              })}
            </select>
          </label>
        )}
        {!preset && !target && <p className="text-muted">{t(showTargetChoice ? 'projects.compose.pickTargetHint' : 'projects.compose.modeCustomHint')}</p>}
        {target && (
          <div className="flex flex-wrap gap-1.5">
            {target.canAddCommand && standardLoopsDescriptor.methods.includes('onText') && (
              <Button size="sm" icon={Terminal} onClick={() => setCommandForm('new')}>
                {t('projects.compose.addCommand')}
              </Button>
            )}
            {canCustomize && (
              <Button size="sm" icon={Code2} onClick={() => onPlanIntent({ kind: 'customize-reply', targetId: target.id })}>
                {t('projects.compose.customizeReply')}
              </Button>
            )}
            {simple ? (
              <details className="self-center text-muted">
                <summary className="cursor-pointer px-2 py-1 hover:text-text">{t('projects.compose.codeActions')}</summary>
                <div className="mt-2">{codeActions}</div>
              </details>
            ) : codeActions}
          </div>
        )}
        {target?.commands?.map((item) => (
          <div key={item.command} className="flex flex-wrap items-center gap-2 rounded border border-line bg-bg px-2.5 py-1.5">
            <code className="max-w-[35%] truncate">{item.command}</code>
            <span className="min-w-16 flex-1 truncate text-muted" title={item.reply}>{item.reply}</span>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {onTestCommand && !showTargetChoice && <Button size="sm" icon={FlaskConical} disabled={testing}
                aria-label={t('projects.compose.testCommand', item)} onClick={() => onTestCommand(item.command)}>
                {t('projects.compose.test')}
              </Button>}
              {analysis.compatibleLoops && standardLoopsDescriptor.methods.includes('onText') && <>
                <Button size="sm" onClick={() => setCommandForm(item)}>{t('projects.compose.editReply')}</Button>
                <Button size="sm" icon={Trash2} aria-label={t('projects.compose.removeCommand', item)}
                  onClick={() => onPlanIntent({ kind: 'remove-command', targetId: target.id, command: item.command })} />
              </>}
            </div>
          </div>
        ))}
      </section>

      {(!preset || target || toolNames.length > 0) && <section className="space-y-2 border-b border-line py-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{t('projects.compose.tools')}</h3>
          <Button size="sm" icon={Plus} disabled={!analysis.compatibleTools || (analysis.targets.length > 0 && !canEditTools)}
            onClick={() => onAddTools(target?.id)}
          >{t('projects.compose.addTool')}</Button>
        </div>
        {target && !canEditTools && <p className="text-muted">{t('projects.compose.toolsFromCode')}</p>}
        {toolNames.length === 0 && <p className="text-muted">{t('projects.compose.noTools')}</p>}
        {(allTools ? toolNames : toolNames.slice(0, 5)).map((name) => {
          const tool = toolRows.get(name)
          return (
            <div key={name} className="flex items-center justify-between gap-2 rounded border border-line bg-bg px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="break-all font-mono">{tool?.id ?? name}</span>
                  {tool && <Chip tone={tool.effect === 'read' ? 'neutral' : 'warning'}>{tool.effect}</Chip>}
                </div>
                {target && canEditTools && registered.has(name) && !offered.has(name) && <p className="text-muted">{t('projects.compose.registeredNotOffered')}</p>}
              </div>
              {target && canEditTools && (offered.has(name) ? (
                <Button size="sm" icon={Trash2} aria-label={t('projects.compose.removeFromChat')}
                  onClick={() => onPlanIntent({ kind: 'remove-from-chat', toolName: name, targetId: target.id })} />
              ) : (
                <Button size="sm" onClick={() => onPlanIntent({ kind: 'set-chat-tools', tools: [...offered, name], targetId: target.id })}>
                  {t('projects.compose.offerInChat')}
                </Button>
              ))}
            </div>
          )
        })}
        {toolNames.length > 5 && <Button size="sm" aria-expanded={allTools} onClick={() => setAllTools(!allTools)}>
          {allTools ? t('projects.compose.fewerTools') : t('projects.compose.allTools', { n: toolNames.length })}
        </Button>}
      </section>}

      {target && (withHistory || toolNames.length > 0 || target.maxToolCalls !== undefined || target.maxToolRounds !== undefined || target.dynamicFields.length > 0) && <Limits key={JSON.stringify([target.id, target.history, target.maxToolRounds, target.maxToolCalls, target.dynamicFields])}
        target={target} disabled={!analysis.compatibleLoops} onPlanIntent={onPlanIntent} onJump={jump} />}

      {target && commandForm && (
        <CommandForm key={target.id} current={commandForm === 'new' ? undefined : commandForm}
          commands={target.commands ?? []} onCancel={() => setCommandForm(null)} onSubmit={(command, reply) => {
          setCommandForm(null)
          onPlanIntent({ kind: commandForm === 'new' ? 'add-command' : 'edit-command', targetId: target.id, command, reply })
        }} />
      )}
      <Modal open={implOpen} onClose={() => setImplOpen(false)} title={t('projects.compose.implTitle')} width={1040}>
        <DialogPreview>{standardLoopsLibrarySource}</DialogPreview>
      </Modal>
    </div>
  )
}
