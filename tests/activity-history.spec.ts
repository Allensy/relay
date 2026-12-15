import { expect } from '@playwright/test'
import { test } from './relay-fixture.ts'

test('activity history keeps timestamps aligned beside long messages', async ({
  page,
  request,
  relay,
}) => {
  const now = Date.now()
  const events = [
    { kind: 'started', message: 'Started' },
    {
      kind: 'activity',
      action: 'Bash',
      message: 'Finished Bash rg ' + 'long_path_segment/'.repeat(30),
    },
    { kind: 'completed', message: 'The README passed a read-only spot check. '.repeat(12) },
  ]
  for (const [i, event] of events.entries()) {
    const response = await request.post(relay.url + '/api/v1/events', {
      data: {
        ...event,
        tool: 'Custom',
        sessionId: 'history',
        agentId: 'worker',
        id: String(i),
        at: now - 3000 + i * 1000,
      },
    })
    expect(response.status()).toBe(201)
  }
  await page.goto(relay.url + '/#Monitor')
  await page.locator('.agent').click()
  const rows = page.getByRole('dialog').locator('.event')
  await expect(rows).toHaveCount(events.length)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const layout = await rows.evaluateAll((rows) =>
      rows.map((row) => {
        const text = document.createRange()
        text.selectNodeContents(row.querySelector('time')!)
        return {
          timestampLines: text.getClientRects().length,
          messageLeft: row.querySelector('div')!.getBoundingClientRect().left,
          overflows: row.scrollWidth > row.clientWidth,
        }
      }),
    )
    for (const row of layout) {
      expect(row.timestampLines).toBe(1)
      expect(row.messageLeft).toBe(layout[0].messageLeft)
      expect(row.overflows).toBe(false)
    }
  }
})
