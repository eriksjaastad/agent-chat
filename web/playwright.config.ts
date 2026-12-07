import { defineConfig, devices } from '@playwright/test'

// Browser tests of the built window against a throwaway server (e2e/serve.py). Run: npm run e2e
const port = Number(process.env.E2E_PORT) || 8091

export default defineConfig({
  testDir: 'e2e',
  retries: 0,
  use: { baseURL: `http://127.0.0.1:${port}`, ...devices['Desktop Chrome'] },
  webServer: {
    command: 'uv run --project .. python e2e/serve.py',
    env: { E2E_PORT: String(port) },
    url: `http://127.0.0.1:${port}/health`,
    reuseExistingServer: false,
  },
})
