import { expect, test, type Page } from '@playwright/test'

const MOCK_URL = `http://127.0.0.1:${process.env.MOCK_ADMIN_PORT || '18089'}`
const VALID_TOKEN = 'test-admin-token'

async function connectToMock(page: Page) {
  await page.goto('/')
  await page.getByPlaceholder('http://127.0.0.1:8080').fill(MOCK_URL)
  await page.getByPlaceholder('ADMIN_TOKEN or an operator token').fill(VALID_TOKEN)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page).toHaveURL(/#\/overview$/)
  await expect(page.getByText('helper').first()).toBeVisible()
}

test.describe('Sandclave Studio E2E (mock admin API)', () => {
  test('login rejects invalid token and connects via local proxy', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))

    await page.goto('/')
    await page.getByPlaceholder('http://127.0.0.1:8080').fill(MOCK_URL)
    await page.getByPlaceholder('ADMIN_TOKEN or an operator token').fill('wrong-token')
    await page.getByRole('button', { name: 'Connect' }).click()

    await expect(page.getByText(/Authentication failed|rejected/i).first()).toBeVisible()
    await expect(page).not.toHaveURL(/#\/overview$/)

    await page.getByPlaceholder('ADMIN_TOKEN or an operator token').fill(VALID_TOKEN)
    await page.getByRole('button', { name: 'Connect' }).click()

    await expect(page).toHaveURL(/#\/overview$/)
    await expect(page.getByText('helper').first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('agent opens directly in the shared Projects editor with TypeScript QuickJS-NG diagnostics', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))

    await connectToMock(page)
    await page.getByRole('button', { name: 'Edit helper', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'helper' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Loop', selected: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Show workspace|^Focus$|Edit source/ })).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: 'Compose' })).toBeVisible()
    await expect(page.locator('.cm-content')).toContainText('llm.chat')
    const url = page.url()

    await page.getByRole('button', { name: 'Files', exact: true }).click()
    await expect(page).toHaveURL(url)
    await expect(page.locator('.cm-content')).toContainText('llm.chat')
    await expect(page.getByText(/Ln \d+, Col \d+\s+·\s+(TypeScript|TS)\s+·/i)).toBeVisible()
    expect(await page.locator('body').innerText()).not.toContain('Lua 5.1')
    expect(errors).toEqual([])
  })

  test('playground runs live chat, time-travel scrubber, replay eval, and side-by-side compare', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))

    await connectToMock(page)
    await page.goto('/#/playground?agent=helper')

    await page.getByLabel('Message the agent').fill('Hello mock agent')
    await page.getByRole('button', { name: 'Send' }).click()

    await expect(page.getByText('Echo (helper): Hello mock agent')).toBeVisible()
    await expect(page.getByText('Step 4/4')).toBeVisible()

    // Step backward and jump back to the end with time-travel controls.
    await page.getByRole('button', { name: 'Previous step' }).click()
    await expect(page.getByText('Step 3/4')).toBeVisible()
    await page.getByRole('button', { name: 'Jump to end' }).click()
    await expect(page.getByText('Step 4/4')).toBeVisible()

    // Pin live thread for comparison.
    await page.getByRole('button', { name: 'Pin run for comparison' }).click()

    // Run deterministic Replay & Eval scenario.
    await page.getByRole('tab', { name: 'Replay & Eval' }).click()
    await page.getByRole('button', { name: 'Run scenario' }).click()
    await expect(page.getByText('All assertions passed (1)')).toBeVisible()
    await expect(page.getByText('expect_contains: Replay output')).toBeVisible()
    await expect(page.getByText('Replay output for helper')).toBeVisible()

    await expect(page.getByText('22 tok', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('1 ops', { exact: true }).first()).toBeVisible()

    // Open Compare tab and verify side-by-side comparison.
    await page.getByRole('tab', { name: /Compare \(2\)/ }).click()
    await expect(page.getByText('Baseline (A)')).toBeVisible()
    await expect(page.getByText('Candidate (B)')).toBeVisible()
    await expect(page.getByText('Duration')).toBeVisible()
    await expect(page.getByText('Tokens')).toBeVisible()
    await expect(page.getByText('Replies')).toBeVisible()
    await expect(page.getByText('Execution diff')).toBeVisible()
    await expect(page.getByText('18→14 → 12→10')).toBeVisible()
    await expect(page.getByTitle('llm.chat · gpt-4o-mini · 21ms')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('settings displays connected endpoint and token storage status', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))

    await connectToMock(page)
    await page.goto('/#/settings')
    await expect(page.getByText(MOCK_URL).first()).toBeVisible()
    await expect(page.getByText('token in localStorage').first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('safety screen creates custom script filter, attaches it to profile, and switches to Simplified Chinese', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))

    await connectToMock(page)
    await page.goto('/#/safety')

    await expect(page.getByRole('heading', { name: 'Custom script filters' })).toBeVisible()
    await page.getByRole('button', { name: 'New script filter', exact: true }).click()

    await page.getByPlaceholder('pii_mask').fill('pii_mask')
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    await expect(page.getByText('Script filter "pii_mask" compiled without errors.')).toBeVisible()

    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('pii_mask').first()).toBeVisible()

    // Attach script:pii_mask to the default safety profile.
    await page.getByRole('button', { name: /\bdefault\b/i }).first().click()
    await page.getByRole('button', { name: 'script:pii_mask' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('script:pii_mask').first()).toBeVisible()

    // Verify i18n language switch in Settings renders localized Safety UI labels.
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('radio', { name: '简体中文' }).click()
    await page.goto('/#/configuration/safety')
    await expect(page.getByRole('heading', { name: '自定义脚本过滤器' })).toBeVisible()
    await expect(page.getByText('入站, 出站', { exact: true })).toBeVisible()
    await expect(page.getByText('放行').first()).toBeVisible()
    await page.goto('/#/settings')
    await page.getByRole('radio', { name: '自动', exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Automatic', exact: true })).toBeChecked()
    expect(await page.evaluate(() => localStorage.getItem('sandclave-studio:language'))).toBeNull()
    expect(errors).toEqual([])
  })
})

test('Projects keeps failed and newer edits pending, and guards the last tab', async ({ page }) => {
  await connectToMock(page)
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  const writes: string[] = []
  await page.route('**/*agents/helper*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postData() ?? '')
    if (writes.length === 1) {
      return route.fulfill({ json: { ok: true, applied: true, persisted: false, persist_error: 'Disk full' } })
    }
    await pending
    await route.fulfill({ json: { ok: true, applied: true, persisted: true, files: { revision: 'v2', mtime: 2 } } })
  })
  await page.goto('/#/projects')
  await page.getByRole('button', { name: 'Edit loop for helper' }).click()
  const editor = page.locator('.cm-content').first()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n// draft')
  const save = page.getByRole('button', { name: 'Apply & save', exact: true })
  await save.click()
  await expect(page.getByText(/Disk full/)).toBeVisible()
  await expect(save).toBeEnabled()
  await save.click()
  await expect.poll(() => writes.length).toBe(2)
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(' later')
  await page.keyboard.press('Control+s')
  release()
  await expect(save).toBeEnabled()
  expect(writes).toHaveLength(2)
  expect(writes[1]).not.toContain('later')
  await page.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(page.getByText(/Discard all unsaved edits/)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await save.click()
  await expect.poll(() => writes.length).toBe(3)
  expect(writes[2]).toContain('later')
  expect(JSON.parse(writes[2]).expect_revision).toBe('v2')
})

test('Projects uses the updated package stamp and reports an external conflict', async ({ page }) => {
  await connectToMock(page)
  let stamp = 1700000000000000000
  const sent: number[] = []
  await page.route('**/*plugins**', async (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().url().endsWith('/files/sample.ts')).toBe(true)
      sent.push(route.request().postDataJSON().mtime)
      if (sent.at(-1) !== stamp) return route.fulfill({ status: 409, json: { error: 'External change' } })
      stamp += 1000000000
    }
    return route.fulfill({ json: { ok: true, editable: true, packages: [
      { name: 'example', managed: true, files: [{ name: 'sample.ts', path: '/mock/packages/example/sample.ts', source: 'export const a=1', mtime: stamp }] },
    ] } })
  })
  await page.goto('/#/projects')
  await page.getByText('example', { exact: true }).click()
  await page.getByText('sample.ts', { exact: true }).click()
  for (let i = 0; i < 3; i++) {
    if (i === 2) stamp += 1000000000
    await page.locator('.cm-content').first().click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('//test')
    await page.getByRole('button', { name: 'Save all (1)' }).click()
    if (i < 2) await expect(page.getByRole('button', { name: 'Save all', exact: true })).toBeDisabled()
  }
  expect(sent[1]).toBe(1700000001000000000)
  await expect(page.getByText(/External change/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save all (1)' })).toBeEnabled()
})

test('Replay isolates live chat, stale results and scenarios without assertions', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/projects')
  await page.getByRole('button', { name: 'Chat with helper' }).press('Enter')
  await expect(page).toHaveURL(/playground/)
  const message = page.getByLabel('Message the agent')
  await message.fill('unsent')
  await page.getByRole('tab', { name: 'Replay & Eval' }).click()
  const editor = page.locator('.cm-content').first()
  const run = page.getByRole('button', { name: 'Run scenario' })
  let calls = 0
  page.on('request', (r) => { if (r.url().endsWith('/chat')) calls++ })
  await editor.click()
  await page.keyboard.press('Control+Enter')
  await expect(message).toHaveValue('unsent')
  await run.click()
  await expect(page.getByText('All assertions passed (1)')).toBeVisible()
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('agent: [')
  await expect(page.getByText(/Scenario changed/)).toBeVisible()
  await run.click()
  await expect(page.getByText(/Invalid scenario YAML/)).toBeVisible()
  await expect(page.getByText(/All assertions passed/)).toHaveCount(0)
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('agent: other\nmessages: [{text: "hey"}]')
  await run.click()
  await expect(page.getByText('Completed without assertions')).toBeVisible()
  await expect(page.getByText('Replay output for other')).toBeVisible()
  expect(calls).toBe(0)
  await page.getByRole('button', { name: 'New thread' }).click()
  await expect(message).toHaveValue('')
  await expect(page.getByText('Scenario agent · helper')).toBeVisible()
})

