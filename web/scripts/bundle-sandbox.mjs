// Bundle the guest filesystem and stage the package evaluator for desktop installers.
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

const msb = JSON.parse(fs.readFileSync(new URL('../../desktop/microsandbox.json', import.meta.url), 'utf8'))
const firmware = 'f0493b6f1873ed6031bc0bb87568db0095a6d3b6'
const krun = '39d0e41dfead1cecda876799d7a2c4c8fc9cf55a'
const sourceGuide = new URL('../../desktop/packaging/microsandbox-sources.md', import.meta.url)

// Keep the original archive intact. The desktop extracts only the verified
// runner and firmware into a private directory when a workspace starts.
function stageMicrosandbox(dest, platform, arch) {
  const pin = msb.targets[platform + '/' + arch]
  const url = 'https://github.com/superradcompany/microsandbox/releases/download/' + msb.version
  const raw = 'https://raw.githubusercontent.com/superradcompany/'
  const out = path.join(dest, 'microsandbox')
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out)
  const copy = (source, name) => fs.copyFileSync(source, path.join(out, name))
  copy(asset(url + '/microsandbox-' + pin.target + '.tar.gz', pin.archive), 'runtime.tar.gz')
  copy(sourceGuide, 'SOURCES.md')
  for (const [repo, revision, file, hash] of [
    ['microsandbox', msb.version, 'LICENSE', 'a276ca3381fefb9cde42fccae847856085c76027557d62eee83f057eb6c53433'],
    ['libkrun', krun, 'LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
    ['libkrun', krun, 'THIRD-PARTY', '27d2a3f846e1ca85546c85117757b8a2d3f951b28cc69554e2d5ae3d9a32635c'],
    ['libkrunfw', firmware, 'LICENSE-GPL-2.0-only', 'f6b78c087c3ebdf0f3c13415070dd480a3f35d8fc76f3d02180a407c1c812f79'],
    ['libkrunfw', firmware, 'LICENSE-LGPL-2.1-only', 'dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551'],
  ]) {
    copy(asset(raw + [repo, revision, file].join('/'), hash), repo + '-' + file)
  }
}

// Ship one source asset beside the installers and update archive. Include
// upstream tarballs verbatim so the firmware Makefile can use its pinned input.
export function bundleMicrosandboxSources(dest) {
  const base = 'https://codeload.github.com/superradcompany/'
  const sources = [
    ['microsandbox-' + msb.version, base + 'microsandbox/tar.gz/refs/tags/' + msb.version, '060003a64d46f532ca9243fb981f1a5e5548d6c37c9d66a4950ecb5b393ccb04'],
    ['libkrun-' + krun, base + 'libkrun/tar.gz/' + krun, 'a0a3d20ec5f187c9d0754806e164921e87423175356041d9ae92c94ab6f773d0'],
    ['libkrunfw-' + firmware, base + 'libkrunfw/tar.gz/' + firmware, '5f070729e37ad419fce8badc266e058d6c228983a072665b7d8a9bbcc4dbbd37'],
    ['linux-6.12.118', 'https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-6.12.118.tar.gz', '74ef02951423e1ba4bd95e2be6f034adb8c47b609cb010fc3eef3de65578800b'],
  ]
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-sources-'))
  try {
    const sums = []
    for (const [name, url, hash] of sources) {
      const filename = name + '.tar.gz'
      fs.copyFileSync(asset(url, hash), path.join(tmp, filename))
      sums.push(hash + '  ' + filename)
    }
    fs.writeFileSync(path.join(tmp, 'SHA256SUMS'), sums.join('\n') + '\n')
    fs.copyFileSync(sourceGuide, path.join(tmp, 'SOURCES.md'))
    fs.mkdirSync(dest, { recursive: true })
    const out = path.resolve(dest, 'microsandbox-' + msb.version + '-sources.tar')
    execFileSync('tar', ['-cf', out, '-C', tmp, ...fs.readdirSync(tmp).sort()])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// Keep each upstream distribution together. Nova-Nix locates share/ relative
// to bin/. Windows ARM64 uses x64 emulation, macOS runs a native ARM64 build.
function stageNovaNix(dest, platform) {
  const mac = platform === 'darwin'
  const name = mac ? 'nova-nix-macos-arm64' : 'nova-nix-windows-x64'
  const archive = asset(
    'https://github.com/Novavero-AI/nova-nix/releases/download/v0.16.0.0/' + name + (mac ? '.tar.gz' : '.zip'),
    mac ? '8012d613c0960ca5e47a6aa278b464287a45035efbc074b4fbc3e63a7321f334'
      : '06698ef26ba0957ce3baaf155dc6a8b87db81207ce239f9fbb94295c1062d47c',
  )
  const tmp = fs.mkdtempSync(path.join(dest, '.nova-'))
  try {
    if (mac) {
      execFileSync('tar', ['-xzf', archive, '-C', tmp])
    } else if (process.platform === 'win32') {
      execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', tmp])
    } else {
      execFileSync('unzip', ['-q', archive, '-d', tmp])
    }
    const root = path.join(tmp, name)
    const bins = mac ? ['bin/nova-nix', 'bin/nova-nix-sandbox'] : ['bin/nova-nix.exe']
    for (const file of [...bins, 'LICENSE', 'NOTICE', 'share/nova-nix/nix/fetchurl.nix', 'share/nova-nix/develop/COPYING']) {
      if (!fs.lstatSync(path.join(root, file)).isFile()) throw new Error('Missing Nova-Nix file: ' + file)
    }
    if (!mac && process.platform === 'win32') {
      execFileSync(path.join(root, bins[0]), ['--version'], { stdio: 'inherit' })
    }
    const target = path.join(dest, 'nova-nix')
    fs.rmSync(target, { recursive: true, force: true })
    fs.renameSync(root, target)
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
    stageNovaNix(dest, platform)
    dockerArchive(rootfs(), arch, path.join(out, 'alpine.tar'))
    stageMicrosandbox(dest, platform, arch)
  } else {
    console.warn('No bundled sandbox for ' + platform + '/' + arch)
  }
}
