import type { Catalog, Template } from '@/api/types'
import { standardLoopsDigest } from '@/script/standardLoops.generated'
import { standardToolsDigest } from '@/script/standardTools.generated'

export const PERSONAL_ASSISTANT = 'personal-assistant-v1'

// Only preselect profiles supplied by desktop setup or sandclave init.
export function starterShell(catalog: Catalog) {
  return ['studio', 'local'].find(name => catalog.shell_profiles?.includes(name))
}

export function preferredTemplate(catalog: Catalog): Template | undefined {
  if (catalog.prelude_version !== 2 || catalog.standard_loops_digest !== standardLoopsDigest) return
  const personal = catalog.templates?.find(t => t.name === PERSONAL_ASSISTANT)
  if (personal && catalog.standard_tools_digest === standardToolsDigest && starterShell(catalog) &&
      personal.capabilities?.every(cap => catalog.capabilities?.includes(cap))) return personal
  return catalog.templates?.find(t => t.name === 'standard-chat-v1')
}