test('250% scale keeps Chat, Docs and project actions accessible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await connectToMock(page)
  for (let i = 0; i < 15; i++) await page.keyboard.press('Control+=')
  await page.goto('/#/playground?agent=helper')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport({ ratio: 0.95 })
  await page.getByRole('button', { name: 'Inspect', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Trace' })).toBeVisible()
  await page.goto('/#/docs')
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeInViewport()
  await expect(page.locator('article')).toBeVisible()
  await page.goto('/#/projects')
  const chat = page.getByRole('button', { name: 'Chat with helper' })
  await chat.focus()
  await expect(chat).toBeInViewport()
})

test('Projects separates live sends from explicit apply and send', async ({ page }) => {
  await connectToMock(page)
  const calls: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/chat')) calls.push('chat')
  })
  await page.route('**/*agents/helper*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    calls.push('save')
    return route.fulfill({ json: { ok: true, applied: true, persisted: true, files: { mtime: 3 } } })
  })
  await page.goto('/#/projects')
  await page.getByRole('button', { name: 'Edit loop for helper' }).click()
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n// edit')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const composer = page.getByLabel('Message the agent')
  await composer.fill('live only')
  await composer.press('Control+Enter')
  await expect(page.getByText('Echo (helper): live only')).toBeVisible()
  expect(calls).toEqual(['chat'])
  await composer.fill('try this')
  await page.getByRole('button', { name: 'Apply, save and send', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('agent:helper')
  expect(calls).toEqual(['chat'])
  await page.getByRole('dialog').getByRole('button', { name: 'Apply, save and send' }).click()
  await expect(page.getByText('Echo (helper): try this')).toBeVisible()
  await composer.press('Control+Enter')
  await expect(composer).toHaveValue('')
  expect(calls).toEqual(['chat', 'save', 'chat'])
})

test('agent switches isolate the pending chat draft, identity and scenario', async ({ page }) => {
  await connectToMock(page)
  await page.route('**/*agents', async (route) => {
    const res = await route.fetch()
    const data = await res.json()
    data.agents.push({ ...data.agents[0], name: 'other' })
    await route.fulfill({ response: res, json: data })
  })
  await page.goto('/#/playground?agent=helper')
  const message = page.getByLabel('Message the agent')
  await message.fill('private draft')
  await page.getByLabel('Act as user', { exact: true }).fill('test-user')
  await page.getByRole('tab', { name: 'Replay & Eval' }).click()
  await expect(page.getByText('Scenario agent · helper')).toBeVisible()
  await page.goto('/#/playground?agent=other')
  await expect(page.getByText('Scenario agent · other')).toBeVisible()
  await expect(message).toHaveValue('')
  await expect(page.getByLabel('Act as user', { exact: true })).toHaveValue('')
})

test('Projects distinguishes unavailable services from empty lists and retries them', async ({ page }) => {
  await connectToMock(page)
  for (const service of ['plugins', 'credentials']) {
    await page.route('**/*' + service + '*', (route) =>
      route.fulfill({ status: 503, json: { error: service + ' unavailable' } }), { times: 1 })
  }
  await page.goto('/#/projects')
  for (const service of ['plugins', 'credentials']) {
    const failure = page.getByRole('status').filter({ hasText: service + ' unavailable' })
    await expect(failure).toBeVisible()
    await failure.getByRole('button', { name: 'Retry' }).click()
    await expect(failure).toHaveCount(0)
  }
})

test('Projects Test draft runs dirty loop edits without saving and marks stale after further edits', async ({ page }) => {
  await connectToMock(page)
  const saveCalls: string[] = []
  const loopTestBodies: Array<{ agent?: string; loop_source?: string }> = []
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('agents/helper')) {
      saveCalls.push(request.url())
    }
    if (request.method() === 'POST' && request.url().endsWith('/admin/api/studio/loop/test')) {
      try {
        loopTestBodies.push(request.postDataJSON() as { agent?: string; loop_source?: string })
      } catch {
        loopTestBodies.push({})
      }
    }
  })
  await page.goto('/#/projects')
  await page.getByRole('button', { name: 'Edit loop for helper' }).click()
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n// draft-only-marker')
  await page.getByRole('button', { name: 'Test draft', exact: true }).first().click()
  const selectedRun = page.getByRole('button', { name: 'Edit mock', exact: true }).locator('..')
  await expect(selectedRun.getByText('Passed', { exact: true })).toBeVisible()
  await expect(selectedRun.getByText('Draft source', { exact: true })).toBeVisible()
  await expect(selectedRun.getByText('Mocked', { exact: true })).toBeVisible()
  expect(loopTestBodies).toHaveLength(1)
  expect(loopTestBodies[0].agent).toBe('helper')
  expect(loopTestBodies[0].loop_source).toContain('// draft-only-marker')
  expect(saveCalls).toEqual([])
  await page.locator('.cm-content').first().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n// second-edit')
  await expect(page.getByText('Stale', { exact: true })).toBeVisible()
})

