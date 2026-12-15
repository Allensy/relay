import { test as base } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.ts'
import type { Host } from '../server/platform.ts'

export type Relay = { host: Host; port: number; url: string }
export const test = base.extend<{ relay: Relay }>({
  relay: async ({ page }, use) => {
    const home = mkdtempSync(join(tmpdir(), 'relay-browser-'))
    const host = { home, env: {}, platform: process.platform }
    const server = createApp(':memory:', host)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('Expected TCP socket')
      const { port } = address
      await use({ host, port, url: 'http://127.0.0.1:' + port })
    } finally {
      await page.goto('about:blank')
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
      rmSync(home, { recursive: true, force: true })
    }
  },
})
