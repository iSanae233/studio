// New agent: start from a template or a blank definition.
// Everything can be edited in Projects afterwards.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { preferredTemplate } from './projects/templates'
import type { Catalog, Template } from '@/api/types'
import { Button, Chip, Modal } from '@/components/ui'
import { useCatalog } from '@/state/session'
import { useUI } from '@/state/ui'
import { hasMessage, t } from '@/i18n'

export const REMOVED_TEMPLATES = new Set([
  'echo',
  'llm-chat',
  'tool-loop',
  'stateless',
  'group-chat',
  'rag',
  'single-turn-api',
  'openai-passthrough',
])

export function visibleTemplates(templates: readonly Template[] | null | undefined): Template[] {
  return (templates ?? []).filter((tpl) => !REMOVED_TEMPLATES.has(tpl.name))
}

export function templateTitle(tpl: Pick<Template, 'name' | 'title'>): string {
  const key = 'agents.template.' + tpl.name + '.title'
  return hasMessage(key) ? t(key) : tpl.title
}

export function templateDescription(tpl: Pick<Template, 'name' | 'description'>): string {
  const key = 'agents.template.' + tpl.name + '.description'
  return hasMessage(key) ? t(key) : tpl.description
}

/** The focused Projects route for a new agent, optionally seeded from a template and/or project. */
export function newAgentPath(template?: string, project?: string): string {
  const qs = new URLSearchParams()
  if (template) qs.set('template', template)
  if (project) qs.set('project', project)
  const str = qs.toString()
  return str ? '/new-agent?' + str : '/new-agent'
}

export function NewAgentDialog() {
  const open = useUI((s) => s.newAgentOpen)
  const project = useUI((s) => s.newAgentProject)
  const setOpen = useUI((s) => s.setNewAgent)
  const catalog = useCatalog()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const close = () => { setSearch(''); setOpen(false) }
  const query = search.toLowerCase().trim()
  const preferred = preferredTemplate(catalog)
  const templates = visibleTemplates(catalog.templates).filter(tpl =>
    [tpl.name, templateTitle(tpl), templateDescription(tpl), ...(tpl.capabilities ?? [])]
      .join(' ').toLowerCase().includes(query))
  const use = (template: string) => {
    close()
    navigate(newAgentPath(template, project))
  }
  const card = (
    key: string,
    title: string,
    tag: string,
    tone: 'neutral' | 'accent',
    description: string,
    template: string,
  ) => (
    <div key={key} className="flex items-center gap-3 rounded-ctl border border-line bg-surface2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="break-words text-md font-semibold">{title}</span>
          <Chip tone={tone}>{tag}</Chip>
        </div>
        {description && <p className="mt-0.5 text-sm leading-snug text-muted">{description}</p>}
      </div>
      <Button variant="primary" icon={ArrowRight} onClick={() => use(template)}>
        {t('agents.use')}
      </Button>
    </div>
  )
  const templateCard = (tpl: Template) => card(
    `tpl:${tpl.name}`, templateTitle(tpl), tpl === preferred ? t('agents.recommended') : tpl.name,
    'accent', templateDescription(tpl), tpl.name,
  )
  return (
    <Modal
      open={open}
      onClose={close}
      title={t('agents.newTitle')}
      subtitle={t('agents.newSubtitle')}
      width={680}
      footer={<Button onClick={close}>{t('common.cancel')}</Button>}
    >
      <div className="flex flex-col gap-2">
        <input type="search" className="mb-1 rounded-ctl border border-line bg-bg px-3 py-2 text-sm text-text"
          aria-label={t('agents.searchTemplates')} placeholder={t('agents.searchTemplates')}
          value={search} onChange={event => setSearch(event.target.value)} />
        {query && !templates.length && <p role="status">{t('common.noMatches')}</p>}
        {preferred && templates.includes(preferred) && templateCard(preferred)}
        {!query && card('blank', t('agents.blankTitle'), t('agents.blankTag'), 'neutral', t('agents.blankDescription'), 'blank')}
        {templates.filter(tpl => tpl !== preferred).map(templateCard)}
      </div>
    </Modal>
  )
}