test('standard tools edit only the draft and detach as a standalone definition', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/agents/helper')
  const panel = page.getByRole('button', { name: 'Standard tools', exact: true })
  await panel.click()
  await page.getByRole('button', { name: 'files.read', exact: true }).click()
  await page.getByRole('tab', { name: 'Options', exact: true }).click()
  await page.getByLabel(/Options JSON/).fill('{"fixed":{"workspace":"app"}}')
  await page.getByRole('button', { name: 'Add to draft' }).click()
  await expect(page.locator('.cm-content').first()).toContainText('tool.use("files.read"')
  await panel.click()
  await page.getByRole('button', { name: 'Detach inline' }).click()
  await expect(page.locator('.cm-content').first()).toContainText('tool.def(')
  await panel.click()
  await page.getByRole('button', { name: 'Reset to built-in' }).click()
  await page.getByRole('button', { name: 'Confirm reset' }).click()
  await expect(page.locator('.cm-content').first()).toContainText('tool.use("files.read");')
})

test('standard tool mock uses a scenario and a separate file remains editable', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/projects')
  await page.getByRole('button', { name: 'Edit loop for helper' }).click()
  const changes: string[] = []
  page.on('request', request => {
    if (['POST', 'PUT', 'DELETE'].includes(request.method()) && request.url().includes('/admin/api/')) {
      changes.push(new URL(request.url()).pathname)
    }
  })
  await page.getByRole('button', { name: 'Standard tools', exact: true }).click()
  await page.getByRole('tab', { name: 'Test', exact: true }).click()
  await page.getByLabel('Arguments JSON').fill('{"workspace":"app","path":"notes.md"}')
  const request = page.waitForRequest(req => req.url().endsWith('/admin/api/studio/loop/test'))
  await page.getByRole('button', { name: 'Run mock test' }).click()
  expect((await request).postDataJSON().loop_source).toContain('tools.run("files_read"')
  await expect(page.getByText(/Draft output for helper/)).toBeVisible()
  await page.getByRole('button', { name: 'Detach into file' }).click()
  await expect(page.locator('.cm-content').first()).toContainText('tool.def(')
  await expect(page.getByRole('combobox', { name: 'Source file' })).toHaveText('tools/files_read.ts')
  expect(changes).toHaveLength(1)
})

test('standard tools guide resolves model names, presets and operation links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await connectToMock(page)
  await page.goto('/#/docs')
  const search = page.getByPlaceholder('Search documentation…')
  await search.fill('files_read')
  await page.getByRole('link', { name: /^Standard tools/ }).click()
  await expect(page.locator('article #filesread')).toBeInViewport()
  await expect(page.locator('article #filesread + pre [data-copy]')).toHaveCount(1)
  await search.fill('preset.document_editor')
  await page.getByRole('link', { name: /^Standard tools/ }).click()
  await expect(page.locator('article #presetdocumenteditor')).toBeInViewport()
  await page.locator('article #presetdocumenteditor ~ p a[href="#filespatch"]').first().click()
  await expect(page.locator('article #filespatch')).toBeInViewport()
  await page.locator('article a[href="ops-reference.md#filespatch"]').click()
  await expect(page).toHaveURL(/docs\/ops-reference\?h=filespatch/)
  await expect(page.locator('article #filespatch')).toBeInViewport()
})

