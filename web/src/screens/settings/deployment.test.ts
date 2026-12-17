import { expect, it } from 'vitest'
import { parse } from 'yaml'
import type { AgentDetail } from '@/api/types'
import { cloudOrigin, deployment } from './deployment'

it('only accepts explicit HTTPS origins for cell access tokens', () => {
  expect(cloudOrigin('https://runtime.example.test:8443/')).toBe('https://runtime.example.test:8443')
  for (const url of ['http://example.test', 'https://u:p@example.test', 'https://example.test/api', 'https://example.test/?key=a', 'studio://personal']) {
    expect(() => cloudOrigin(url)).toThrow()
  }
})

it('keeps multi-file source and grants and leaves local metadata and scenarios behind', () => {
  const source = {
    agent_yaml: 'loop: /private/src\nmodel: dev\ninstructions: /private/file.md\ncapabilities: [llm.chat]\n',
    instructions: 'Be concise.', loop: '', spawn: true,
    loop_entry: 'main.ts', loop_files: { 'main.ts': 'function loop() {}', 'other.ts': 'export const n = 1' },
    scenarios: [{ yaml: 'private fixture' }], source_path: '/private/config',
  } as unknown as AgentDetail
  const result = deployment(source, 'copy', 'prod')
  expect(result).toMatchObject({ name: 'copy', loop_files: source.loop_files, loop_entry: 'main.ts', spawn: true, instructions: source.instructions })
  expect(parse(result.agent_yaml)).toEqual({ loop: './copy.ts', model: 'prod', capabilities: ['llm.chat'] })
  expect(JSON.stringify(result)).not.toContain('private')
  expect(() => deployment({ ...source, instructions: '' }, 'copy', '')).toThrow()
})
