import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { exec, execFile } from 'node:child_process'
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import type { Inventory } from '../src/integrations'

test('monitor, inspect, search, filter and navigate sessions at desktop and mobile widths', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto('/')
  await expect(page.getByRole('switch')).not.toBeChecked()
  await expect(page.locator('.agent')).toHaveCount(0)
  await page.getByText('Explore demo').click()
  await expect(page.locator('.live')).toHaveText('Demo')
  await expect(page.locator('.agent')).toHaveCount(12)
  for (const width of [1440, 1024, 820, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(
      await page.locator('.label').evaluateAll((labels) =>
        labels.every((label) => {
          const rect = label.getBoundingClientRect(),
            row = label.closest('.row')!.getBoundingClientRect()
          return rect.left >= row.left && rect.right <= row.right
        }),
      ),
    ).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.agent').filter({ hasText: 'Auth refactor' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Replace the legacy token middleware')
  await expect(dialog).toContainText('68%')
  expect(
    await dialog
      .locator('.event')
      .first()
      .evaluate((row) => row.clientHeight),
  ).toBeLessThan(150)
  await dialog.getByText('Orchestrator').click()
  await expect(dialog).toContainText('Subagents')
  await page.keyboard.press('Escape')
  await page.getByTitle('List view').click()
  await expect(page.locator('.task-preview').nth(2)).toContainText(
    'Replace the legacy token middleware',
  )
  await page.getByTitle('Search agents').click()
  await page.locator('input').fill('failed')
  await expect(page.locator('.agent')).toHaveCount(1)
  await page.getByTitle('Close search').click()
  await page.getByLabel('Filter tools').selectOption('Codex')
  await expect(page.locator('.agent')).toHaveCount(4)
  await page.locator('.group-title').click()
  await expect(page.locator('.agent')).toHaveCount(0)
  await page.getByTitle('Pause feed').click()
  await expect(page.getByText('Feed paused')).toBeVisible()
  await page.getByTitle('Resume feed').click()
  await page.getByRole('link', { name: 'Sessions' }).click()
  await page.getByText('auth-service', { exact: false }).click()
  await expect(dialog).toContainText('Agent flow')
  await page.getByTitle('Close', { exact: true }).click()
  await page.getByRole('link', { name: 'Integrations' }).click()
  await page.getByRole('button', { name: 'Connect Hermes Agent' }).click()
  await expect(dialog).toContainText(join('.hermes', 'config.yaml'))
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('checkbox').check()
  await dialog.getByText('Install hooks').click()
  await expect(dialog.getByRole('status')).toContainText('Hooks saved')
  await dialog.getByTitle('Close').click()
  await page.reload()
  await page.getByRole('button', { name: 'Manage Hermes Agent' }).click()
  await expect(dialog.getByRole('checkbox')).toBeChecked()
  await dialog.getByText('Disconnect').click()
  await dialog.getByText('Confirm removal').click()
  await expect(dialog.getByRole('status')).toContainText('hooks removed')
  await dialog.getByTitle('Close').click()
  await page.getByText('View API').click()
  await expect(dialog.locator('pre')).toContainText('/api/v1/events')
  expect(errors).toEqual([])
})

