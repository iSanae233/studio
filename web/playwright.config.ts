import { defineConfig, devices } from '@playwright/test'

const adminPort = process.env.MOCK_ADMIN_PORT || '18089'
const webPort = process.env.STUDIO_TEST_PORT || '4174'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env.PLAYWRIGHT_CHROME_PATH ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } } : {}),
      },
    },
  ],
  webServer: [
    {
      command: 'node e2e/mock-admin.mjs',
      url: `http://127.0.0.1:${adminPort}/healthz`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node server/serve.mjs',
      env: { PORT: webPort },
      url: `http://127.0.0.1:${webPort}/__af/__ping`,
      reuseExistingServer: !process.env.CI,
    },
  ],
})
