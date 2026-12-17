// Strict-typechecks shipped starters, recipes, and example loops against docs/ts/{af,standard_tools,standard_loops}.d.ts.
import { createServer } from 'vite'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(scriptDir, '..')
const studioRoot = path.resolve(webRoot, '..')
const afDts = fs.readFileSync(path.join(studioRoot, 'docs/ts/af.d.ts'), 'utf8')
const stdToolsDts = fs.readFileSync(path.join(studioRoot, 'docs/ts/standard_tools.d.ts'), 'utf8')
const stdLoopsDts = fs.readFileSync(path.join(studioRoot, 'docs/ts/standard_loops.d.ts'), 'utf8')
const tscBin = path.join(webRoot, 'node_modules/typescript/bin/tsc')

const tmpDir = fs.mkdtempSync(path.join(webRoot, 'node_modules/.starters-'))

try {
  fs.writeFileSync(path.join(tmpDir, 'af.d.ts'), afDts, 'utf8')
  fs.writeFileSync(path.join(tmpDir, 'standard_tools.d.ts'), stdToolsDts, 'utf8')
  fs.writeFileSync(path.join(tmpDir, 'standard_loops.d.ts'), stdLoopsDts, 'utf8')

  const exportedTypes = [...afDts.matchAll(/^export (?:type|interface) (\w+)/gm)].map((m) => m[1])
  const typeImport = exportedTypes.length > 0 ? `import type { ${exportedTypes.join(', ')} } from './af'\n` : ''

  const checkFiles = [
    path.join(tmpDir, 'af.d.ts'),
    path.join(tmpDir, 'standard_tools.d.ts'),
    path.join(tmpDir, 'standard_loops.d.ts'),
  ]

  const isModuleSource = (src) => /^\s*(?:import|export)\s/m.test(src)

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
    fs.writeFileSync(
      dst,
      isModuleSource(src) ? `${typeImport}${src}\nexport {}\n` : `${typeImport}namespace Example${i} {\n${src}\n}\n`,
      'utf8',
    )
    checkFiles.push(dst)
  }

  // Load the same TypeScript and catalog used by Compose, including its parser.
  const server = await createServer({
    root: webRoot, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }, logLevel: 'error',
  })
  const { mod, presets } = await (async () => {
    try {
      const mod = await server.ssrLoadModule('/src/script/starters.ts')
      const { behaviors, behaviorSource } = await server.ssrLoadModule('/src/script/behaviors.ts')
      const presets = behaviors.map(b => {
        const source = behaviorSource(b)
        const scenario = mod.defaultScenarioForSource(source)
        if (scenario.id === 'sample') throw new Error('Missing scenario for ' + b.id)
        return { id: 'standard-' + b.id, code: () => source, scenarioYaml: scenario.yaml }
      })
      return { mod, presets }
    } finally {
      await server.close()
    }
  })()

  // Pair the Studio checkout with an explicit Runtime binary. Keep normal
  // standalone Studio builds independent of Go and sibling repositories.
  if (process.env.SANDCLAVE_BIN) {
    const bin = path.resolve(process.env.SANDCLAVE_BIN)
    const descriptor = JSON.parse(execFileSync(bin, ['loop', 'catalog'], { encoding: 'utf8' }))
    const generated = fs.readFileSync(path.join(webRoot, 'src/script/standardLoops.generated.ts'), 'utf8')
    if (!generated.includes('export const standardLoopsDescriptor = ' + JSON.stringify(descriptor, null, 2) + ' as const')) {
      throw new Error('Runtime descriptor differs from Studio. Run make docs-sync.')
    }
    for (const r of [
      { id: 'echo', code: mod.defaultEchoStarter, scenarioYaml: mod.defaultEchoScenarioYaml() },
      { id: 'chat', code: mod.standardChatStarter, scenarioYaml: mod.standardChatScenarioYaml() },
      { id: 'reader', code: mod.standardFileReaderStarter, scenarioYaml: mod.standardFileReaderScenarioYaml() },
      ...presets,
      ...mod.LOOP_RECIPES,
    ]) {
      const file = path.join(tmpDir, r.id + '.yaml')
      fs.writeFileSync(file, 'loop_source: ' + JSON.stringify(r.code(2)) + '\n' + r.scenarioYaml)
      execFileSync(bin, ['loop', 'test', file], { stdio: 'inherit', timeout: 30000 })
      console.log('Passed recipe', r.id)
    }
  }

  const snippets = [
    ['echoStarter', mod.defaultEchoStarter(2)],
    ['chatStarter', mod.defaultChatStarter(2)],
    ['standardChatStarter', mod.standardChatStarter(2)],
    ['standardFileReaderStarter', mod.standardFileReaderStarter(2)],
    ['customTextHandler', `import { loops } from "sandclave:loops/v1";
const reader = tool.set(["files.list", tool.builtin("files.read"), { name: "status", handler() { return "ok" } }]);
function loop() {
  loops.onText(msg => {
    if (msg.text === "/help") return "Ask about a file.";
    const transcript: ChatMessage[] = [{ role: "user", content: msg.text }];
    return loops.turn(transcript, { tools: reader });
  });
}`],
    ...[...presets, ...mod.LOOP_RECIPES].map((r) => [`recipe_${r.id.replace(/[^a-z0-9]/gi, '_')}`, r.code(2)]),
  ]
  for (const [name, code] of snippets) {
    const dst = path.join(tmpDir, `${name}.ts`)
    fs.writeFileSync(
      dst,
      isModuleSource(code) ? `${typeImport}${code}\nexport {}\n` : `${typeImport}namespace Check_${name} {\n${code}\n}\n`,
      'utf8',
    )
    checkFiles.push(dst)
  }

  execFileSync(
    process.execPath,
    [tscBin, '--ignoreConfig', '--strict', '--lib', 'es2023', '--moduleResolution', 'bundler', '--skipLibCheck', '--noEmit', ...checkFiles],
    { cwd: webRoot, stdio: 'inherit' },
  )

  // 3. Negative strict TypeScript cases for sandclave:loops/v1.
  const negativeCases = [
    ['neg_no_reply', 'import { loops } from "sandclave:loops/v1";\nloops.onText(msg => { session.send(msg.text); });\n'],
    ['neg_bad_role', 'import { loops } from "sandclave:loops/v1";\nloops.turn([{ role: "unknown", content: "hi" }]);\n'],
    ['neg_bad_tool_set', 'tool.set(["files.unknown"]);\n'],
    ['neg_unregistered_handler', 'import { loops } from "sandclave:loops/v1";\nloops.chat({ tools: [tool.builtin("files.read")] });\n'],
    ['neg_wrong_option', 'import { loops } from "sandclave:loops/v1";\nloops.chat({ maxRounds: 3 });\n'],
    ['neg_result_misuse', 'import { loops } from "sandclave:loops/v1";\nconst r = loops.turn("hi");\nconst t: string = r.text;\n'],
    ['neg_missing_import', 'loops.chat();\n'],
  ]
  for (const [name, code] of negativeCases) {
    const negFile = path.join(tmpDir, `${name}.ts`)
    fs.writeFileSync(negFile, code, 'utf8')
    let failed = false
    try {
      execFileSync(
        process.execPath,
        [tscBin, '--ignoreConfig', '--strict', '--lib', 'es2023', '--moduleResolution', 'bundler', '--skipLibCheck', '--noEmit', path.join(tmpDir, 'af.d.ts'), path.join(tmpDir, 'standard_loops.d.ts'), negFile],
        { cwd: webRoot, stdio: 'pipe' },
      )
    } catch {
      failed = true
    }
    if (!failed) {
      throw new Error(`check-starters: expected negative case ${name} to fail strict TypeScript`)
    }
  }

  console.log(`check-starters: strict TypeScript passed for ${exampleFiles.length} examples, ${snippets.length} starters/recipes, and ${negativeCases.length} negative cases.`)
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