test('Standard loops 5-action compose flow, draft test with zero writes, apply, and expand in Projects', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await connectToMock(page)

  const putCalls: string[] = []
  const loopTestPayloads: Array<{ agent?: string; loop_source?: string }> = []
  let savedAgent: Record<string, unknown> | null = null

  await page.route('**/*admin/api/studio/agents/*', async (route) => {
    const req = route.request()
    const url = req.url()
    if (req.method() === 'PUT') {
      putCalls.push(url)
      const body = req.postDataJSON() as Record<string, unknown>
      const name = url.split('/').pop() || 'standard-chat-v1'
      savedAgent = {
        ok: true,
        name,
        source: 'file',
        agent_yaml: body.agent_yaml,
        agent: {
          loop: `./loops/${name}.ts`,
          model: 'gpt-4o-mini',
          history_budget: 6000,
          safety: 'default',
          memory: '',
          skills: [],
          capabilities: ['llm.chat', 'tools', 'files'],
          can_contact: [],
          persistent: false,
          credentials: [],
        },
        loop: body.loop,
        instructions: body.instructions || '',
        files: {
          revision: 'rev-1234567',
          mode: 'configdir',
          profile_path: `/mock/${name}.yaml`,
          loop_path: `/mock/loops/${name}.ts`,
          instructions_path: '',
          managed: true,
          mtime: 2,
        },
        persisted: true,
        spawn: false,
        persistent: false,
        project: '',
        model: 'gpt-4o-mini',
        capabilities: ['llm.chat', 'tools', 'files'],
        skills: [],
        sessions: 0,
      }
      return route.fulfill({ json: { ok: true, applied: true, persisted: true, files: savedAgent.files } })
    }
    if (req.method() === 'GET' && savedAgent && url.includes('standard-chat-v1')) {
      return route.fulfill({ json: savedAgent })
    }
    return route.continue()
  })

  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/admin/api/studio/loop/test')) {
      try {
        loopTestPayloads.push(req.postDataJSON() as { agent?: string; loop_source?: string })
      } catch {
        loopTestPayloads.push({})
      }
    }
  })

  // 1. Compose and editable TypeScript open together.
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await expect(page.locator('.cm-content').first()).toContainText('loops.chat()')

  // 2. Add files.read -> Review changes -> Update draft (ZERO PUTs)
  await page.getByRole('button', { name: 'Add tool', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Review changes', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('tool.use("files.read");')).toBeVisible()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.locator('.cm-content').first()).toContainText('loops.chat({ tools: ["files_read"] })')
  expect(putCalls).toEqual([])

  // 3. Test draft -> Mocked + Draft source, zero PUTs, agent omitted for unsaved draft
  await page.getByRole('button', { name: 'Test draft', exact: true }).first().click()
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()
  await expect(page.getByText('Mocked', { exact: true })).toBeVisible()
  expect(putCalls).toEqual([])
  expect(loopTestPayloads).toHaveLength(1)
  expect(loopTestPayloads[0].agent).toBeUndefined()
  expect(loopTestPayloads[0].loop_source).toContain('tool.use("files.read")')

  // 4. Apply, reopen and expand chat in place.
  await page.getByRole('button', { name: /Apply/ }).first().click()
  await expect(page).toHaveURL(/#\/agents\/standard-chat-v1/)
  const compose = page.getByRole('tab', { name: 'Loop', selected: true })
  await expect(compose).toBeVisible()
  await page.goto('/#/overview')
  await expect(page.getByText('helper').first()).toBeVisible()
  await page.goto('/#/agents/standard-chat-v1')
  await expect(compose).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add a command' })).toBeVisible()
  await page.getByRole('button', { name: 'Test draft', exact: true }).click()
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()
  expect(loopTestPayloads[1]).toMatchObject({ agent: 'standard-chat-v1', loop_source: loopTestPayloads[0].loop_source })
  expect(putCalls).toHaveLength(1)
  await page.getByText('More code options', { exact: true }).click()
  await page.getByRole('button', { name: 'Expand chat into editable TypeScript' }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.locator('.cm-content').first()).toContainText('loops.turn(msg.text')
  await expect(page.getByText('Model turn', { exact: true })).toBeVisible()
  await page.getByLabel(/Max tool rounds/).fill('2')
  await page.getByRole('button', { name: 'Review changes', exact: true }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.locator('.cm-content').first()).toContainText('maxToolRounds: 2')
  expect(putCalls).toHaveLength(1)
})

test('A new assistant can add a command, edit its source, and run the command mock before Apply', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await connectToMock(page)
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/admin/api/studio/agents/')) writes.push(request.url())
  })
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await page.getByRole('button', { name: 'Add a command' }).click()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Choose a workspace to get started.')
  await page.getByRole('dialog').getByRole('button', { name: 'Review changes' }).click()
  await expect(page.getByRole('dialog')).toContainText('loops.onText')
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.getByText('Model turn', { exact: true })).toBeVisible()

  const run = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/api/studio/loop/test'))
  await page.getByRole('button', { name: 'Test draft', exact: true }).first().click()
  const payload = (await run).postDataJSON()
  expect(payload.loop_source).toContain('loops.onText')
  expect(payload.yaml).toContain('/help')
  expect(payload.yaml).toContain('Choose a workspace to get started.')
  expect(payload.agent).toBeUndefined()
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Edit reply' }).click()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Welcome back.')
  await page.getByRole('dialog').getByRole('button', { name: 'Review changes' }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.getByText('Stale', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: /Mock scenario/ })).toHaveValue('/help')
  await page.getByRole('button', { name: 'Remove /help' }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit reply' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo compose edit' }).click()
  await expect(page.getByText('Welcome back.', { exact: true })).toBeVisible()

  const editor = page.locator('.cm-content').first()
  await expect(editor).toContainText('loops.onText')
  await editor.press('Control+End')
  await page.keyboard.insertText('\n// This draft still needs review.')
  await expect(page.getByText('Stale', { exact: true })).toBeVisible()

  await editor.press('Control+A')
  await page.keyboard.insertText([
    '// af-prelude-version: 2',
    'import { loops } from "sandclave:loops/v1"',
    'const budget = 2',
    'function loop() {',
    '  loops.onText(message => {',
    '    if (message.text.startsWith("/read ")) return loops.turn(message.text, { maxToolRounds: budget })',
    '    return loops.turn(message.text, { maxToolRounds: 5 }) // keep this route',
    '  })',
    '}',
  ].join('\n'))
  await page.getByLabel('Configure a call').selectOption({ label: 'loops.turn() · loop.ts:6' })
  await expect(page.getByRole('button', { name: /Max tool rounds.*Set in code/ })).toBeVisible()
  await page.getByLabel(/Max tool calls/).fill('4')
  await page.getByRole('button', { name: 'Review changes', exact: true }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(editor).toContainText(/\{[^}]*maxToolCalls: 4[^}]*maxToolRounds: budget[^}]*\}/)
  await expect(editor).toContainText('maxToolRounds: 5 }) // keep this route')
  await page.getByRole('button', { name: 'Undo compose edit', exact: true }).click()
  await expect(editor).not.toContainText('maxToolCalls: 4')
  await expect(editor).toContainText('maxToolRounds: budget')
  expect(writes).toEqual([])
})

test('Overview leads to a mock draft with no agents, model or channel', async ({ page }) => {
  const writes: string[] = []
  page.on('request', req => {
    if (req.method() === 'PUT') writes.push(req.url())
  })
  for (const endpoint of ['state', 'studio/catalog', 'models']) {
    await page.route('**/admin/api/' + endpoint, async route => {
      const response = await route.fetch()
      const body = await response.json()
      if (endpoint === 'state') body.agents = []
      if (endpoint === 'studio/catalog') body.catalog.models = []
      if (endpoint === 'models') body.models = []
      await route.fulfill({ response, json: body })
    })
  }
  await page.goto('/')
  await page.getByPlaceholder('http://127.0.0.1:8080').fill(MOCK_URL)
  await page.getByPlaceholder('ADMIN_TOKEN or an operator token').fill(VALID_TOKEN)
  await page.getByRole('button', { name: 'Connect' }).click()
  const start = page.getByRole('button', { name: 'Start a draft' })
  await expect(start).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Add a model' })).toBeVisible()
  const details = page.getByRole('button', { name: /Runtime details/ })
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await details.click()
  await expect(page.getByText('LLM calls', { exact: true }).first()).toBeVisible()
  await details.click()
  await page.setViewportSize({ width: 580, height: 720 })
  await page.getByRole('button', { name: 'How built-in loops work' }).click()
  await expect(page.locator('article h1')).toHaveText('Built-in loops')
  await start.click()
  await expect(page).toHaveURL(/new-agent\?template=standard-chat-v1/)
  await expect(page.getByText('Live chat needs a model.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Configure models', exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Test draft', exact: true }).click()
  await expect(page.getByText('Passed', { exact: true })).toBeInViewport()
  expect(writes).toEqual([])
})

test('saved workspace keeps bundle edits across tabs and only writes on Apply', async ({ page }) => {
  await connectToMock(page)
  const writes: unknown[] = []
  const entry = '// af-prelude-version: 2\nimport { loops } from "sandclave:loops/v1"\nfunction loop() { loops.chat() }'
  const helper = 'export const greeting = "Hello"'
  await page.route('**/admin/api/studio/agents/helper*', async route => {
    if (route.request().method() === 'PUT') {
      writes.push(route.request().postDataJSON())
      return route.fulfill({ json: { ok: true, applied: true, persisted: true } })
    }
    const detail = await (await route.fetch()).json()
    await route.fulfill({ json: {
      ...detail, files: { ...detail.files, revision: 'bundle-1' },
      loop_files: { 'main.ts': entry, 'lib.ts': helper }, loop_entry: 'main.ts',
    } })
  })
  await page.goto('/#/agents/helper')
  await expect(page.getByRole('tab', { name: 'Loop', selected: true })).toBeVisible()
  await expect(page.locator('.cm-content').first()).toContainText('loops.chat()')
  await page.getByRole('combobox', { name: 'Source file' }).click()
  await page.getByRole('option', { name: 'lib.ts', exact: true }).click()
  const editor = page.locator('.cm-content:visible')
  await expect(editor).toContainText('greeting')
  await editor.press('Control+End')
  await page.keyboard.insertText(' // changed')
  await page.getByRole('tab', { name: 'Config' }).click()
  await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Instructions' }).click()
  const bundle = { loop_entry: 'main.ts', loop_files: { 'main.ts': entry, 'lib.ts': helper + ' // changed' } }
  const request = page.waitForRequest(req => req.url().endsWith('/admin/api/studio/loop/test'))
  await page.getByRole('button', { name: 'Test draft' }).click()
  expect((await request).postDataJSON()).toMatchObject({ agent: 'helper', ...bundle })
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Instructions', selected: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Loop' }).click()
  await expect(editor).toContainText('// changed')
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(editor).toContainText('// changed')
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Source file' })).toHaveText('lib.ts')
  expect(writes).toHaveLength(0)
  await page.getByRole('button', { name: /Apply/ }).first().click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ expect_revision: 'bundle-1', loop: entry, ...bundle })
})

