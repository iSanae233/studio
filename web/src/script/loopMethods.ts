import type { standardLoopsDescriptor } from './standardLoops.generated'

type Method = typeof standardLoopsDescriptor.methods[number]

// Only unconditional host requirements belong here. Handlers and their
// tool selections are checked separately at the call site.
const requirements = new Map<Method, readonly string[]>([
  ['chat', ['llm.chat']], ['turn', ['llm.chat']],
  ['assistant', ['llm.chat', 'memory']], ['respond', ['llm.chat', 'memory']],
  ['context', ['memory']], ['history', ['memory']], ['remember', ['memory']], ['recall', ['memory']],
  ['agent', ['llm.chat']], ['execute', ['llm.chat']], ['plan', ['llm.chat']],
  ['evaluate', ['llm.chat']], ['review', ['llm.chat']], ['retry', ['llm.chat']],
  ['delegate', ['agent.request']], ['schedule', ['session.state']],
])

export function loopCapabilities(method: string): readonly string[] {
  return requirements.get(method as Method) ?? []
}
