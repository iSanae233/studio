// Exercise both init layouts through the real browser, proxy, Runtime and CLI.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { parse, stringify } from 'yaml'

const bin = process.env.SANDCLAVE_BIN
assert(bin, 'Set SANDCLAVE_BIN to the absolute path of a compatible Runtime binary')
const host = '127.0.0.1'
async function port() {
  const server = createServer().listen(0, host)
  await once(server, 'listening')
  const n = server.address().port
  await new Promise(resolve => server.close(resolve))
  return n
}
async function ready(child, url) {
  for (let i = 0; i < 150; i++) {
    assert.equal(child.exitCode, null, 'server stopped during startup')
    try { await (await fetch(url)).body?.cancel(); return } catch { await delay(100) }
  }
  throw new Error('server startup timed out')
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exited = once(child, 'exit')
  child.kill()
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(timeout)
}
async function exercise(browser, layout, web) {
  const migrate = layout === 'legacy'
  const cwd = mkdtempSync(join(tmpdir(), 'sandclave-workflow-'))
  const token = randomUUID()
  const api = host + ':' + await port()
  const cli = (...args) => spawnSync(bin, args, { cwd, encoding: 'utf8' })
  const scenario = () => cli('loop', 'test', 'scenarios/assistant.yaml')
  const start = () => spawn(bin, ['run', '-config', cwd], {
    cwd, stdio: 'ignore', env: { ...process.env, ADMIN_TOKEN: token },
  })
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(8500)
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const visible = text => page.getByText(text, { exact: true }).first().waitFor()
  const open = async () => {
    await page.goto(web + '/#/projects')
    await button('Edit loop for assistant').click()
  }
  const replace = async text => {
    await page.locator('.cm-content:visible').last().click()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(text)
  }
  const testDraft = async (...expected) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/studio/loop/test')),
      button('Test draft').click(),
    ])
    assert.equal(response.status(), 200)
    const { result } = await response.json()
    assert.equal(result.ok, true)
    assert.deepEqual(result.sends, expected)
    assert(result.assertions.length > 0)
    await visible('Passed')
  }
  const save = async (label, suffix) => {
    if (migrate && label === 'Apply & save') {
      await button(label).click()
      await visible('Save a copy in the Studio workspace?')
      await visible(join('loops', 'assistant.ts'))
      await visible(join('studio', 'loops', 'assistant.ts'))
      label = 'Save and switch'
    }
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(suffix)),
      button(label).click(),
    ])
    assert.equal(response.status(), 200)
  }
  let runtime
  try {
    assert.equal(cli('init', '-layout', migrate ? 'file' : layout, cwd).status, 0)
    const config = join(cwd, layout === 'dir' ? 'system.yaml' : 'sandclave.yaml')
    const yaml = readFileSync(config, 'utf8').replace('127.0.0.1:8080', api)
    if (migrate) {
      const legacy = parse(yaml)
      legacy.runtime.studio.workspace = 'studio'
      delete legacy.profiles.memory
      legacy.agents.assistant.memory = 'conversational'
      writeFileSync(config, stringify(legacy))
    } else writeFileSync(config, yaml)
    const loop = join(cwd, 'loops/assistant.ts')
    const original = readFileSync(loop, 'utf8')
    assert.match(scenario().stdout, /The project is Juniper/)
    runtime = start()
    await ready(runtime, 'http://' + api)
    await page.goto(web)
    await page.getByPlaceholder('http://127.0.0.1:8080').fill('http://' + api)
    await page.getByPlaceholder('ADMIN_TOKEN or an operator token').fill(token)
    await button('Connect').click()
    await page.waitForURL(/overview/)
    await page.goto(web + '/#/configuration/memory')
    await visible('dialogue')
    await visible('facts')
    if (migrate) {
      await visible('conversational')
      assert.equal(await button('Edit conversational').count(), 0)
      await button('Create default profile').click()
      const modal = page.getByRole('dialog')
      assert.equal(await modal.getByPlaceholder('group_chat').inputValue(), 'default')
      assert.deepEqual(await modal.getByLabel('Store name', { exact: true }).evaluateAll(inputs => inputs.map(i => i.value)), ['dialogue', 'facts'])
      await modal.getByRole('button', { name: 'Save', exact: true }).click()
      await button('Edit default').waitFor()
      const updated = parse(readFileSync(config, 'utf8'))
      assert.equal(updated.agents.assistant.memory, 'conversational')
      assert.equal(updated.profiles.memory.default.stores.facts.retention, 'forever')
    } else {
      await button('Edit default').waitFor()
    }
    await open()
    const help = 'I can remember preferences, edit files, run commands and fetch web pages.'
    await testDraft(help, 'The project is Juniper.', 'Juniper.')
    await replace(original.replace(help, 'Updated help.'))
    await button('Edit mock').click()
    await replace('messages: [{text: /help}]\nexpect: ["Updated help."]\n')
    await testDraft('Updated help.')
    assert.equal(readFileSync(loop, 'utf8'), original)
    await save('Apply & save', '/agents/assistant')
    if (migrate) assert.equal(readFileSync(loop, 'utf8'), original)
    assert.match(readFileSync(migrate ? join(cwd, 'studio/loops/assistant.ts') : loop, 'utf8'), /Updated help/)
    assert.equal(scenario().status, 1)
    await save('Save scenario', '/scenarios/starter')
    assert.match(scenario().stdout, /Updated help/)
    await page.goto(web + '/#/overview')
    await stop(runtime)
    runtime = start()
    await ready(runtime, 'http://' + api)
    await page.reload()
    await open()
    await testDraft('Updated help.')
    await button('Run').click()
    const message = page.getByLabel('Message the agent')
    await message.fill('/help')
    await message.press('Control+Enter')
    await visible('Updated help.')
    await button('Open in the Playground').click()
    await visible('Transcript unavailable')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Toggle navigation rail').click()
    await page.getByRole('link', { name: 'Projects', exact: true }).first().click()
    await button('Edit loop for assistant').click()
    await testDraft('Updated help.')
    const editor = await page.locator('.cm-content:visible').first().boundingBox()
    assert(editor && editor.width > 200 && editor.y < 844, 'narrow editor is obstructed')
    await page.goto(web + '/#/configuration/limits')
    await page.getByText(/Unlimited \(resolved\)/).first().waitFor()
    await page.getByText(/30m \(default\)/).first().waitFor()
    if (!migrate) {
      // Exercise the real file and directory editors on the disposable
      // loopback instance. Saving must not change live registration policy.
      const invite = layout === 'dir'
      await page.goto(web + '/#/users')
      await page.waitForURL(/configuration\/identity$/)
      const previous = readFileSync(config, 'utf8')
      await page.getByRole('radio', { name: invite ? /Invite only/ : /Profiles only/ }).check()
      await button('Review YAML changes').click()
      await page.getByText(/Draft · /).first().waitFor()
      assert.equal(readFileSync(config, 'utf8'), previous)
      await button('Save').click()
      const [saved] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/admin/api/config/save')),
        page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click(),
      ])
      assert.equal((await saved.json()).restart_required, true)
      const administration = async () => {
        const state = await fetch('http://' + api + '/admin/api/state', { headers: { Authorization: 'Bearer ' + token } })
        return (await state.json()).administration
      }
      assert.equal((await administration()).identity, false)
      await stop(runtime)
      runtime = start()
      await ready(runtime, 'http://' + api)
      const active = await administration()
      assert.equal(active.identity, true)
      assert.equal(active.users_api, invite)
      assert.equal(active.registration, invite ? 'invite' : 'open')
      await page.reload()
      await page.setViewportSize({ width: 1366, height: 768 })
      await page.goto(web + '/#/users')
      await button('Import user…').waitFor()
      assert.equal(await button('Invite').count(), invite ? 1 : 0)
      console.log(layout + ' identity review, save, restart and registration visibility passed')
    }
    if (layout === 'dir') {
      await page.setViewportSize({ width: 1366, height: 768 })
      await page.goto(web + '/#/overview')
      await button('Browse templates').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Recommended', { exact: true }).waitFor()
      await dialog.getByText('Personal assistant', { exact: true }).waitFor()
      await dialog.getByText('Text assistant', { exact: true }).waitFor()
      await dialog.getByText('Blank agent', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await button('Start a draft').click()
      await page.waitForURL(/new-agent\?template=personal-assistant-v1/)
      await visible('personal-assistant-v1')
      await page.getByRole('tab', { name: 'Config', exact: true }).click()
      await visible('dialogue')
      await visible('facts')
      assert.equal(await page.getByRole('combobox', { name: 'Memory profile', exact: true }).innerText(), 'default')
      await page.getByRole('tab', { name: 'Loop', exact: true }).click()
      await testDraft(help, 'The project is Juniper.', 'Juniper.')
      await page.goto(web + '/#/new-agent?template=standard-chat-v1')
      await visible('standard-chat-v1')
      assert.match(await page.locator('.cm-content:visible').first().innerText(), /loops\.chat\(\)/)
      await page.goto(web + '/#/new-agent?template=standard-researcher-v1')
      const behavior = page.getByRole('combobox', { name: 'Behavior', exact: true })
      assert.equal(await behavior.inputValue(), 'researcher')
      const ids = await behavior.locator('option').evaluateAll(options => options.map(o => o.value))
      assert.equal(ids.length, 13)
      for (const id of ['researcher', ...ids.filter(id => id !== 'researcher')]) {
        if (id !== 'researcher') {
          await behavior.selectOption(id)
          await button('Update draft').click()
        }
        if (id === 'reviewer' || id === 'monitor') {
          if (id === 'reviewer') await page.getByLabel('Revision passes (1–3)').fill('3')
          else {
            await page.getByLabel('Seconds or cron (e.g. 0 9 * * *)').fill('*/15 * * * *')
            await page.getByLabel('Notification channel (optional)').fill('test')
            await page.getByLabel('Recipient ID (required for notifications)').fill('alerts')
          }
          await button('Review changes').click()
          if (id === 'monitor') await visible('channel.push')
          await button('Update draft').click()
        }
        const [response] = await Promise.all([
          page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/studio/loop/test')),
          button('Test draft').click(),
        ])
        assert.equal(response.status(), 200, id)
        const { result } = await response.json()
        assert.equal(result.ok, true, id + ' ' + JSON.stringify(result.assertions))
        assert(result.assertions.length > 0, id)
        if (id === 'monitor') assert.deepEqual(result.sends, ['Guide\nhttps://example.org/guide'])
        if (id === 'reviewer') assert.equal(result.ops.filter(op => op === 'llm.chat').length, 4)
        assert.equal(await behavior.inputValue(), id)
      }
      console.log('All Compose behavior switches and mock scenarios passed')
    }
    console.log(layout + ': CLI, draft, separate saves, restart, live chat, trace and navigation passed')
  } catch (err) {
    console.error((await page.locator('body').innerText()).replaceAll(token, '[redacted]').slice(-900))
    throw err
  } finally {
    await page.close()
    await stop(runtime)
    rmSync(cwd, { recursive: true, force: true })
  }
}
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH })
const webPort = await port()
const web = 'http://' + host + ':' + webPort
const proxy = spawn(process.execPath, [fileURLToPath(new URL('../server/serve.mjs', import.meta.url))],
  { stdio: 'ignore', env: { ...process.env, HOST: host, PORT: String(webPort) } })
try {
  await ready(proxy, web)
  for (const layout of ['file', 'dir', 'legacy']) await exercise(browser, layout, web)
} finally {
  await stop(proxy)
  await browser.close()
}
