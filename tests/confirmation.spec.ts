import { expect } from '@playwright/test'
import { integrations } from '../server/registry.ts'
import { test } from './relay-fixture.ts'

test('only confirmed workers enter counts, usage, feed, timeline and session details for every tool', async ({
  page,
  relay,
  request,
}) => {
  const at = Date.now() - 40000
  for (const { name: tool, id } of integrations.catalog) {
    const root = id === 'hermes' ? 'relay' : 'main'
    const events = [
      { agentId: root, kind: 'started', name: 'Main agent' },
      { agentId: '0d0947', kind: 'started', name: 'general-purpose', parentId: root },
      { agentId: '98de04', kind: 'completed', message: 'Orphan result', tokens: 900 },
      { agentId: '0d0947', kind: 'completed', tokens: 5 },
      { agentId: root, kind: 'completed', tokens: 10 },
      { agentId: 'a019ce', kind: 'failed', durationMs: 5100, tokens: 1000 },
    ]
    for (const [i, event] of events.entries()) {
      const response = await request.post(relay.url + '/api/v1/events', {
        data: { ...event, id: String(i), tool, sessionId: 'relay', at: at + i * 7000 },
      })
      expect(response.status()).toBe(201)
    }
  }
  await page.goto(relay.url + '/#Monitor')
  await expect(page.locator('.agent')).toHaveCount(integrations.catalog.length * 2)
  const unmatched = page.locator('main .unidentified')
  await expect(unmatched.locator('summary')).toContainText(
    integrations.catalog.length * 2 + ' events',
  )
  await unmatched.locator('summary').click()
  for (const { name } of integrations.catalog) {
    await page.getByLabel('Filter tools').selectOption(name)
    await expect(page.locator('.timeline .count')).toHaveText('2')
    await expect(page.locator('.group-link')).toHaveText('2 agents')
    await expect(page.locator('.agent.child')).toHaveCount(1)
    await expect(page.locator('.metric strong')).toHaveText(['0', '2', '0', '15'])
    await expect(page.locator('.feed')).not.toContainText('Orphan result')
    await expect(unmatched.locator('.event')).toHaveCount(2)
    await expect(unmatched).toContainText(name)
    await expect(unmatched).toContainText('98de04')
    await expect(unmatched).toContainText('a019ce')
    await page.getByTitle('View session').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.session-agent')).toHaveCount(2)
    await dialog.locator('summary').click()
    await expect(dialog.locator('.unidentified')).toContainText('Orphan result')
    await page.keyboard.press('Escape')
  }
  await page.getByTitle('List view').click()
  await expect(page.locator('.agent')).toHaveCount(2)
  await page.getByRole('link', { name: 'Sessions' }).click()
  await expect(page.locator('.session-row')).toHaveCount(integrations.catalog.length)
  await expect(page.locator('.session-row').filter({ hasText: '2 agents' })).toHaveCount(
    integrations.catalog.length,
  )
  await expect(
    page.locator('.session-row').filter({ hasText: '2 unidentified events' }),
  ).toHaveCount(integrations.catalog.length)
})

test('unmatched history is accessible on its own and replays exactly once on a late assignment', async ({
  page,
  relay,
  request,
}) => {
  const base = {
    tool: 'Custom',
    sessionId: 'external-session-with-a-long-provider-generated-identifier',
    agentId: 'task-42',
    message: 'Earlier result',
    kind: 'completed',
    id: 'result',
    tokens: 25,
    at: Date.now() - 360000,
  }
  const post = (fields = {}) =>
    request.post(relay.url + '/api/v1/events', { data: { ...base, ...fields } })
  expect((await post()).status()).toBe(201)
  expect((await post()).status()).toBe(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(relay.url + '/#Monitor')
  const unmatched = page.locator('.unidentified')
  await expect(unmatched.locator('summary')).toContainText('1 event')
  await expect(page.locator('.agent')).toHaveCount(0)
  await expect(page.locator('.metric strong')).toHaveText(['0', '0', '0', 'No usage reported'])
  await page.getByLabel('Time range').selectOption('5')
  await expect(unmatched).toHaveCount(0)
  await page.getByLabel('Time range').selectOption('15')
  await unmatched.locator('summary').click()
  await expect(unmatched).toContainText('Earlier result')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  const dispatch = await post({
    kind: 'assigned',
    id: 'assignment',
    at: Date.now(),
    tokens: undefined,
    message: 'Assigned by caller',
  })
  expect(dispatch.status()).toBe(201)
  await expect(unmatched).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.agent')).toHaveCount(1)
  await expect(page.locator('.metric strong')).toHaveText(['0', '1', '0', '25'])
  await page.locator('.agent').click()
  await expect(
    page.getByRole('dialog').locator('.event').filter({ hasText: 'Earlier result' }),
  ).toHaveCount(1)
})
