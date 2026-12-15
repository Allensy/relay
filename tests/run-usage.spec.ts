import { expect } from '@playwright/test'
import { test } from './relay-fixture.ts'

test('agent details retain run usage across windows and show live increments', async ({
  page,
  request,
  relay,
}) => {
  const now = Date.now()
  const post = async (id: string, kind: string, age: number, tokens?: number) => {
    const response = await request.post(relay.url + '/api/v1/events', {
      data: {
        tool: 'Custom',
        sessionId: 'test',
        agentId: 'worker',
        id,
        kind,
        at: now - age,
        tokens,
      },
    })
    expect(response.ok()).toBe(true)
  }
  await post('one', 'started', 780000, 200)
  await post('stop', 'completed', 720000)
  await post('two', 'started', 420000, 100)
  await post('recent', 'activity', 1000, 25)
  await page.goto(relay.url + '/#Monitor')
  await page.getByLabel('Time range').selectOption('5')
  await page.locator('.agent').click()
  const dialog = page.getByRole('dialog')
  const run = dialog.locator('.properties span').filter({ hasText: 'This run' })
  await expect(run.locator('b')).toHaveText('125')
  await expect(dialog.getByText('Tokens · 5 min').locator('b')).toHaveText('25')
  await post('last', 'completed', 0, 5)
  await expect(run.locator('b')).toHaveText('130')
  await page.keyboard.press('Escape')
  await page.getByLabel('Time range').selectOption('15')
  await page.locator('.agent').click()
  await expect(run.locator('b')).toHaveText('130')
  await expect(dialog.getByText('Tokens · 15 min').locator('b')).toHaveText('330')
  await page.keyboard.press('Escape')
  const help = page.getByRole('button', { name: 'How tokens are counted' })
  await help.hover()
  await expect(page.getByRole('tooltip')).toContainText('cache reads')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await help.focus()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await help.click()
  await expect(page.getByRole('tooltip')).toBeVisible()
  expect(
    await page
      .getByRole('tooltip')
      .evaluate(
        (e) =>
          e.getBoundingClientRect().left >= 0 &&
          e.getBoundingClientRect().right <= window.innerWidth,
      ),
  ).toBe(true)
  await page.getByRole('heading', { name: 'Agent monitor' }).click()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
})
