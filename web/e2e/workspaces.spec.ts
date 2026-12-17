import { expect, test } from '@playwright/test'

const mock = 'http://127.0.0.1:' + (process.env.MOCK_ADMIN_PORT || '18089')

test('desktop starts, restores, previews, deploys and stops a workspace without saving tokens', async ({ page }) => {
  let created = false
  let running = false
  let opened = 0
  const uploads: { path: string; payload: Record<string, unknown> }[] = []
  await page.route('**/__af/__ping', (route) => route.fulfill({ json: { ok: true, proxy: true, shell: 'wails', platform: 'linux' } }))
  await page.route('**/__af/__desktop/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (!path.includes('/workspaces')) return route.fulfill({ json: { ok: true, available: false } })
    if (path.endsWith('/create')) created = running = true
    if (path.endsWith('/open')) { running = true; opened++ }
    if (path.endsWith('/stop')) running = false
    return route.fulfill({ json: { available: true, version: 'fixture', background: false,
      items: created ? [{ name: 'personal', path: '/tmp/personal', running }] : [] } })
  })
  await page.route('**/__af/admin/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const headers = req.headers()
    if (headers['x-af-target'] === 'studio://personal') {
      expect(headers.authorization).toBeUndefined()
    } else {
      expect(headers['x-af-target']).toBe('https://cell.example.test')
      expect(headers.authorization).toBe('Bearer cloud-test-token')
      if (path.endsWith('/state')) return route.fulfill({ json: { ok: true, cell: { id: 'test-cell' }, config_store: 'cell', can_import_agent: true } })
      if (req.method() === 'POST') {
        uploads.push({ path, payload: req.postDataJSON() })
        return route.fulfill({ json: { ok: true, applied: true, persisted: true } })
      }
    }
    return route.continue({ headers: { ...headers, 'x-af-target': mock, authorization: 'Bearer test-admin-token' } })
  })
  await page.goto('/')
  const remote = page.getByRole('button', { name: 'Connect to Cloud or a self-hosted runtime' })
  await expect(remote).toHaveAttribute('aria-expanded', 'false')
  await remote.click()
  await expect(page.getByPlaceholder('ADMIN_TOKEN or an operator token')).toBeVisible()
  await remote.click()
  await page.getByRole('button', { name: 'Start locally' }).click()
  await expect(page).toHaveURL(/#\/overview$/)
  await page.reload()
  await expect(page.getByText('helper').first()).toBeVisible()
  expect(opened).toBe(1)
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Deploy to Sandclave Cloud' }).click()
  await page.getByLabel('Cloud runtime URL').fill('https://cell.example.test')
  await page.getByLabel('Cell access token').fill('cloud-test-token')
  await page.getByRole('button', { name: 'Check destination' }).click()
  await page.getByRole('button', { name: 'Review source' }).click()
  expect(uploads).toEqual([])
  await page.getByText(/I reviewed this source/).click()
  await page.getByRole('button', { name: 'Validate in Cloud' }).click()
  await page.getByRole('button', { name: 'Create and activate' }).click()
  await expect(page.getByText(/Created and activated helper/)).toBeVisible()
  expect(uploads.map((u) => u.path)).toEqual(['/__af/admin/api/studio/agents/validate', '/__af/admin/api/studio/agents'])
  expect(uploads[1].payload).toEqual({ ...uploads[0].payload, persist: true, apply: true, force: false })
  expect(JSON.stringify(uploads)).not.toContain('/mock/')
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('cloud-test-token')
  await page.getByRole('button', { name: 'Stop personal?' }).click()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible()
  expect(running).toBe(false)
})
