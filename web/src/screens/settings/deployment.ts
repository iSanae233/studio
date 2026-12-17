import { parse, stringify } from 'yaml'
import type { AgentDetail, ValidateRequest } from '@/api/types'
import { t } from '@/i18n'

export function cloudOrigin(raw: string) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(t('workspace.https'))
  }
  return url.origin
}

// Use an explicit allowlist. Never spread a local agent response (paths, test
// fixtures, runtime state) into an outbound request.
export function deployment(detail: AgentDetail, name: string, model: string): ValidateRequest {
  const config = parse(detail.agent_yaml)
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(t('workspace.invalidAgent'))
  config.loop = './' + name + '.ts'
  if (config.instructions) {
    if (!detail.instructions) throw new Error(t('workspace.missingInstructions'))
    delete config.instructions
  }
  if (model) config.model = model
  return {
    name, agent_yaml: stringify(config), spawn: detail.spawn,
    instructions: detail.instructions, loop: detail.loop,
    loop_entry: detail.loop_entry, loop_files: detail.loop_files,
  }
}
