// Package the standalone server, never the worker or any deployment secrets.
import { bundleSandbox } from './bundle-sandbox.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const studio = fileURLToPath(new URL('../../', import.meta.url))
const cwd = path.resolve(process.argv[2] || process.env.SANDCLAVE_DIR || path.join(studio, '../sandclave'))
const dest = path.join(studio, 'desktop/bundle')
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim()
const revision = run('git', 'rev-parse', 'HEAD')
if (!fs.existsSync(path.join(cwd, 'internal/config/studio.go'))) {
  throw new Error('The selected runtime lacks Studio sandbox support')
}
for (const file of ['af.d.ts', 'standard_loops.d.ts', 'standard_tools.d.ts']) {
  const read = p => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n')
  if (read(path.join(cwd, 'api/ts', file)) !== read(path.join(studio, 'docs/ts', file))) {
    throw new Error('Runtime declarations differ from Studio. Run make docs-sync first.')
  }
}
const label = revision.slice(0, 12) + (run('git', 'status', '--porcelain') ? '-dirty' : '')
const [os, arch] = run('go', 'env', 'GOOS', 'GOARCH').split(/\s+/)
fs.mkdirSync(dest, { recursive: true })
fs.rmSync(path.join(dest, 'revision'), { force: true })
execFileSync('go', ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${label}`,
  '-o', path.join(dest, 'sandclave'), './cmd/sandclave'],
{ cwd, env: { ...process.env, CGO_ENABLED: '0' }, stdio: 'inherit' })
for (const file of ['LICENSE', 'NOTICE']) fs.copyFileSync(path.join(cwd, file), path.join(dest, file))
bundleSandbox(dest, os, arch)
if (os === 'linux') {
  execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w',
    '-o', path.join(dest, 'sandbox', 'studio-net'), './cmd/studio-net'],
  { cwd, env: { ...process.env, CGO_ENABLED: '0' }, stdio: 'inherit' })
}
fs.writeFileSync(path.join(dest, 'revision'), `${label} ${os}/${arch}`)
