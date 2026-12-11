// Agents: every configured agent and spawn profile on one dense list,
// filterable by project. Rows open the builder; chat and delete are one click away.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileCode2, FlaskConical, FolderKanban, Pencil, Plus, RotateCw, Trash2 } from 'lucide-react'
import type { AgentRow, StudioProject } from '@/api/types'
import { AsyncView, Button, Chip, Chips, EmptyState, IconButton, Page, Panel, SearchBox, Section, StatusChip, cx } from '@/components/ui'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { pathTail } from '@/lib/format'
import { t } from '@/i18n'
import { projectLoopPath } from '@/nav'
import { useClient } from '@/state/session'
import { useUI } from '@/state/ui'
import { deleteSandclave } from './agentActions'

const GRID = 'grid grid-cols-[minmax(160px,1.1fr)_minmax(120px,1.4fr)_minmax(140px,1fr)_190px_128px] items-center gap-3'

export default function Agents() {
  const client = useClient()
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  const [projectFilter, setProjectFilter] = useState<string>('__all__')
  const { data: rows, error, loading, reload } = useAsync((signal) => client.agents(signal), [client])
  const { data: projects } = useAsync((signal) => client.projects(signal).catch(() => [] as StudioProject[]), [client])
  useScreenActions({ refresh: () => reload() })

  const projectNames = useMemo(() => {
    const set = new Set<string>()
    for (const p of projects ?? []) set.add(p.name)
    for (const r of rows ?? []) {
      if (r.project) set.add(r.project)
    }
    return [...set].sort()
  }, [projects, rows])

  const { agents, spawn } = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const match = (r: AgentRow) => {
      if (projectFilter === '__unassigned__' && r.project) return false
      if (projectFilter !== '__all__' && projectFilter !== '__unassigned__' && r.project !== projectFilter) return false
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
  }, [rows, filter, projectFilter])

  const total = rows?.length ?? 0
  const newAgent = () => useUI.getState().setNewAgent(true)
  const newSpawn = () => {
    const qs = new URLSearchParams({ spawn: 'true' })
    if (projectFilter !== '__all__' && projectFilter !== '__unassigned__') qs.set('project', projectFilter)
    navigate('/new-agent?' + qs.toString())
  }

  const renderRow = (row: AgentRow, isSpawn: boolean) => {
    const caps = row.capabilities ?? []
    const open = () => navigate('/agents/' + encodeURIComponent(row.name) + (isSpawn ? '?spawn=true' : ''))
    const openLoop = () => navigate(projectLoopPath(row.project, row.name, isSpawn, 'loop'))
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
        className={`${GRID} min-w-[680px] cursor-pointer border-b border-line/70 px-3 py-2 last:border-b-0 hover:bg-hover focus-visible:bg-hover`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-base font-medium">{row.name}</span>
            {row.project && <Chip tone="neutral">{row.project}</Chip>}
          </div>
          <div className="truncate text-xs text-muted">{row.model || t('agents.defaultModel')}</div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={openLoop}
            title={row.loop}
            className="truncate font-mono text-sm text-muted hover:text-accent hover:underline"
          >
            {row.loop ? pathTail(row.loop) : t('agents.inMemoryLoop')}
          </button>
          {row.loop_file_count && row.loop_file_count > 1 && (
            <Chip tone="accent">{t('agents.fileCount', { n: row.loop_file_count })}</Chip>
          )}
        </div>
        <div className="min-w-0">
          {caps.length === 0 ? <span className="font-mono text-xs text-faint">{t('agents.deploymentDefaults')}</span> : <Chips items={caps} tone="accent" max={3} />}
        </div>
        <div className="flex flex-wrap items-center gap-1">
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
            <IconButton icon={FlaskConical} label={t('agents.chatWith', { name: row.name })} onClick={() => navigate('/playground?agent=' + encodeURIComponent(row.name))} />
          )}
          <IconButton icon={Pencil} label={t('agents.editWhat', { name: row.name })} onClick={open} />
          <IconButton
            icon={Trash2}
            label={t('agents.deleteWhat', { name: row.name })}
            tone="danger"
            onClick={async () => {
              if (await deleteSandclave(client, row.name, isSpawn)) reload(true)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <Page
      title={t('agents.title')}
      subtitle={t('agents.subtitle')}
      actions={
        <>
          {total > 0 && <span className="font-mono text-xs text-faint">{t('agents.count', { n: total })}</span>}
          <SearchBox value={filter} onChange={setFilter} placeholder={t('agents.filterPlaceholder')} className="w-56" />
          <Button icon={FolderKanban} onClick={() => navigate('/projects')}>
            {t('agents.openProjects')}
          </Button>
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={() => reload()} />
          <Button icon={Plus} onClick={newSpawn}>
            {t('agents.newSpawn')}
          </Button>
          {total > 0 && (
            <Button variant="primary" icon={Plus} onClick={newAgent}>
              {t('agents.newAgent')}
            </Button>
          )}
        </>
      }
    >
      <AsyncView loading={loading} error={error} hasData={!!rows} retry={() => reload()} loadingText={t('agents.loading')}>
        {total === 0 ? (
          <EmptyState
            title={t('agents.emptyTitle')}
            guidance={t('agents.emptyGuidance')}
            actionLabel={t('agents.emptyAction')}
            onAction={newAgent}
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
                    onClick={() => setProjectFilter(pill.id)}
                    className={cx(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      projectFilter === pill.id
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
              filter.trim() === '' && projectFilter === '__all__' ? (
                <EmptyState
                  title={t('agents.emptyTitle')}
                  guidance={t('agents.emptyGuidance')}
                  actionLabel={t('agents.emptyAction')}
                  onAction={newAgent}
                />
              ) : (
                <div className="py-8 text-center text-sm text-muted">{t('agents.noMatch')}</div>
              )
            ) : (
              <>
                {agents.length > 0 && (
                  <Panel flush className="overflow-x-auto">
                    <div className={`${GRID} min-w-[680px] border-b border-line px-3 py-1.5 text-xs font-semibold text-faint`}>
                      <span>{t('agents.colAgent')}</span>
                      <span>{t('agents.colLoop')}</span>
                      <span>{t('agents.colCapabilities')}</span>
                      <span>{t('agents.colState')}</span>
                      <span />
                    </div>
                    {agents.map((row) => renderRow(row, false))}
                  </Panel>
                )}
                {spawn.length > 0 && (
                  <Section title={t('agents.spawnTitle')} subtitle={t('agents.spawnSubtitle')}>
                    <Panel flush className="overflow-x-auto">
                      <div className={`${GRID} min-w-[680px] border-b border-line px-3 py-1.5 text-xs font-semibold text-faint`}>
                        <span>{t('agents.colSpawn')}</span>
                        <span>{t('agents.colLoop')}</span>
                        <span>{t('agents.colCapabilities')}</span>
                        <span>{t('agents.colState')}</span>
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
    </Page>
  )
}