test('Compose collapses from its header and can be restored on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  await connectToMock(page)
  await page.goto('/#/agents/helper')
  const toolbar = page.locator('header').filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
  const panel = page.getByRole('complementary', { name: 'Compose' })
  const toggle = toolbar.getByRole('button', { name: 'Compose', exact: true })
  const collapse = panel.getByRole('button', { name: 'Collapse Compose panel' })
  const editor = page.locator('.cm-editor:visible').first()
  await expect(collapse).toBeInViewport()
  const width = await editor.evaluate(el => el.clientWidth)
  await collapse.click()
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toBeHidden()
  await expect.poll(() => editor.evaluate(el => el.clientWidth)).toBeGreaterThan(width)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle).toBeInViewport({ ratio: 1 })
  const files = await toolbar.getByRole('button', { name: 'Files', exact: true }).boundingBox()
  const compose = await toggle.boundingBox()
  expect(compose).toMatchObject({ y: files!.y, height: files!.height })
  const tabs = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'Loop', exact: true }) })
  expect(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(toolbar.getByRole('button', { name: 'New project', exact: true })).toBeInViewport()
  await toggle.press('Enter')
  await expect(collapse).toBeInViewport()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await collapse.click()
  await expect(panel).toBeHidden()
  await page.getByRole('button', { name: 'Reset layout' }).click()
  await expect(collapse).toBeInViewport()
})

test('guided edits, source and mock results survive layout changes before first save', async ({ page }) => {
  await connectToMock(page)
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'PUT') writes.push(req.url()) })
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await page.getByRole('button', { name: 'Add a command' }).click()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('A shared draft')
  await page.getByRole('dialog').getByRole('button', { name: 'Review changes' }).click()
  await page.getByRole('button', { name: 'Update draft', exact: true }).click()
  await page.getByRole('button', { name: 'Test draft' }).click()
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Compose', exact: true }).click()
  const editor = page.locator('.cm-content:visible').first()
  await expect(editor).toContainText('A shared draft')
  await editor.press('Control+End')
  await page.keyboard.insertText('\n// still local')
  await page.getByRole('button', { name: 'Compose', exact: true }).click()
  await expect(editor).toContainText('still local')
  await editor.press('Control+z')
  await expect(editor).not.toContainText('still local')
  await editor.press('Control+Shift+z')
  await expect(editor).toContainText('still local')
  await expect(page.getByText('Stale', { exact: true })).toBeVisible()
  const req = page.waitForRequest(r => r.url().endsWith('/admin/api/studio/loop/test'))
  await page.getByRole('button', { name: 'Test draft' }).click()
  const body = (await req).postDataJSON()
  expect(body.agent).toBeUndefined()
  expect(body.loop_source).toContain('still local')
  expect(body.yaml).toContain('A shared draft')
  expect(writes).toEqual([])
})

test('a new draft can grow into a multi-file loop before its first apply', async ({ page }) => {
  await connectToMock(page)
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'PUT') writes.push(req.url()) })
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  for (const name of ['first', 'second']) {
    await page.getByRole('button', { name: 'Add loop file' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder('lib/helpers.ts').fill('lib/' + name + '.ts')
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.locator('.cm-content:visible')).toContainText('export function ' + name)
  }
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Source file' })).toHaveText('lib/second.ts')
  const request = page.waitForRequest(req => req.url().endsWith('/admin/api/studio/loop/test'))
  await page.getByRole('button', { name: 'Test draft' }).click()
  const payload = (await request).postDataJSON()
  expect(payload.agent).toBeUndefined()
  expect(payload.loop_files[payload.loop_entry]).toContain('loops.chat()')
  expect(Object.keys(payload.loop_files).sort()).toEqual(['lib/first.ts', 'lib/second.ts', 'loop.ts'])
  expect(writes).toEqual([])
})

test('Customize replies opens the handler, recognizes a typed command and tests only the draft', async ({ page }) => {
  await connectToMock(page)
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'PUT') writes.push(req.url()) })
  await page.goto('/#/new-agent?template=standard-chat-v1')
  const customize = page.getByRole('button', { name: 'Customize replies in code' })
  await customize.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('loops.onText')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(customize).toBeVisible()
  await customize.click()
  await dialog.getByRole('button', { name: 'Update draft' }).click()
  const editor = page.locator('.cm-content:visible')
  await expect(editor).toBeFocused()
  await expect(editor).toContainText('return loops.turn(msg.text)')
  await expect(editor).toBeInViewport({ ratio: 0.9 })
  await page.getByRole('button', { name: 'Undo compose edit' }).click()
  await expect(editor).toContainText('loops.chat()')
  await customize.click()
  await dialog.getByRole('button', { name: 'Update draft' }).click()
  await expect(editor).toBeFocused()
  await editor.press('Home')
  await editor.press('Shift+End')
  await page.keyboard.insertText('if (msg.text === "/ping") return "pong";')
  const testPing = page.getByRole('button', { name: 'Test /ping', exact: true })
  await expect(testPing).toBeVisible()
  const request = page.waitForRequest(req => req.url().endsWith('/admin/api/studio/loop/test'))
  await testPing.click()
  const body = (await request).postDataJSON()
  expect(body.agent).toBeUndefined()
  expect(body.yaml).toContain('/ping')
  expect(body.yaml).toContain('pong')
  expect(body.loop_source).toContain('loops.onText')
  await expect(page.getByText('Passed', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Mock scenario' }).selectOption({ label: 'Starter scenario' })
  await expect(page.getByText('Stale', { exact: true })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Stale' })).not.toContainText('pong')
  expect(writes).toEqual([])
})

test('custom code, compatibility guidance and large tool groups share the same editor', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await connectToMock(page)
  await page.route('**/admin/api/studio/catalog*', async route => {
    const body = await (await route.fetch()).json()
    body.catalog.standard_tools_digest = 'older'
    body.catalog.standard_loops_digest = 'older'
    await route.fulfill({ json: body })
  })
  await page.route('**/admin/api/studio/agents/helper*', async route => {
    const detail = await (await route.fetch()).json()
    await route.fulfill({ json: { ...detail, loop: '// af-prelude-version: 2\ntool.use("files")\n' + detail.loop } })
  })
  await page.reload()
  await page.goto('/#/agents/helper')
  const compose = page.getByRole('complementary', { name: 'Compose' })
  await expect(compose.getByRole('alert')).toContainText('matching Studio and Runtime')
  await expect(compose.getByRole('button', { name: 'Add tool' })).toBeDisabled()
  await expect(compose.getByText(/tools need the files capability/)).toBeInViewport()
  await expect(page.locator('.cm-content')).toBeEditable()
  await expect(compose.getByText('files.checkout')).toHaveCount(0)
  await compose.getByRole('button', { name: /Show all .* tools/ }).click()
  await expect(compose.getByText('files.checkout')).toBeVisible()
  await compose.getByRole('button', { name: 'Collapse Compose panel' }).click()
  await page.getByRole('button', { name: 'Compose', exact: true }).click()
  await expect(compose.getByText('files.checkout')).toBeVisible()
  await page.getByRole('tab', { name: 'Config' }).click()
  await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Apply & save', exact: true })).toHaveCount(1)
  await page.getByRole('tab', { name: 'Loop' }).click()
  await expect(page.locator('.cm-content')).toContainText('tool.use("files")')
  await expect(page.getByText('helper/config', { exact: true })).toHaveCount(0)
})

