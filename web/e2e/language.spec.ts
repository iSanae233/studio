import { expect, test } from '@playwright/test'

test.describe('browser language', () => {
  test.use({ locale: 'zh-CN' })

  test('a fresh session starts in Simplified Chinese without saving an override', async ({ page }) => {
    await page.goto('/#/docs')
    await expect(page.locator('article h1')).toHaveText('快速入门')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
    expect(await page.evaluate(() => localStorage.getItem('sandclave-studio:language'))).toBeNull()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'language', { value: 'en-US' })
      Object.defineProperty(navigator, 'languages', { value: ['en-US', 'zh-CN'] })
    })
    await page.evaluate("window.dispatchEvent(new Event('languagechange'))")
    await expect(page.locator('article h1')).toHaveText('Quick start')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  })
})

test('desktop display language takes priority over an English webview until overridden', async ({ page }) => {
  await page.route('/', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace('</head>', '<meta name="studio-system-locale" content="zh_CN.UTF-8"></head>')
    await route.fulfill({ response, body })
  })
  await page.goto('/#/docs')
  await expect(page.locator('article h1')).toHaveText('快速入门')
  await page.evaluate(() => localStorage.setItem('sandclave-studio:language', 'en'))
  await page.reload()
  await expect(page.locator('article h1')).toHaveText('Quick start')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})
