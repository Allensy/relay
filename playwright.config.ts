import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  use: {
    baseURL: 'http://127.0.0.1:3107',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: 'node tests/browser-server.ts',
    url: 'http://127.0.0.1:3107',
    env: { HOST: '127.0.0.1', PORT: '3107', RELAY_DB: ':memory:' },
  },
})