test('extracting a helper opens its source without changing the single-file entry name', async ({ page }) => {
  await connectToMock(page)
  await page.route('**/admin/api/studio/agents/helper*', async route => {
    const detail = await (await route.fetch()).json()
    await route.fulfill({ json: { ...detail, loop_entry: 'prototype.ts', loop_files: { 'prototype.ts': detail.loop } } })
  })
  await page.goto('/#/agents/helper')
  await expect(page.getByTitle('prototype.ts', { exact: true })).toHaveText('prototype.ts')
  await expect(page.getByLabel('Source file')).toHaveCount(0)
  await page.getByRole('button', { name: 'Extract helper', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Extract helper', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Source file' })).toHaveText('lib/helpers.ts')
  await expect(page.locator('.cm-content')).toContainText('export function helperStep')
  await page.getByRole('combobox', { name: 'Source file' }).click()
  await page.getByRole('option', { name: 'prototype.ts', exact: true }).click()
  await expect(page.locator('.cm-content')).toContainText('llm.chat')
  const picker = page.getByRole('combobox', { name: 'Source file' })
  await picker.press('Enter')
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
  await picker.press('Escape')
  await expect(picker).toHaveText('prototype.ts')
})

test('the compact catalog separates presets from individual tools and preserves selections', async ({ page }) => {
  await page.setViewportSize({ width: 410, height: 720 })
  await connectToMock(page)
  await page.goto('/#/new-agent?template=standard-chat-v1')
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'PUT') writes.push(req.url()) })
  await page.getByRole('button', { name: 'Add tool', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Standard tools' })
  const search = dialog.getByRole('textbox', { name: 'Search tools' })
  await search.fill('files.read')
  await dialog.getByRole('checkbox', { name: 'Select files.read', exact: true }).check()
  await search.fill('no such tool')
  await expect(dialog.getByText('No matching tools.')).toBeVisible()
  await dialog.getByRole('tab', { name: 'Presets' }).click()
  await expect(dialog.getByRole('heading', { name: 'preset.readonly' })).toBeVisible()
  await dialog.getByRole('checkbox', { name: 'files.read', exact: true }).uncheck()
  await dialog.getByRole('tab', { name: 'Tools' }).click()
  await expect(search).toHaveValue('no such tool')
  await expect(dialog.getByRole('button', { name: 'Add selected (1)' })).toBeInViewport()
  await dialog.getByRole('tab', { name: 'Presets' }).click()
  await expect(dialog.getByRole('checkbox', { name: 'files.read', exact: true })).not.toBeChecked()
  const review = dialog.getByRole('button', { name: 'Review changes (5)' })
  await expect(review).toBeInViewport()
  await review.click()
  await expect(page.getByRole('dialog')).toContainText('preset.readonly')
  await expect(page.getByRole('dialog')).toContainText('exclude')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.cm-content')).toContainText('loops.chat()')
  expect(writes).toEqual([])
})

test('recipe selection and comparison keep actions reachable on narrow screens', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await page.setViewportSize({ width: 480, height: 720 })
  await page.getByRole('button', { name: 'Recipes', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Loop recipes' })
  await dialog.getByRole('button', { name: 'Ask another agent' }).click()
  await expect(dialog.getByRole('heading', { name: 'Ask another agent' })).toBeInViewport()
  const review = dialog.getByRole('button', { name: 'Review changes' })
  await expect(review).toBeInViewport()
  await review.click()
  await expect(dialog.getByText('Before', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Insert recipe & scenario' })).toBeInViewport()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.cm-content')).toContainText('loops.chat()')
})

test('multiple tool selections use their own options and only change the draft', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/agents/helper')
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'PUT') writes.push(req.url()) })
  await page.getByRole('button', { name: 'Standard tools' }).click()
  const dialog = page.getByRole('dialog', { name: 'Standard tools' })
  await dialog.getByRole('tab', { name: 'Options' }).click()
  await dialog.getByLabel(/Options JSON/).fill('{"fixed":{"workspace":"notes"}}')
  await dialog.getByRole('checkbox', { name: 'Select files.read', exact: true }).check()
  await dialog.getByRole('button', { name: 'files.list', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'Select files.list', exact: true }).check()
  await dialog.getByRole('button', { name: 'Add selected (2)' }).click()
  const code = page.locator('.cm-content')
  await expect(code).toContainText('tool.use("files.list");')
  await expect(code).toContainText(/tool.use\("files.read".*notes/)
  expect(writes).toEqual([])
})

test('catalog scrolling stays inside the tool list and recipe preview', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await connectToMock(page)
  await page.goto('/#/new-agent?template=standard-chat-v1')
  const dialog = page.getByRole('dialog')
  const bounds = () => dialog.evaluate(el => el.getBoundingClientRect().top)
  await page.getByRole('button', { name: 'Add tool', exact: true }).click()
  const search = dialog.getByRole('textbox', { name: 'Search tools' })
  await search.hover()
  const top = await bounds()
  // Chromium ignores the escaped label overflow that WebKit counts, so
  // also verify the containing block stays within the catalog.
  expect(await dialog.locator('aside').evaluate(aside =>
    [...aside.querySelectorAll('.sr-only')].every(label => aside.contains(label.offsetParent)),
  )).toBe(true)
  await page.locator('[data-modal]').evaluate(el => { el.scrollTop = 900 })
  expect(await bounds()).toBe(top)
  const first = dialog.getByRole('button', { name: 'files.projects', exact: true })
  await first.hover()
  await page.mouse.wheel(0, 5000)
  await expect(first).not.toBeInViewport()
  await expect(search).toBeInViewport()
  await expect(dialog.getByRole('heading', { name: 'files.read', exact: true })).toBeInViewport()
  expect(await bounds()).toBe(top)
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1100, height: 680 })
  await page.getByRole('button', { name: 'Recipes', exact: true }).click()
  const title = dialog.getByRole('heading', { name: 'Text and attachments' })
  await title.hover()
  const recipeTop = await bounds()
  await page.mouse.wheel(0, 5000)
  await expect(title).not.toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Review changes' })).toBeInViewport()
  expect(await bounds()).toBe(recipeTop)
})

