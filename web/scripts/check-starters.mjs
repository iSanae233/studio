// Strict-typechecks shipped starters, recipes, and example loops against docs/ts/af.d.ts.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(scriptDir, '..')
const studioRoot = path.resolve(webRoot, '..')
const afDts = fs.readFileSync(path.join(studioRoot, 'docs/ts/af.d.ts'), 'utf8')
const tscBin = path.join(webRoot, 'node_modules/typescript/bin/tsc')

const tmpDir = fs.mkdtempSync(path.join(webRoot, 'node_modules/.starters-'))

try {
  fs.writeFileSync(path.join(tmpDir, 'af.d.ts'), afDts, 'utf8')
  const exportedTypes = [...afDts.matchAll(/^export (?:type|interface) (\w+)/gm)].map((m) => m[1])
  const typeImport = exportedTypes.length > 0 ? `import type { ${exportedTypes.join(', ')} } from './af'\n` : ''

  const checkFiles = [path.join(tmpDir, 'af.d.ts')]

  // 1. Check all 4 group-bot examples.
  const exampleFiles = [
    'examples/qq-group-bot-fts/loops/qq-group-bot.ts',
    'examples/qq-group-bot-vec/loops/qq-group-bot.ts',
    'examples/telegram-group-bot-fts/loops/telegram-group-bot.ts',
    'examples/telegram-group-bot-vec/loops/telegram-group-bot.ts',
  ]
  for (let i = 0; i < exampleFiles.length; i++) {
    const src = fs.readFileSync(path.join(studioRoot, exampleFiles[i]), 'utf8')
    const dst = path.join(tmpDir, `example_${i}.ts`)
    fs.writeFileSync(dst, `${typeImport}namespace Example${i} {\n${src}\n}\n`, 'utf8')
    checkFiles.push(dst)
  }

  // 2. Check starters & recipes by evaluating starters.ts (strip TS annotations for Node).
  const startersSrc = fs.readFileSync(path.join(webRoot, 'src/script/starters.ts'), 'utf8')
  const jsSrc = startersSrc
    .replace(/export interface LoopRecipe \{[\s\S]*?\}\n\n/, '')
    .replace(/: readonly LoopRecipe\[\]/g, '')
    .replace(/\(preludeVersion = 2\): string/g, '(preludeVersion = 2)')
    .replace(/\(\): string/g, '()')
    .replace(/\(v = 2\) =>/g, '(v = 2) =>')
  const startersMod = path.join(tmpDir, 'starters.mjs')
  fs.writeFileSync(startersMod, jsSrc, 'utf8')
  const mod = await import(startersMod)

  const snippets = [
    ['echoStarter', mod.defaultEchoStarter(2)],
    ['chatStarter', mod.defaultChatStarter(2)],
    ...mod.LOOP_RECIPES.map((r) => [`recipe_${r.id.replace(/[^a-z0-9]/gi, '_')}`, r.code(2)]),
  ]
  for (const [name, code] of snippets) {
    const dst = path.join(tmpDir, `${name}.ts`)
    fs.writeFileSync(dst, `${typeImport}namespace Check_${name} {\n${code}\n}\n`, 'utf8')
    checkFiles.push(dst)
  }

  execFileSync(
    process.execPath,
    [tscBin, '--ignoreConfig', '--strict', '--lib', 'es2020', '--skipLibCheck', '--noEmit', ...checkFiles],
    { cwd: webRoot, stdio: 'inherit' },
  )
  console.log(`check-starters: strict TypeScript passed for ${exampleFiles.length} examples and ${snippets.length} starters/recipes.`)
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