test('submitted assignments, progress and final status reach the browser in real time', async ({
  page,
  request,
}) => {
  await page.goto('/')
  await expect(page.getByText('Connect your tools')).toBeVisible()
  const send = async (id: string, extra: object) => {
    const res = await request.post('/api/v1/events', {
      data: {
        id,
        tool: 'My Tool',
        sessionId: 'test-session',
        agentId: 'child-1',
        name: 'Research',
        kind: 'started',
        ...extra,
      },
    })
    expect(res.status()).toBe(201)
  }
  await send('a', { agentId: 'root', name: 'Driver' })
  await send('b', { parentId: 'root', instructions: 'Find API handlers' })
  await send('c', { parentId: 'root', agentId: 'child-2', instructions: 'Read changelog' })
  await expect(page.locator('.agent')).toHaveCount(3)
  await expect(page.locator('.metric').last()).toContainText('No usage reported')
  await page.locator('.agent').filter({ hasText: 'hild-1' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Find API handlers')
  await expect(dialog).not.toContainText('Read changelog')
  await send('d', { kind: 'activity', progress: 63, message: 'Found 4 handlers', tokens: 425 })
  await expect(dialog).toContainText('63%')
  await expect(dialog).toContainText('Found 4 handlers')
  await send('e', { kind: 'failed', message: 'Test failure' })
  await expect(dialog.locator('.badge')).toHaveText('failed')
  await page.reload()
  await expect(page.locator('.agent')).toHaveCount(3)
  await expect(page.locator('.metric').last()).toContainText('425')
})

test('installed Codex hooks report usage for each agent without capturing text', async ({
  page,
  request,
}) => {
  await page.goto('/#Integrations')
  const connect = page.getByRole('button', { name: 'Connect Codex' })
  await connect.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Install hooks' }).click()
  await expect(dialog.getByRole('status')).toContainText('Hooks saved')
  try {
    const inventory: Inventory = await (await request.get('/api/v1/integrations')).json()
    const file = inventory.tools.find((tool) => tool.id === 'codex')!.file
    const config = JSON.parse(readFileSync(file, 'utf8'))
    const parent = join(dirname(file), 'parent.jsonl')
    const child = join(dirname(file), 'child.jsonl')
    const usage = (total: number) =>
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { total_token_usage: { total_tokens: total } } },
      })
    const stopChild = { agent_id: 'child-usage', agent_type: 'Usage worker' }
    const hook = async (name: string, fields = {}) => {
      const command = exec(config.hooks[name][0].hooks[0].command)
      const done = once(command, 'close')
      command.stdin!.end(
        JSON.stringify({
          hook_event_name: name,
          session_id: 'usage-test',
          transcript_path: parent,
          last_assistant_message: 'Private reply',
          ...fields,
        }),
      )
      expect((await done)[0]).toBe(0)
    }
    await hook('SubagentStart', stopChild)
    await hook('Stop') // A missing transcript must not drop the event.
    // Resume a large existing thread. The first counter is the prompt baseline.
    writeFileSync(parent, usage(7_800_000))
    await hook('UserPromptSubmit')
    writeFileSync(parent, 'x'.repeat(1024 * 1024) + '\n' + usage(7_800_400) + '\n{"partial":')
    await hook('Stop')
    await hook('Stop')
    writeFileSync(
      parent,
      usage(7_800_600) + '\n{"type":"event_msg","payload":{"type":"token_count","info":null}}\n',
    )
    await hook('Stop')
    writeFileSync(
      child,
      JSON.stringify({
        type: 'token_usage_record',
        payload: {
          turn_token_usage: { total_tokens: 150 },
          thread_token_usage: { total_tokens: 150 },
          prompt: 'Private prompt',
        },
      }),
    )
    await hook('SubagentStop', { ...stopChild, agent_transcript_path: child })
    await hook('SubagentStop', { ...stopChild, agent_transcript_path: null })
    const history = await (await request.get('/api/v1/events')).text()
    const events = JSON.parse(history).events.filter(
      (e: { sessionId: string }) => e.sessionId === 'usage-test',
    )
    expect(events.map((e: { tokenTotal?: number }) => e.tokenTotal)).toEqual([
      undefined,
      undefined,
      7_800_000,
      7_800_400,
      7_800_400,
      7_800_600,
      150,
      undefined,
    ])
    expect(history).not.toMatch(/Private (reply|prompt)|transcript_path/)
    await dialog.getByTitle('Close').click()
    await page.getByRole('link', { name: 'Monitor', exact: true }).click()
    await page.getByLabel('Filter tools').selectOption('Codex')
    await expect(page.locator('.metric').last().locator('strong')).toHaveText('750')
    await page.locator('.agent').filter({ hasText: 'Usage worker' }).click()
    await expect(page.getByRole('dialog')).toContainText('150')
    await page.keyboard.press('Escape')

    // The next session writes a real rollout shape but never calls Stop.
    const session_id = randomUUID()
    const now = new Date()
    const folder = join(
      dirname(file),
      'sessions',
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    )
    mkdirSync(folder, { recursive: true })
    await hook('UserPromptSubmit', { session_id, turn_id: 'one', transcript_path: null })
    const running = page.locator('.metric').first().locator('strong')
    await expect(running).toHaveText('1')
    writeFileSync(
      join(folder, 'rollout-test-' + session_id + '.jsonl'),
      [
        usage(7_800_000),
        JSON.stringify({
          type: 'event_msg',
          timestamp: now.toISOString(),
          payload: { type: 'task_started', turn_id: 'one' },
        }),
        usage(7_800_123),
      ].join('\n') +
        '\n' +
        JSON.stringify({
          type: 'event_msg',
          timestamp: new Date().toISOString(),
          payload: { type: 'task_complete', turn_id: 'one' },
        }),
    )
    await expect(running).toHaveText('0', { timeout: 15000 })
    await expect(page.locator('.metric').last().locator('strong')).toHaveText('873')
    await hook('UserPromptSubmit', { session_id, turn_id: 'two', transcript_path: null })
    await expect(running).toHaveText('1')
    await expect(page.locator('.metric').last().locator('strong')).toHaveText('873')
  } finally {
    await request.post('/api/v1/integrations?tool=codex&action=disconnect&capture=false', {
      headers: { 'x-relay-setup': 'confirm', origin: new URL(page.url()).origin },
    })
  }
})

