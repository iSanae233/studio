// Check runnable examples against the bundled declarations in isolated scopes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const docs = fileURLToPath(new URL('../../docs/', import.meta.url))
const temp = mkdtempSync(join(process.cwd(), 'node_modules/.reference-'))
try {
  const types = readFileSync(join(docs, 'ts/af.d.ts'), 'utf8')
  const exports = Array.from(types.matchAll(/export (?:type|interface) (\w+)/g), (m) => m[1])
  writeFileSync(join(temp, 'af.d.ts'), types)
  const files = []
  for (const lang of ['', 'zh-Hans']) {
    for (const guide of ['ops-reference', 'types-reference', 'standard-tools']) {
      const text = readFileSync(join(docs, lang, guide + '.md'), 'utf8')
      const lines = ["import type { " + exports.join(',') + " } from './af'"]
      for (const match of text.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```/gm)) {
        const line = text.slice(0, match.index).split('\n').length
        lines.push('namespace FenceAtLine' + line + ' {')
        if (/router\.state\.|function routeLoop\(/.test(match[1])) {
          lines.push('declare const router: RouterGlobals["router"], session: RouterGlobals["session"]')
        }
        lines.push(match[1], '}')
      }
      if (lines.length === 1) throw new Error('No examples found in ' + guide)
      const file = join(temp, (lang || 'en') + '-' + guide + '.ts')
      writeFileSync(file, lines.join('\n'))
      files.push(file)
    }
  }
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig', '--strict',
    '--lib', 'es2023', '--skipLibCheck', '--noEmit', ...files], { stdio: 'inherit' })
} finally {
  rmSync(temp, { recursive: true, force: true })
}
