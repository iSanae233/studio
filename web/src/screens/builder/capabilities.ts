import { hasMessage, t } from '@/i18n'
import { toggleCheck } from './model'

export type CapabilityGroupId = 'core' | 'storage' | 'network' | 'compute' | 'coordination' | 'other'

export interface CapabilityGroup {
  id: CapabilityGroupId
  items: string[]
}

export const CAPABILITY_GROUPS: ReadonlyArray<{ id: Exclude<CapabilityGroupId, 'other'>; items: readonly string[] }> = [
  { id: 'core', items: ['llm.chat', 'tools'] },
  { id: 'storage', items: ['memory', 'session.state', 'files'] },
  { id: 'network', items: ['net.http', 'net.search', 'net.browser', 'net.mail', 'os.env'] },
  { id: 'compute', items: ['shell.exec', 'net.ssh'] },
  { id: 'coordination', items: ['scheduler', 'agent.send', 'agent.request', 'agent.spawn', 'channel.push', 'users'] },
]

export const ELEVATED_CAPABILITIES = new Set(['shell.exec', 'net.ssh', 'files', 'channel.push', 'os.env'])

export function isElevatedCapability(name: string): boolean {
  return ELEVATED_CAPABILITIES.has(name)
}

/**
 * Partitions capability labels into functional groups in canonical order,
 * omitting empty groups and placing any unknown/custom capabilities in `other`.
 */
export function groupCapabilities(labels: readonly string[]): CapabilityGroup[] {
  const available = new Set(labels)
  const matched = new Set<string>()
  const groups: CapabilityGroup[] = []

  for (const def of CAPABILITY_GROUPS) {
    const items: string[] = []
    for (const cap of def.items) {
      if (available.has(cap) && !matched.has(cap)) {
        items.push(cap)
        matched.add(cap)
      }
    }
    if (items.length > 0) groups.push({ id: def.id, items })
  }

  const other: string[] = []
  for (const cap of labels) {
    if (!matched.has(cap)) {
      other.push(cap)
      matched.add(cap)
    }
  }
  if (other.length > 0) groups.push({ id: 'other', items: other })

  return groups
}

/**
 * Returns the active capabilities shown in the picker: explicit selections if
 * non-empty, otherwise the deployment defaults present in `labels`.
 */
export function effectiveSelectedCapabilities(
  labels: readonly string[],
  selected: readonly string[],
  defaults: readonly string[],
): string[] {
  if (selected.length > 0) return [...selected]
  const defSet = new Set(defaults)
  return labels.filter((l) => defSet.has(l))
}

/**
 * Toggles one capability. When the agent currently inherits deployment defaults
 * (`selected` is empty), seeds from those defaults first so opting into a
 * capability adds to defaults instead of stripping them.
 */
export function toggleCapability(
  allLabels: string[],
  selected: string[],
  defaults: readonly string[],
  label: string,
  checked: boolean,
): string[] {
  const base = selected.length > 0 ? selected : effectiveSelectedCapabilities(allLabels, selected, defaults)
  return toggleCheck(allLabels, base, label, checked)
}

/** Enables or clears all capabilities in a group, seeding from defaults if empty. */
export function toggleCapabilityGroup(
  allLabels: string[],
  selected: string[],
  defaults: readonly string[],
  groupItems: readonly string[],
  enableAll: boolean,
): string[] {
  const base = selected.length > 0 ? selected : effectiveSelectedCapabilities(allLabels, selected, defaults)
  const next = new Set(base)
  for (const item of groupItems) {
    if (enableAll) next.add(item)
    else next.delete(item)
  }
  return allLabels.filter((l) => next.has(l))
}

export function capabilityHint(name: string): string | undefined {
  const key = 'builder.capHint.' + name
  return hasMessage(key) ? t(key) : undefined
}