test('Models fits at desktop width and keeps narrow table scrolling separate from the editor', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.route('**/admin/api/models', route => route.fulfill({ json: {
    models: ['default', 'second'].map(name => ({
      name, provider: 'openai', model: 'gpt-4o-mini', in_runtime: true, in_file: true,
    })),
  } }))
  await connectToMock(page)
  await page.goto('/#/configuration/models')
  const table = page.locator('main .overflow-x-auto').filter({ has: page.getByText('second', { exact: true }) })
  await expect(table).toBeVisible()
  expect(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)

  await page.setViewportSize({ width: 1120, height: 480 })
  await table.evaluate(el => { el.scrollLeft = 60 })
  await page.getByRole('button', { name: 'New model' }).click()
  const dialog = page.getByRole('dialog', { name: 'New model' })
  await expect(dialog).toBeVisible()
  // Non-auto values disable the styled scrollbars and let WebKitGTK paint
  // its native overlay above the dialog, regardless of the dialog's z-index.
  await expect(table).toHaveCSS('scrollbar-width', 'auto')
  await expect(table).toHaveCSS('scrollbar-color', 'auto')
  const form = dialog.locator('.overflow-y-auto').first()
  await form.evaluate(el => { el.scrollTop = 100 })
  expect(await form.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(await table.evaluate(el => el.scrollLeft)).toBe(60)
})

test('Settings adapts to available width and keeps preferences and connection details accessible', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await connectToMock(page)
  await page.goto('/#/settings')
  const appearance = page.getByRole('heading', { name: 'Appearance', exact: true })
  const connection = page.getByRole('heading', { name: 'Connection', exact: true })
  await expect(connection).toBeInViewport()
  const left = await appearance.boundingBox()
  const right = await connection.boundingBox()
  expect(right!.x).toBeGreaterThan(left!.x + left!.width)
  expect(Math.abs(right!.y - left!.y)).toBeLessThan(5)
  const details = page.locator('details').filter({ hasText: 'Runtime details' })
  await expect(details).toHaveJSProperty('open', false)
  await details.locator('summary').click()
  await expect(details).toHaveJSProperty('open', true)
  const assist = page.getByRole('checkbox', { name: /Semantic assist/ })
  await assist.check()
  await page.reload()
  await expect(assist).toBeChecked()
  await page.setViewportSize({ width: 540, height: 800 })
  await expect.poll(async () => (await connection.boundingBox())!.x).toBe((await appearance.boundingBox())!.x)
  await expect(page.getByRole('radio', { name: 'Automatic', exact: true })).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByRole('radio', { name: 'English' }).click()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'English' })).toBeChecked()
  await expect(page.getByRole('slider')).toBeEnabled()
  await expect(page.getByText('token in localStorage').first()).toBeVisible()
})

test('Compose keeps history when a text draft grows a custom command', async ({ page }) => {
  await connectToMock(page)
  await page.goto('/#/new-agent?template=standard-chat-v1')
  await page.getByRole('combobox', { name: 'Behavior' }).selectOption('assistant')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('loops.assistant')
  await expect(dialog).toContainText('conversational')
  await expect(dialog).toContainText('memory')
  await dialog.getByRole('button', { name: 'Update draft', exact: true }).click()
  await page.getByLabel(/Recent turns/).fill('6')
  await page.getByRole('button', { name: 'Review changes', exact: true }).click()
  await dialog.getByRole('button', { name: 'Update draft', exact: true }).click()
  await page.getByRole('button', { name: 'Add a command' }).click()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Ask me anything.')
  await dialog.getByRole('button', { name: 'Review changes' }).click()
  await expect(dialog).toContainText('loops.respond(msg, { history: 6 })')
  await dialog.getByRole('button', { name: 'Update draft', exact: true }).click()
  await expect(page.getByLabel(/Recent turns/)).toHaveValue('6')
  await expect(page.getByRole('button', { name: 'Edit reply' })).toBeVisible()
})

async function administration(page: Page, identity: boolean, registration: 'invite' | 'open' = 'invite') {
  await page.route('**/admin/api/state', async route => {
    const response = await route.fetch()
    const state = await response.json()
    await route.fulfill({ response, json: { ...state, administration: {
      identity, registration, users_api: identity, bundles: identity, tenancy: true,
    } } })
  })
  await page.route('**/admin/api/groups', route => route.fulfill({ json: { groups: [] } }))
  await page.route('**/admin/api/pools', route => route.fulfill({ json: { pools: [
    { uuid: 'p1', name: 'engineering', owner: { group: 'g1' }, retention_days: 30, created_at: 12345, created_by: 'alice' },
  ] } }))
  await page.route('**/admin/api/pools/p1/grants', route => route.fulfill({ json: { grants: [
    { pool: 'p1', agent: 'helper', tenant: '*', mode: 'r' },
  ] } }))
}

test('identity off keeps independent registries available and stages a reviewed setup', async ({ page }) => {
  await administration(page, false)
  let writes = 0
  await page.route('**/admin/api/config*', route => route.fulfill({ json: {
    ok: true, mode: 'configdir', file: 'system.yaml', files: ['system.yaml'], path: '/mock/system.yaml',
    mtime: 123, raw: 'runtime:\n  identity: { enabled: false }\n  users: { enabled: false }\n', view: {},
  } }))
  page.on('request', request => {
    if (/admin\/api\/(users|config|runtime)/.test(request.url()) && request.method() !== 'GET') writes++
  })
  await connectToMock(page)
  await expect(page.locator('a[href="#/users"]')).toHaveCount(0)
  await page.goto('/#/access/tenancy')
  await expect(page.getByRole('heading', { name: 'Groups', exact: true })).toBeVisible()
  await page.goto('/#/shared-memory')
  await expect(page.getByText('engineering', { exact: true })).toBeVisible()
  await page.goto('/#/access/users?invite=1')
  await expect(page).toHaveURL(/configuration\/identity$/)
  await expect(page.getByRole('button', { name: /Invite|Import user/ })).toHaveCount(0)
  await page.getByRole('radio', { name: /Invite only/ }).check()
  await page.getByRole('button', { name: 'Review YAML changes' }).click()
  await expect(page.locator('.cm-content')).toContainText('registration: invite')
  await expect(page.getByText(/Draft · Invite only/)).toBeVisible()
  expect(writes).toBe(0)
})