test('one shared setup guide covers a server-supplied catalog on desktop and mobile', async ({
  page,
}) => {
  await page.route('**/api/v1/integrations', async (route) => {
    const res = await route.fetch()
    const inventory = await res.json()
    inventory.catalog.push({
      id: 'example',
      name: 'Example',
      description: 'One more source',
      next: 'Enable example events.',
    })
    await route.fulfill({ json: { ...inventory, local: false, tools: [] } })
  })
  await page.goto('/#Integrations')
  await expect(page.getByRole('button', { name: 'Setup guide' })).toHaveCount(1)
  await expect(page.locator('.activation')).toHaveCount(7)
  await expect(page.getByText('Enable example events.')).toBeVisible()
  await expect(page.locator('.activation').filter({ hasText: 'hermes chat' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Connect Example' })).toHaveCount(0)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await page.getByRole('button', { name: 'Setup guide' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Start Relay locally')
    await expect(dialog).toContainText('Connect your tools')
    await expect(dialog).toContainText('Confirm activity')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('live monitor reports usage, missing stops and unknown activity across providers', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 620, height: 854 })
  await page.goto('/#Monitor')
  const inventory: Inventory = await (await request.get('/api/v1/integrations')).json()
  const home = dirname(dirname(inventory.tools.find((t) => t.id === 'claude')!.file))
  const id = randomUUID()
  const hook = async (provider: string, hook_event_name: string, fields = {}) => {
    const child = execFile(process.execPath, ['server/bridge.ts', provider, '--port=3107'])
    const done = once(child, 'close')
    child.stdin!.end(
      JSON.stringify({ session_id: id, hook_event_name, prompt: 'private text', ...fields }),
    )
    expect((await done)[0]).toBe(0)
  }
  await hook('claude', 'UserPromptSubmit')
  await hook('hermes', 'pre_llm_call')
  await hook('hermes', 'post_api_request', {
    extra: { api_request_id: 'first', usage: { prompt_tokens: 60, completion_tokens: 5 } },
  })
  await hook('hermes', 'on_session_end', { extra: { completed: true } })
  await hook('cursor', 'beforeSubmitPrompt')
  await hook('copilot', 'userPromptSubmitted')
  const timestamp = new Date().toISOString()
  function file(parts: string[], ...rows: object[]) {
    const path = join(home, ...parts)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  }
  file(
    ['.claude', 'projects', 'repo', id + '.jsonl'],
    {
      type: 'assistant',
      timestamp: new Date(Date.now() - 3600000).toISOString(),
      message: { id: 'old', usage: { total_tokens: 7_800_000 } },
    },
    {
      type: 'assistant',
      timestamp,
      message: {
        id: 'msg',
        stop_reason: 'end_turn',
        usage: { input_tokens: 42, output_tokens: 4 },
        content: 'private text',
      },
    },
  )
  file(['.cursor', 'projects', 'repo', 'agent-transcripts', id, id + '.jsonl'], {
    type: 'turn_ended',
    status: 'success',
    timestamp,
  })
  file(
    ['.copilot', 'session-state', id, 'events.jsonl'],
    {
      type: 'session.usage_record',
      id: 'req',
      timestamp,
      data: { usage: { inputTokens: 85, outputTokens: 7 } },
    },
    { type: 'session.idle', timestamp },
  )
  const filter = page.getByLabel('Filter tools')
  const tokens = page.locator('.metric').last()
  await expect(tokens).toContainText('Partial')
  for (const [tool, total] of [
    ['Claude Code', '46'],
    ['Hermes Agent', '65'],
    ['Cursor', 'No usage reported'],
    ['VS Code · Copilot', '92'],
  ]) {
    await filter.selectOption(tool)
    // A zero running count can also mean that no events have arrived yet.
    // Wait for a positive outcome across the ten-second recovery poll.
    await expect(page.locator('.metric').nth(1).locator('strong'), tool).toHaveText('1', {
      timeout: 15000,
    })
    await expect(page.locator('.metric').first().locator('strong'), tool).toHaveText('0')
    await expect(tokens.locator('strong')).toHaveText(total)
  }
  expect(await (await request.get('/api/v1/events')).text()).not.toContain('private text')
  await request.post('/api/v1/events', {
    data: {
      tool: 'Cursor',
      id: 'stale',
      sessionId: 'old',
      agentId: 'main',
      kind: 'started',
      at: Date.now() - 360000,
    },
  })
  await filter.selectOption('Cursor')
  await expect(page.locator('.metric').first()).toContainText('1 unknown')
  await expect(page.locator('.bar.unknown')).toHaveCount(1)
  await hook('claude', 'UserPromptSubmit')
  await filter.selectOption('Claude Code')
  await expect(page.locator('.metric').first().locator('strong')).toHaveText('1')
  await expect(tokens.locator('strong')).toHaveText('46')
  await hook('claude', 'SubagentStop', { agent_id: 'a70301e80a154b6' })
  await hook('claude', 'SubagentStop', { agent_id: 'a9578c2df6b1a038c', duration_ms: 180 })
  await hook('claude', 'SubagentStop', { agent_id: 'a352e006b80a50', duration_ms: 5100 })
  const children = page.locator('.agent.child')
  await expect(page.locator('.agent.root')).toHaveCount(1)
  const unmatched = page.locator('.unidentified')
  await expect(unmatched.locator('summary')).toContainText('3 events')
  await expect(children).toHaveCount(0)
  await unmatched.locator('summary').click()
  await expect(unmatched).toContainText('a70301e80a154b6')
  await expect(unmatched).toContainText('Reported duration <1s')
  await expect(unmatched).toContainText('Reported duration 5s')
  // Claude may send the dispatch result after the worker's stop.
  for (const agentId of ['a70301e80a154b6', 'a9578c2df6b1a038c', 'a352e006b80a50']) {
    await hook('claude', 'PostToolUse', { tool_name: 'Agent', tool_response: { agentId } })
  }
  await expect(unmatched).toHaveCount(0)
  await expect(children).toHaveCount(3)
  await expect(children.locator('.label')).toHaveText(['Unknown', '<1s', '5s'])
  await children.first().click()
  await expect(page.getByRole('dialog')).toContainText('No start time or duration')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTitle('List view').click()
  await expect(children.first().locator('.list-info')).toContainText('Unknown')
  await expect(page.locator('.agent.root .list-info')).toContainText('46')
  await expect(tokens.locator('strong')).toHaveText('46')
})
