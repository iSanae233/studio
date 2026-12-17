// Bundle the guest filesystem. Host runners are installed separately.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { gunzipSync } from 'node:zlib'
import path from 'node:path'

const alpine = {
  amd64: '56e2810205c17a5dff78cdd7b2c2af4ccdef16f18d765d5bb0f527438b136676',
  arm64: '3f1bd6811370264cc363bb991ff15ac67621b239ea6e25ff2eb22af3d0641473',
}
function asset(url, hash) {
  const cache = path.join(os.homedir(), '.cache', 'sandclave-studio')
  fs.mkdirSync(cache, { recursive: true })
  const file = path.join(cache, hash)
  const verified = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex') === hash
  if (fs.existsSync(file) && verified(file)) return file
  const tmp = fs.mkdtempSync(path.join(cache, 'download-'))
  try {
    const part = path.join(tmp, 'asset')
    execFileSync('curl', ['-q', '-fsSL', '--proto', '=https', '--retry', '3', '--max-time', '300', '-o', part, url], { stdio: 'inherit' })
    if (!verified(part)) throw new Error('SHA-256 mismatch for ' + url)
    fs.renameSync(part, file)
    return file
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// Give msb a Docker-save archive of the same verified Alpine rootfs as
// runsc. Loading it locally avoids a registry login or pull on first launch.
function dockerArchive(rootfs, arch, dest) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-image-'))
  try {
    const layer = gunzipSync(fs.readFileSync(rootfs))
    const id = createHash('sha256').update(layer).digest('hex')
    const config = JSON.stringify({
      architecture: arch, os: 'linux', config: { Cmd: ['/bin/sh'] },
      rootfs: { type: 'layers', diff_ids: ['sha256:' + id] },
    })
    const name = createHash('sha256').update(config).digest('hex') + '.json'
    const manifest = [{ Config: name, RepoTags: ['studio.invalid/sandclave/alpine:3.23.8'], Layers: ['layer.tar'] }]
    fs.writeFileSync(path.join(tmp, 'layer.tar'), layer)
    fs.writeFileSync(path.join(tmp, name), config)
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest))
    execFileSync('tar', ['-cf', dest, '-C', tmp, 'manifest.json', name, 'layer.tar'])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

export function bundleSandbox(dest, platform, arch) {
  const out = path.join(dest, 'sandbox')
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out)
  const machine = { amd64: 'x86_64', arm64: 'aarch64' }[arch]
  const rootfs = () => asset('https://dl-cdn.alpinelinux.org/alpine/v3.23/releases/' + machine + '/alpine-minirootfs-3.23.8-' + machine + '.tar.gz', alpine[arch])
  const copy = (src, name) => fs.copyFileSync(src, path.join(out, name))
  copy(new URL('../../THIRD_PARTY_NOTICES.md', import.meta.url), 'NOTICES.md')
  if (platform === 'linux' && machine) {
    copy(rootfs(), 'alpine.tar.gz')
  } else if ((platform === 'windows' && machine) || (platform === 'darwin' && arch === 'arm64')) {
    dockerArchive(rootfs(), arch, path.join(out, 'alpine.tar'))
    copy(asset('https://raw.githubusercontent.com/superradcompany/microsandbox/v0.8.5/LICENSE',
      'a276ca3381fefb9cde42fccae847856085c76027557d62eee83f057eb6c53433'), 'LICENSE')
  } else {
    console.warn('No bundled sandbox for ' + platform + '/' + arch)
  }
}
