import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.ts'
import type { AgentEvent } from '../src/events.ts'

test('split Copilot hooks and a transcript-only failure converge and survive a restart', async ({
  page,
  request,
}) => {
  const home = mkdtempSync(join(tmpdir(), 'relay-cross-'))
  const sessionId = randomUUID()
  const failed = randomUUID()
  const succeeded = randomUUID()
  const folder = join(home, '.copilot', 'session-state', sessionId)
  mkdirSync(folder, { recursive: true })
  const listen = async () => {
    const server = createApp(join(home, 'relay.sqlite'), {
      home,
      env: {},
      platform: process.platform,
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Expected TCP socket')
    const { port } = address
    return {
      port,
      url: 'http://127.0.0.1:' + port,
      close: async () => {
        await page.goto('about:blank')
        const closed = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await closed
      },
    }
  }
  let app = await listen()
  const hook = async (event: string, fields = {}) => {
    const child = execFile(process.execPath, [
      'server/bridge.ts',
      'copilot',
      '--event=' + event,
      '--port=' + app.port,
    ])
    const done = once(child, 'close')
    child.stdin!.end(JSON.stringify({ sessionId, ...fields }))
    expect((await done)[0]).toBe(0)
  }
  const unmatched = randomUUID()
  const verify = async () => {
    await page.goto(app.url + '/#Monitor')
    await expect(page.locator('.agent')).toHaveCount(3)
    await expect(page.locator('.group')).toHaveCount(1)
    await page.locator('.unidentified summary').click()
    await expect(page.locator('.unidentified .event')).toHaveCount(1)
    await expect(page.locator('.unidentified')).toContainText(unmatched)
    await expect(page.locator('.agent.root')).toHaveText(/Main agent/)
    await expect(
      page.locator('.child').filter({ hasText: 'explore' }).locator('.bar.failed'),
    ).toHaveCount(1)
    await expect(
      page.locator('.child').filter({ hasText: 'general-purpose' }).locator('.bar.completed'),
    ).toHaveCount(1)
    await expect(page.locator('.metric strong').first()).toHaveText('0')
    await expect(page.locator('.metric strong').nth(1)).toHaveText('2')
    await expect(page.locator('.metric strong').nth(2)).toHaveText('1')
    await page.locator('.agent.child').filter({ hasText: 'explore' }).click()
    await expect(page.getByRole('dialog').locator('.relation')).toHaveText(/Main agent/)
    await page.keyboard.press('Escape')
    const response = await request.get(app.url + '/api/v1/events')
    const { events }: { events: AgentEvent[] } = await response.json()
    expect(events.filter((e) => e.kind === 'failed')).toMatchObject([
      { sessionId, agentId: failed },
    ])
    expect(events.some((e) => e.sessionId === failed)).toBe(true)
    expect(JSON.stringify(events)).not.toContain('private')
    return events.length
  }
  try {
    const explore = { agentId: failed, agentType: 'explore', parentAgentId: sessionId }
    const general = { agentId: succeeded, agentType: 'general-purpose', parentAgentId: sessionId }
    await hook('userPromptSubmitted')
    await hook('subagentStart', explore)
    await hook('userPromptSubmitted', { ...explore, sessionId: failed, prompt: 'private' })
    // Copilot CLI may emit neither agentStop nor subagentStop on a model failure.
    writeFileSync(
      join(folder, 'events.jsonl'),
      JSON.stringify({
        type: 'subagent.failed',
        timestamp: new Date().toISOString(),
        agentId: failed,
        data: { error: 'private' },
      }) + '\n',
    )
    await hook('subagentStart', general)
    await hook('userPromptSubmitted', { ...general, sessionId: succeeded })
    await hook('agentStop', { ...general, sessionId: succeeded })
    await hook('subagentStop', general)
    await hook('subagentStop', { agentId: unmatched, parentAgentId: sessionId })
    await hook('agentStop')
    const count = await verify()
    await app.close()
    app = await listen()
    expect(await verify()).toBe(count)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
