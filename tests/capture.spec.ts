import { expect, test as base } from '@playwright/test'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { createApp } from '../server/app.ts'
import type { Host } from '../server/platform.ts'
import { integrations } from '../server/registry.ts'

type Relay = { host: Host; port: number; url: string }
const test = base.extend<{ relay: Relay }>({
  relay: async ({ page }, use) => {
    const home = mkdtempSync(join(tmpdir(), 'relay-capture-'))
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

// Use the flags installed in the tool's actual settings file, including the capture opt-in.
async function promptHook({ host, port }: Relay, id: string, session: string, prompt: string) {
  const event = {
    codex: 'UserPromptSubmit',
    claude: 'UserPromptSubmit',
    cursor: 'beforeSubmitPrompt',
    copilot: 'userPromptSubmitted',
    hermes: 'pre_llm_call',
  }[id]
  if (!event) throw Error('Missing prompt fixture for ' + id)
  const file = integrations.scan(host, port).find((t) => t.id === id)!.file
  const entry = parse(readFileSync(file, 'utf8')).hooks[event][0]
  const command: string = entry.hooks?.[0].command ?? entry.command
  const args = command.slice(command.indexOf('--relay-monitor')).split(' ')
  const child = execFile(process.execPath, ['server/bridge.ts', id, ...args])
  const done = once(child, 'close')
  child.stdin!.end(
    JSON.stringify({
      hook_event_name: event,
      session_id: session,
      sessionId: session,
      conversation_id: session,
      prompt,
      extra: { user_message: prompt },
    }),
  )
  expect((await done)[0]).toBe(0)
}

for (const { id, name, next } of integrations.catalog) {
  test(
    name + ' enables capture from agent details for future prompts only',
    async ({ page, relay, request }) => {
      const { host, port, url } = relay
      for (const tool of integrations.catalog)
        integrations.change(host, port, tool.id, 'connect', false)
      await promptHook(relay, id, 'previous', 'Keep this private')
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(url + '/#Monitor')
      await page.locator('.agent').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Instruction capture is off for ' + name)
      await expect(dialog).toContainText('plain text on this computer')
      await expect(dialog).not.toContainText('Keep this private')
      expect(
        await dialog.locator('.sheet-body').evaluate((e) => e.scrollWidth <= e.clientWidth),
      ).toBe(true)
      const enable = dialog.getByRole('button', { name: 'Enable capture' })
      if (id === 'claude') {
        const endpoint = '**/api/v1/integrations?*'
        await page.route(endpoint, (route) =>
          route.fulfill({ status: 409, json: { error: 'Settings are locked' } }),
        )
        await enable.click()
        await expect(dialog.getByRole('alert')).toHaveText('Settings are locked')
        await page.unroute(endpoint)
      }
      expect(integrations.scan(host, port).some((t) => t.capture)).toBe(false)
      await enable.click()
      await expect(dialog.getByRole('status')).toContainText('Capture is on for ' + name)
      await expect(dialog).toContainText(next)
      expect(
        integrations
          .scan(host, port)
          .filter((t) => t.capture)
          .map((t) => t.id),
      ).toEqual([id])
      await page.reload()
      await page.locator('.agent').click()
      await expect(dialog).toContainText('No instructions were recorded for this task')
      await promptHook(relay, id, 'future', 'Review the checkout tests')
      await expect(page.locator('.agent')).toHaveCount(2)
      await expect(dialog).not.toContainText('Review the checkout tests')
      await page.keyboard.press('Escape')
      await page.locator('.group:has([title="future"]) + .agent').click()
      await expect(dialog.locator('.block')).toHaveText('Review the checkout tests')
      const history = await request.get(url + '/api/v1/events')
      expect(await history.text()).not.toContain('Keep this private')
    },
  )
}

test('hosted, custom and stream sessions explain where to configure capture', async ({
  page,
  relay,
  request,
}) => {
  const { url } = relay
  const open = async (tool: string, id: string) => {
    const result = await request.post(url + '/api/v1/events', {
      data: { tool, id, sessionId: id, agentId: 'main', kind: 'started', name: id },
    })
    expect(result.ok()).toBe(true)
    await page.locator('.agent').filter({ hasText: id }).click()
  }
  await page.goto(url + '/#Monitor')
  const dialog = page.getByRole('dialog')
  await open('My agent', 'custom-run')
  await expect(dialog).toContainText('The sender can include')
  await expect(dialog.locator('.primary')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await open('Codex', 'codex-json-run')
  await expect(dialog).toContainText('--capture-text')
  await expect(dialog.locator('.primary')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.route('**/api/v1/integrations', (route) =>
    route.fulfill({ json: { local: false, tools: [], catalog: integrations.catalog } }),
  )
  await open('Cursor', 'hosted-run')
  await expect(dialog).toContainText('Open Relay on the computer running Cursor')
  await expect(dialog.locator('.primary')).toHaveCount(0)
})

test('a failed scan offers retry and keeps previously captured instructions visible', async ({
  page,
  relay,
}) => {
  const { host, port, url } = relay
  integrations.change(host, port, 'cursor', 'connect', true)
  await promptHook(relay, 'cursor', 'past', 'A previously recorded prompt')
  integrations.change(host, port, 'cursor', 'disconnect', false)
  await page.goto(url + '/#Monitor')
  const endpoint = '**/api/v1/integrations'
  await page.route(endpoint, (route) => route.fulfill({ status: 503 }))
  await page.locator('.agent').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('alert')).toContainText('couldn’t check')
  await expect(dialog).toContainText('A previously recorded prompt')
  await expect(dialog.locator('.primary')).toHaveCount(0)
  await page.unroute(endpoint)
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await dialog.getByRole('button', { name: 'Install hooks and enable capture' }).click()
  await expect(dialog).toContainText('Capture is on for Cursor')
  await expect(dialog).toContainText('A previously recorded prompt')
})
