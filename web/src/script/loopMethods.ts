import { standardLoopsDescriptor } from './standardLoops.generated'

// Only unconditional requirements. Handler and tool calls are checked separately.
const requirements = new Map<string, readonly string[]>(Object.entries(standardLoopsDescriptor.requirements))

export function loopCapabilities(method: string): readonly string[] {
  return requirements.get(method) ?? []
}
