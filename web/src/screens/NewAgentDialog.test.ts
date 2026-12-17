import { afterEach, describe, expect, it } from 'vitest'
import { standardLoopsDigest } from '@/script/standardLoops.generated'
import { standardToolsDigest } from '@/script/standardTools.generated'
import { preferredTemplate } from './projects/templates'
import { newAgentDraft } from './projects/model'
import type { Catalog, Template } from '@/api/types'
import { useI18n } from '@/i18n'
import { REMOVED_TEMPLATES, newAgentPath, templateDescription, templateTitle, visibleTemplates } from './NewAgentDialog'

function tplOf(name: string, title = name, description = 'Runtime fallback description'): Template {
  return {
    name,
    title,
    description,
    loop: '// af-prelude-version: 2\nfunction loop() {}\n',
  }
}

describe('NewAgentDialog template filtering and i18n', () => {
  afterEach(() => {
    useI18n.getState().setLang('en')
  })

  it('hides retired legacy templates even when an older runtime reports them', () => {
    const legacyNames = [...REMOVED_TEMPLATES]
    const currentNames = ['qq-group-bot-fts', 'qq-group-bot-vec', 'telegram-group-bot-fts', 'telegram-group-bot-vec']
    const mixed = [...legacyNames, ...currentNames].map((n) => tplOf(n))
    expect(visibleTemplates(mixed).map((t) => t.name)).toEqual(currentNames)
    expect(visibleTemplates(null)).toEqual([])
  })

  it('translates template titles and descriptions in en and zh-Hans', () => {
    const names = [
      'personal-assistant-v1',
      'qq-group-bot-fts',
      'qq-group-bot-vec',
      'telegram-group-bot-fts',
      'telegram-group-bot-vec',
      'qq-group-bot',
      'telegram-group-bot',
    ]

    for (const name of names) {
      const tpl = tplOf(name, 'RAW TITLE', 'RAW DESCRIPTION')
      useI18n.getState().setLang('en')
      const enTitle = templateTitle(tpl)
      const enDesc = templateDescription(tpl)
      expect(enTitle).not.toBe('RAW TITLE')
      expect(enDesc).not.toBe('RAW DESCRIPTION')

      useI18n.getState().setLang('zh-Hans')
      const hansTitle = templateTitle(tpl)
      const hansDesc = templateDescription(tpl)
      expect(hansTitle).not.toBe('RAW TITLE')
      expect(hansTitle).not.toBe(enTitle)
      expect(hansDesc).not.toBe('RAW DESCRIPTION')
      expect(hansDesc).not.toBe(enDesc)
    }
  })

  it('falls back to runtime title and description for unknown template names', () => {
    useI18n.getState().setLang('zh-Hans')
    const unknown = tplOf('custom-starter', 'Custom Starter', 'Custom starter description')
    expect(templateTitle(unknown)).toBe('Custom Starter')
    expect(templateDescription(unknown)).toBe('Custom starter description')
  })

  it('builds /new-agent paths with optional template and project', () => {
    expect(newAgentPath()).toBe('/new-agent')
    expect(newAgentPath('qq-group-bot-fts')).toBe('/new-agent?template=qq-group-bot-fts')
    expect(newAgentPath(undefined, 'team')).toBe('/new-agent?project=team')
    expect(newAgentPath('qq-group-bot-fts', 'team')).toBe('/new-agent?template=qq-group-bot-fts&project=team')
  })
})

describe('default agent draft', () => {
  const chat = tplOf('standard-chat-v1')
  const personal = {
    ...tplOf('personal-assistant-v1'), memory: 'conversational',
    capabilities: ['llm.chat', 'tools', 'memory', 'files', 'shell.exec', 'net.http'],
    instructions: 'Save preferences.',
  }
  const catalog: Catalog = {
    models: [], tools: [], default_capabilities: [], capabilities: personal.capabilities,
    memory_profiles: ['conversational'], safety_profiles: [], prompt_keys: [],
    prelude_version: 2, standard_tools_digest: standardToolsDigest, standard_loops_digest: standardLoopsDigest,
    shell_profiles: ['studio'], templates: [chat, personal],
  }

  it.each(['studio', 'local'])('selects the personal assistant with the %s profile', profile => {
    const runtime = { ...catalog, shell_profiles: [profile] }
    expect(preferredTemplate(runtime)).toBe(personal)
    const draft = newAgentDraft(runtime, personal, 'team', false)
    expect(draft.form).toMatchObject({ project: 'team', memory: 'conversational', shell: profile, capabilities: personal.capabilities })
    expect(draft.instructions).toBe(personal.instructions)
    expect(draft.loop).toBe(personal.loop)
    expect(newAgentDraft(runtime, chat, '', false).form.shell).toBe('')
    expect(newAgentDraft(runtime, null, '', true).form.shell).toBe('')
  })

  it('keeps basic chat available without selecting an unknown shell or unsupported tools', () => {
    expect(preferredTemplate({ ...catalog, templates: [chat] })).toBe(chat)
    expect(preferredTemplate({ ...catalog, standard_tools_digest: 'old' })).toBe(chat)
    expect(preferredTemplate({ ...catalog, capabilities: ['llm.chat'] })).toBe(chat)
    const custom = { ...catalog, shell_profiles: ['custom'] }
    expect(preferredTemplate(custom)).toBe(chat)
    expect(newAgentDraft(custom, personal, '', false).form.shell).toBe('')
    expect(preferredTemplate({ ...catalog, prelude_version: 1 })).toBeUndefined()
  })
})