test('registration policy controls user actions and old links never mint invites', async ({ page }) => {
  await administration(page, true, 'open')
  let invitations = 0
  page.on('request', request => { if (request.url().includes('/users/invites')) invitations++ })
  await connectToMock(page)
  await page.goto('/#/access/users?invite=1')
  await expect(page.getByRole('button', { name: /Import user/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0)
  expect(invitations).toBe(0)
})

test('agent memory links to its configured pool and keeps permission changes explicit', async ({ page }) => {
  await administration(page, true)
  await page.route('**/admin/api/studio/agents/helper*', async route => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({ response, json: { ...data, agent: { ...data.agent, memory: 'team', capabilities: ['memory'] } } })
  })
  await page.route('**/admin/api/studio/memory', route => route.fulfill({ json: { profiles: [
    { name: 'team', live: true, stores: [{ name: 'notes', backend: 'main', pool: 'engineering' }] },
  ] } }))
  await connectToMock(page)
  await page.getByRole('button', { name: 'Edit helper', exact: true }).click()
  await page.getByRole('tab', { name: 'Config', exact: true }).click()
  await expect(page.getByText(/every active member · read only/i)).toBeVisible()
  await page.getByRole('button', { name: 'engineering', exact: true }).click()
  await expect(page).toHaveURL(/shared-memory\?id=p1$/)
  await expect(page.getByRole('button', { name: 'Save permission' })).toBeDisabled()
  await page.goto('/#/users')
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
})

test('a shared-memory permission uses the selected user ID and starts read-only', async ({ page }) => {
  await administration(page, true)
  await page.route('**/admin/api/users', route => route.fulfill({ json: {
    users: [{ user_id: 'person-1', display_name: 'Alice' }],
  } }))
  const permissions: unknown[] = []
  await page.route('**/admin/api/pools/p1/grants', async route => {
    if (route.request().method() === 'PUT') permissions.push(route.request().postDataJSON())
    await route.fulfill({ json: { ok: true, grants: permissions } })
  })
  await connectToMock(page)
  await page.goto('/#/shared-memory?id=p1')
  await page.getByPlaceholder('agent', { exact: true }).fill('helper')
  const save = page.getByRole('button', { name: 'Save permission' })
  await expect(save).toBeDisabled()
  await page.getByRole('combobox', { name: 'Choose a user or audience' }).click()
  await page.getByRole('option', { name: /Alice/ }).click()
  await save.click()
  await expect.poll(() => permissions).toEqual([{ agent: 'helper', tenant: 'person-1', mode: 'r' }])
  await expect(save).toBeDisabled()
})

test('an older runtime with identity off shows setup instead of dead actions', async ({ page }) => {
  await page.route('**/admin/api/users', route => route.fulfill({
    status: 503, json: { error: 'the identity layer is not enabled (runtime.identity.enabled)' },
  }))
  await connectToMock(page)
  await page.goto('/#/users')
  await expect(page.getByRole('button', { name: /Import user|Invite/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Configure identity' }).click()
  await expect(page).toHaveURL(/configuration\/identity$/)
  await expect(page.getByRole('button', { name: 'Review YAML changes' })).toBeDisabled()
})

test('inspect one captured shell turn in Playground and Event Center', async ({ page }) => {
  await page.route('**/admin/api/state', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), studio_trace_details: true } })
  })
  await connectToMock(page)
  await page.goto('/#/playground?agent=helper')
  const capture = page.getByRole('button', { name: 'Capture details' })
  await capture.click()
  await page.getByRole('button', { name: 'Capture once' }).click()
  await expect(page.getByRole('button', { name: 'Capturing next turn' })).toBeVisible()
  await page.getByLabel('Message the agent').fill('check shell')
  const streamed = page.waitForResponse(r => r.url().endsWith('/admin/api/studio/chat'))
  await page.getByRole('button', { name: 'Send' }).click()
  const body = await (await streamed).text()
  const events = body.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)).trace).filter(Boolean)
  const first = events[0]
  await expect(capture).toBeVisible()

  const inspect = async () => {
    const row = page.getByRole('button', { name: /shell\.run.*Exit 6/ })
    await expect(row).toContainText('curl https://example.org')
    await row.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Failed', { exact: true })).toBeVisible()
    await expect(dialog.getByText('curl https://example.org', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Could not resolve host', { exact: true })).toBeVisible()
    await expect(dialog.getByText('curl', { exact: true })).toBeVisible()
    await expect(dialog.getByText(/"kind": "op.start"/)).toHaveCount(0)
    await dialog.getByText('Raw JSON').click()
    await expect(dialog.getByText(/"kind": "op.start"/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Done' }).click()
  }
  await inspect()
  await page.getByLabel('Message the agent').fill('ordinary message')
  const next = page.waitForRequest(r => r.url().endsWith('/admin/api/studio/chat'))
  await page.getByRole('button', { name: 'Send' }).click()
  expect((await next).postDataJSON().trace_details).toBeUndefined()

  await page.route('**/admin/api/studio/events*', route => route.fulfill({ json: { ok: true, events: [{
    id: first.turn, ts: 1700000000, direction: 'inbound', status: 'received', channel: 'studio',
    chat: first.thread, sender: 'operator', agent: first.agent, session_id: first.session, has_trace: true, outcome: 'answered',
  }] } }))
  await page.route('**/admin/api/studio/session-trace*', route => route.fulfill({ json: { ok: true, events } }))
  await page.goto('/#/events')
  await inspect()
})

test('exit 127 explains missing capture and lets the operator capture a thread', async ({ page }) => {
  await page.route('**/admin/api/state', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), studio_trace_details: true } })
  })
  await connectToMock(page)
  await page.goto('/#/playground?agent=helper')
  const send = async (text: string, captured: boolean) => {
    await page.getByLabel('Message the agent').fill(text)
    const next = page.waitForRequest(r => r.url().endsWith('/admin/api/studio/chat'))
    await page.getByRole('button', { name: 'Send' }).click()
    expect((await next).postDataJSON().trace_details).toBe(captured ? true : undefined)
    await expect(page.getByText('Echo (helper): ' + text, { exact: true })).toBeVisible()
  }
  await send('missing command', false)
  await page.getByRole('button', { name: /shell\.run.*Exit 127/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/Exit 127 usually/)).toBeVisible()
  await expect(dialog.getByText(/command and output weren’t recorded/)).toBeVisible()
  await expect(dialog.getByText('No stdout or stderr')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Capture details' }).click()
  await page.getByRole('button', { name: 'Capture this thread' }).click()
  await expect(dialog.getByText('Send another message to see details.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await send('verbose', true)
  await page.getByRole('button', { name: /shell\.run.*Exit 6/ }).click()
  const stdout = dialog.locator('pre').filter({ hasText: 'first line' })
  await expect(stdout).toContainText('last line')
  await expect(stdout).toContainText('…')
  await dialog.getByRole('button', { name: 'Show all recorded text' }).click()
  await expect(stdout).not.toContainText('…')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await send('again', true)
  await page.getByRole('button', { name: 'New thread' }).click()
  await send('fresh', false)
})

test('local details follow the workspace default with a per-thread opt-out', async ({ page }) => {
  await page.route('**/admin/api/state', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: {
      ...await response.json(), studio_trace_details: true, studio_trace_details_default: true,
    } })
  })
  await connectToMock(page)
  await page.goto('/#/playground?agent=helper')
  const active = page.getByRole('button', { name: 'Operation details on' })
  const capture = page.getByRole('button', { name: 'Capture details' })
  const send = async (text: string, override?: boolean) => {
    await page.getByLabel('Message the agent').fill(text)
    const req = page.waitForRequest(r => r.url().endsWith('/admin/api/studio/chat'))
    await page.getByRole('button', { name: 'Send' }).click()
    expect((await req).postDataJSON().trace_details).toBe(override)
    await expect(page.getByText('Echo (helper): ' + text, { exact: true })).toBeVisible()
  }
  await expect(active).toBeVisible()
  await send('workspace default')
  await active.click()
  await send('opted out', false)
  await capture.click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await send('still off', false)
  await capture.click()
  await page.getByRole('button', { name: 'Capture once' }).click()
  await send('single turn')
  await send('off again', false)
  await page.getByRole('button', { name: 'New thread' }).click()
  await expect(active).toBeVisible()
  await send('new thread default')
})
