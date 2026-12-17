// Check runnable examples against the bundled declarations in isolated scopes.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const docs = fileURLToPath(new URL('../../docs/', import.meta.url))
// These walkthroughs pair each mock scenario with the preceding entry file.
// Run the actual Markdown examples when make test-runtime supplies the CLI.
function checkScenarios(text, name) {
  let source
  let count = 0
  for (const [, lang, body] of text.matchAll(/^```(ts|yaml)\r?\n([\s\S]*?)^```/gm)) {
    if (lang === 'ts') {
      source = body
      continue
    }
    if (!source) throw new Error('Missing loop before scenario in ' + name)
    const file = join(temp, name + '-' + (++count) + '.yaml')
    writeFileSync(file, 'loop_source: ' + JSON.stringify(source) + '\n' + body)
    execFileSync(process.env.SANDCLAVE_BIN, ['loop', 'test', file], { stdio: 'inherit', timeout: 30000 })
  }
  if (!count) throw new Error('No mock scenarios in ' + name)
}

const temp = mkdtempSync(join(process.cwd(), 'node_modules/.reference-'))
try {
  const types = readFileSync(join(docs, 'ts/af.d.ts'), 'utf8')
  const stdToolsTypes = readFileSync(join(docs, 'ts/standard_tools.d.ts'), 'utf8')
  const stdLoopsTypes = readFileSync(join(docs, 'ts/standard_loops.d.ts'), 'utf8')
  const exports = Array.from(types.matchAll(/export (?:type|interface) (\w+)/g), (m) => m[1])
  writeFileSync(join(temp, 'af.d.ts'), types)
  writeFileSync(join(temp, 'standard_tools.d.ts'), stdToolsTypes)
  writeFileSync(join(temp, 'standard_loops.d.ts'), stdLoopsTypes)
  const files = [join(temp, 'af.d.ts'), join(temp, 'standard_tools.d.ts'), join(temp, 'standard_loops.d.ts')]
  for (const lang of ['', 'zh-Hans']) {
    for (const guide of ['quick-start', 'testing', 'build-an-assistant', 'shell-jobs', 'ops-reference', 'types-reference', 'standard-tools', 'standard-loops', 'composable-helpers', 'built-in-loops', 'loops', 'loops-reference', 'loop-recipes', 'memory']) {
      const text = readFileSync(join(docs, lang, guide + '.md'), 'utf8')
      if (process.env.SANDCLAVE_BIN && ['built-in-loops', 'loops', 'standard-loops', 'composable-helpers'].includes(guide)) {
        checkScenarios(text, (lang || 'en') + '-' + guide)
      }
      const lines = ["import type { " + exports.join(',') + " } from './af'"]
      const includesFragments = guide === 'loop-recipes' || guide === 'memory'
      let fenceCount = 0
      let modIndex = 0
      for (const match of text.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```/gm)) {
        const code = match[1]
        if (includesFragments && !/^\/\/ af-prelude-version: 2/m.test(code)) {
          continue
        }
        fenceCount++
        const line = text.slice(0, match.index).split('\n').length
        if (/^\s*(?:import|export)\s/m.test(code)) {
          const modFile = join(temp, (lang || 'en') + '-' + guide + '-mod-' + (++modIndex) + '.ts')
          writeFileSync(modFile, lines[0] + '\n' + code + '\nexport {}\n')
          files.push(modFile)
          continue
        }
        lines.push('namespace FenceAtLine' + line + ' {')
        if (/router\.state\.|function routeLoop\(/.test(code)) {
          lines.push('declare const router: RouterGlobals["router"], session: RouterGlobals["session"]')
        }
        lines.push(code, '}')
      }
      if (fenceCount === 0) throw new Error('No examples found in ' + guide)
      if (lines.length > 1) {
        const file = join(temp, (lang || 'en') + '-' + guide + '.ts')
        writeFileSync(file, lines.join('\n'))
        files.push(file)
      }
    }
  }
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig', '--strict',
    '--lib', 'es2023', '--moduleResolution', 'bundler', '--skipLibCheck', '--noEmit', ...files], { stdio: 'inherit' })
} finally {
  rmSync(temp, { recursive: true, force: true })
}
