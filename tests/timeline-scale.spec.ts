import { expect } from '@playwright/test'
import { test } from './relay-fixture.ts'

for (const width of [1280, 390]) {
  test(`timeline bars show the visible duration at each time scale on a ${width}px viewport`, async ({
    page,
    relay,
    request,
  }) => {
    await page.setViewportSize({ width, height: 850 })
    const now = Date.now()
    await page.clock.setFixedTime(now)
    const runs = [
      { name: 'Long run', seconds: 660, endAgo: 30 },
      { name: 'Short run', seconds: 14, endAgo: 0 },
    ]
    for (const { name, seconds, endAgo } of runs) {
      for (const [kind, age] of [
        ['started', seconds + endAgo],
        ['completed', endAgo],
      ] as const) {
        const response = await request.post(relay.url + '/api/v1/events', {
          data: {
            tool: 'Custom',
            sessionId: 'scale',
            agentId: name,
            name,
            id: name + kind,
            kind,
            at: now - age * 1000,
          },
        })
        expect(response.status()).toBe(201)
      }
    }
    await page.goto(relay.url + '/#Monitor')
    for (const minutes of [1440, 15, 5]) {
      await page.getByLabel('Time range').selectOption(String(minutes))
      for (const { name, seconds, endAgo } of runs) {
        const row = page.locator('.agent').filter({ hasText: name })
        const bar = row.locator('.bar')
        await expect(bar).toHaveText(seconds === 14 ? '14s' : '11m 00s')
        const trackBox = (await row.locator('.track').boundingBox())!
        const barBox = (await bar.boundingBox())!
        const end = trackBox.width * (1 - endAgo / (60 * minutes))
        const start = Math.max(0, end - (trackBox.width * seconds) / (60 * minutes))
        const visibleWidth = Math.max(1, end - start)
        expect(Math.abs(barBox.width - visibleWidth)).toBeLessThan(0.1)
        expect(Math.abs(barBox.x + barBox.width - trackBox.x - end)).toBeLessThan(1)
      }
    }
    await page.locator('.agent').filter({ hasText: 'Short run' }).click()
    await expect(page.getByRole('dialog')).toContainText('14s')
  })
}
