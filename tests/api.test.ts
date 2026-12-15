import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { createApp } from '../server/app.ts'
import { projectEvents, type AgentEvent } from '../src/events.ts'

async function listen(file: string) {
  const server = createApp(file)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('Expected TCP')
  const url = 'http://127.0.0.1:' + addr.port + '/api/v1/events'
  return {
    url,
    port: String(addr.port),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
test('HTTP rejects malformed and cross-origin submissions, deduplicates retries and persists across restarts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-test-'))
  const file = join(dir, 'test.sqlite')
  let app = await listen(file)
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true })
  })
  const event = {
    tool: 'Test',
    kind: 'started',
    id: '1',
    agentId: 'a',
    sessionId: 's1',
    tokens: 123,
  }
  const post = (body: object, headers = {}) =>
    fetch(app.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  assert.equal((await post({})).status, 400)
  assert.equal((await post(event, { origin: 'http://other.test' })).status, 403)
  assert.equal((await post(event)).status, 201)
  assert.equal((await post(event)).status, 200)
  assert.equal((await post({ ...event, sessionId: 's2' })).status, 201)
  await app.close()
  app = await listen(file)
  const page = await (await fetch(app.url)).json()
  assert.equal(page.events.length, 2)
  assert.equal(page.events[0].tokens, 123)
  assert.equal((await (await fetch(app.url + '?after=1')).json()).events[0].sessionId, 's2')
})

test('bridge CLI accepts native hook JSON through stdin and captures subsequent tool progress', async (t) => {
  const app = await listen(':memory:')
  t.after(() => app.close())
  for (const provider of ['codex', 'claude']) {
    for (const hook_event_name of ['SubagentStart', 'PreToolUse', 'SubagentStop']) {
      const child = execFile(process.execPath, ['server/bridge.ts', provider, '--capture-text'], {
        env: { ...process.env, RELAY_PORT: app.port },
      })
      const done = once(child, 'close')
      child.stdin!.end(
        JSON.stringify({
          hook_event_name,
          agent_type: 'Explore',
          agent_id: 'agent-42',
          session_id: 'session-3',
          tool_name: 'Read',
          tool_input: { file_path: 'app.ts' },
          last_assistant_message: 'Done',
        }),
      )
      assert.equal((await done)[0], 0)
    }
  }
  const events: AgentEvent[] = (await (await fetch(app.url)).json()).events
  const sessions = projectEvents(events)
  assert.equal(sessions.length, 2)
  for (const s of sessions) {
    assert.equal(s.agents[0].status, 'completed')
    assert.equal(s.agents[0].events[1].message, 'Started Read app.ts')
    assert.equal(s.agents[0].events[2].message, 'Done')
  }
})

test('Codex JSONL pipe records child dispatch and state changes as the CLI emits them', async (t) => {
  const app = await listen(':memory:')
  t.after(() => app.close())
  const child = execFile(process.execPath, ['server/bridge.ts', 'codex-json', '--capture-text'], {
    env: { ...process.env, RELAY_PORT: app.port },
  })
  const done = once(child, 'close')
  const item = {
    type: 'collab_tool_call',
    sender_thread_id: 'session',
    receiver_thread_ids: ['child'],
    status: 'completed',
  }
  const lines = [
    { type: 'thread.started', thread_id: 'session' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { ...item, tool: 'spawn_agent', prompt: 'Write tests' } },
    {
      type: 'item.completed',
      item: {
        ...item,
        tool: 'wait',
        agents_states: { child: { status: 'completed', message: 'Tests passed' } },
      },
    },
    { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } },
  ]
  child.stdin!.end(lines.map((line) => JSON.stringify(line)).join('\n'))
  assert.equal((await done)[0], 0)
  const events = (await (await fetch(app.url)).json()).events
  const [root, worker] = projectEvents(events)[0].agents
  assert.equal(worker.instructions, 'Write tests')
  assert.equal(worker.status, 'completed')
  assert.equal(root.tokens, 12)
})

test('config generator prints valid hook JSON with the correct executable and privacy option', async () => {
  for (const provider of ['codex', 'claude']) {
    const cli = execFile(process.execPath, ['server/config.ts', provider, '--capture-text'])
    let result = ''
    cli.stdout!.on('data', (data) => {
      result += data
    })
    assert.equal((await once(cli, 'close'))[0], 0)
    const command = JSON.parse(result).hooks.SubagentStart[0].hooks[0].command
    assert.ok(command.includes('bridge.ts'))
    assert.ok(command.endsWith(provider + ' --relay-monitor --port=3000 --capture-text'))
    assert.ok(!command.includes('/absolute/path/to'))
  }
})
