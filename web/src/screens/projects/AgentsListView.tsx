import { useMemo, useState } from 'react'
import { FileCode2, FlaskConical, Pencil, Plus, Trash2 } from 'lucide-react'
import type { AgentRow, StudioProject } from '@/api/types'
import { AsyncView, Button, Chip, Chips, EmptyState, IconButton, Panel, SearchBox, Section, StatusChip, cx } from '@/components/ui'
import { t } from '@/i18n'
import { pathTail } from '@/lib/format'

const GRID = 'grid grid-cols-[minmax(10.5rem,1.1fr)_minmax(8rem,1.4fr)_minmax(9rem,1fr)_minmax(12rem,1fr)_8.25rem] items-center gap-3'

export function AgentsListView({
  rows,
  loading,
  error,
  projects,
  selectedProject,
  onSelectProject,
  onRetry,
  onEditLoop,
  onChat,
  onOpenBuilder,
  onDeleteAgent,
  onNewAgent,
  onNewSpawn,
}: {
  rows: AgentRow[] | null
  loading: boolean
  error: unknown
  projects: StudioProject[]
  selectedProject: string
  onSelectProject: (project: string) => void
  onRetry: () => void
  onEditLoop: (row: AgentRow, isSpawn: boolean) => void
  onChat: (name: string) => void
  onOpenBuilder: (name: string, isSpawn: boolean) => void
  onDeleteAgent: (name: string, isSpawn: boolean) => Promise<void>
  onNewAgent: () => void
  onNewSpawn: () => void
}) {
  const [filter, setFilter] = useState('')

  const projectNames = useMemo(() => {
    const set = new Set<string>()
    for (const p of projects) set.add(p.name)
    for (const r of rows ?? []) {
      if (r.project) set.add(r.project)
    }
    return [...set].sort()
  }, [projects, rows])

  const { agents, spawn } = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const match = (r: AgentRow) => {
      if (selectedProject === '__unassigned__' && r.project) return false
      if (selectedProject !== '__all__' && selectedProject !== '__unassigned__' && r.project !== selectedProject) return false
      return (
        q === '' ||
        r.name.toLowerCase().includes(q) ||
        (r.model ?? '').toLowerCase().includes(q) ||
        (r.project ?? '').toLowerCase().includes(q) ||
        (r.capabilities ?? []).join(' ').toLowerCase().includes(q)
      )
    }
    const all = (rows ?? []).filter(match)
    return { agents: all.filter((r) => !r.spawn), spawn: all.filter((r) => r.spawn) }
  }, [rows, filter, selectedProject])

  const total = rows?.length ?? 0

  const renderRow = (row: AgentRow, isSpawn: boolean) => {
    const caps = row.capabilities ?? []
    const open = () => onOpenBuilder(row.name, isSpawn)
    const openLoop = () => onEditLoop(row, isSpawn)
    return (
      <div
        key={(isSpawn ? 'spawn:' : 'agent:') + row.name}
        role="button"
        tabIndex={0}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            open()
          }
        }}
        className={`${GRID} min-w-[50rem] cursor-pointer border-b border-line/70 px-3 py-2 last:border-b-0 hover:bg-hover focus-visible:bg-hover`}
      >
        <div className="min-w-0 overflow-hidden">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-base font-medium">{row.name}</span>
            {row.project && <Chip tone="neutral" className="shrink">{row.project}</Chip>}
          </div>
          <div className="truncate text-xs text-muted">{row.model || t('agents.defaultModel')}</div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={openLoop}
            title={row.loop}
            className="min-w-0 truncate font-mono text-sm text-muted hover:text-accent hover:underline"
          >
            {row.loop ? pathTail(row.loop) : t('agents.inMemoryLoop')}
          </button>
          {row.loop_file_count && row.loop_file_count > 1 && (
            <Chip tone="accent">{t('agents.fileCount', { n: row.loop_file_count })}</Chip>
          )}
        </div>
        <div className="min-w-0 overflow-hidden">
          {caps.length === 0 ? <span className="block truncate font-mono text-xs text-faint">{t('agents.deploymentDefaults')}</span> : <Chips items={caps} tone="accent" max={3} />}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1 overflow-hidden">
          {row.persisted ? <StatusChip tone="success">{t('agents.persisted')}</StatusChip> : <StatusChip tone="warning">{t('agents.runtimeOnly')}</StatusChip>}
          {row.sessions > 0 && (
            <StatusChip tone="accent" pulse>
              {t('agents.liveSessions', { n: row.sessions })}
            </StatusChip>
          )}
          {!isSpawn && row.persistent && <Chip tone="success">{t('agents.daemon')}</Chip>}
        </div>
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <IconButton icon={FileCode2} label={t('agents.editLoop', { name: row.name })} onClick={openLoop} />
          {!isSpawn && (
            <IconButton icon={FlaskConical} label={t('agents.chatWith', { name: row.name })} onClick={() => onChat(row.name)} />
          )}
          <IconButton icon={Pencil} label={t('agents.editWhat', { name: row.name })} onClick={open} />
          <IconButton
            icon={Trash2}
            label={t('agents.deleteWhat', { name: row.name })}
            tone="danger"
            onClick={() => void onDeleteAgent(row.name, isSpawn)}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-bg px-5 py-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {total > 0 && <span className="font-mono text-xs text-faint">{t('agents.count', { n: total })}</span>}
        <SearchBox value={filter} onChange={setFilter} placeholder={t('agents.filterPlaceholder')} className="w-56" />
        <div className="flex-1" />
        <Button size="sm" icon={Plus} onClick={onNewSpawn}>
          {t('agents.newSpawn')}
        </Button>
        {total > 0 && (
          <Button size="sm" variant="primary" icon={Plus} onClick={onNewAgent}>
            {t('agents.newAgent')}
          </Button>
        )}
      </div>

      <AsyncView loading={loading} error={error} hasData={!!rows} retry={onRetry} loadingText={t('agents.loading')}>
        {total === 0 ? (
          <EmptyState
            title={t('agents.emptyTitle')}
            guidance={t('agents.emptyGuidance')}
            actionLabel={t('agents.emptyAction')}
            onAction={onNewAgent}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {projectNames.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-faint">{t('agents.projectFilter')}</span>
                {[
                  { id: '__all__', label: t('agents.projectAll') },
                  ...projectNames.map((p) => ({ id: p, label: p })),
                  { id: '__unassigned__', label: t('agents.projectUnassigned') },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => onSelectProject(pill.id)}
                    className={cx(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      selectedProject === pill.id
                        ? 'bg-accent text-white'
                        : 'bg-surface text-muted hover:bg-hover hover:text-text',
                    )}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            )}

            {agents.length === 0 && spawn.length === 0 ? (
              filter.trim() === '' && selectedProject === '__all__' ? (
                <EmptyState
                  title={t('agents.emptyTitle')}
                  guidance={t('agents.emptyGuidance')}
                  actionLabel={t('agents.emptyAction')}
                  onAction={onNewAgent}
                />
              ) : (
                <div className="py-8 text-center text-sm text-muted">{t('agents.noMatch')}</div>
              )
            ) : (
              <>
                {agents.length > 0 && (
                  <Panel flush className="overflow-x-auto">
                    <div className={`${GRID} min-w-[50rem] border-b border-line px-3 py-1.5 text-xs font-semibold text-faint`}>
                      <span className="truncate">{t('agents.colAgent')}</span>
                      <span className="truncate">{t('agents.colLoop')}</span>
                      <span className="truncate">{t('agents.colCapabilities')}</span>
                      <span className="truncate">{t('agents.colState')}</span>
                      <span />
                    </div>
                    {agents.map((row) => renderRow(row, false))}
                  </Panel>
                )}
                {spawn.length > 0 && (
                  <Section title={t('agents.spawnTitle')} subtitle={t('agents.spawnSubtitle')}>
                    <Panel flush className="overflow-x-auto">
                      <div className={`${GRID} min-w-[50rem] border-b border-line px-3 py-1.5 text-xs font-semibold text-faint`}>
                        <span className="truncate">{t('agents.colSpawn')}</span>
                        <span className="truncate">{t('agents.colLoop')}</span>
                        <span className="truncate">{t('agents.colCapabilities')}</span>
                        <span className="truncate">{t('agents.colState')}</span>
                        <span />
                      </div>
                      {spawn.map((row) => renderRow(row, true))}
                    </Panel>
                  </Section>
                )}
              </>
            )}
          </div>
        )}
      </AsyncView>
    </div>
  )
}
