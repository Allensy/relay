import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { integrations } from '../server/registry.ts'
import { projectEvents, type AgentEvent } from '../src/events.ts'

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'relay-recovery-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const env = { CODEX_HOME: join(home, 'codex'), CODEX_SQLITE_HOME: join(home, 'index') }
  mkdirSync(env.CODEX_SQLITE_HOME)
  const host = { home, env, platform: process.platform }
  const sessionId = randomUUID()
  const at = Date.now() - 5000
  const date = new Date(at)
  const folder = join(
    env.CODEX_HOME,
    'sessions',
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  )
  mkdirSync(folder, { recursive: true })
  const path = join(folder, 'rollout-test-' + sessionId + '.jsonl')
  const start: AgentEvent = {
    ...integrations.fromHook('codex', {
      session_id: sessionId,
      hook_event_name: 'UserPromptSubmit',
      turn_id: 'first',
    })[0],
    at,
  }
  function marker(type: string, delta: number, turn_id = 'first') {
    return JSON.stringify({
      type: 'event_msg',
      timestamp: new Date(at + delta).toISOString(),
      payload: { type, turn_id, last_agent_message: 'private reply' },
    })
  }
  const recover = (events: AgentEvent[]) => integrations.recover(host, () => events)
  return { host, env, path, start, marker, recover }
}

test('Codex recovers an idle turn after restart and keeps child usage separate', async (t) => {
  const { host, env, path, start, marker } = fixture(t)
  const child = randomUUID()
  const index = new DatabaseSync(join(env.CODEX_SQLITE_HOME, 'state_5.sqlite'))
  index.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT, tokens_used INTEGER)')
  const insert = index.prepare('INSERT INTO threads VALUES (?,?,?)')
  insert.run(start.sessionId, path, 123)
  insert.run(child, path, 44) // A parent rollout must never end the child.
  insert.run(randomUUID(), path, 999)
  index.close()
  writeFileSync(path, marker('task_complete', 2000))
  const db = join(host.home, 'relay.sqlite')
  async function listen(address: string) {
    const app = createApp(db, host)
    app.listen(0, address)
    await once(app, 'listening')
    const addr = app.address()
    assert.ok(addr && typeof addr === 'object')
    return {
      url: 'http://127.0.0.1:' + addr.port + '/api/v1/events',
      close: () => new Promise<void>((resolve) => app.close(() => resolve())),
    }
  }
  let app = await listen('0.0.0.0')
  try {
    for (const event of [start, { ...start, agentId: child, id: 'child' }]) {
      const r = await fetch(app.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      })
      assert.equal(r.status, 201)
    }
    assert.equal((await (await fetch(app.url)).json()).events.length, 2)
    await app.close()
    app = await listen('127.0.0.1')
    const body = await (await fetch(app.url)).text()
    assert.doesNotMatch(body, /private reply|rollout-test|transcript/)
    const { events, cursor } = JSON.parse(body)
    const [main, worker] = projectEvents(events)[0].agents
    assert.equal(main.status, 'completed')
    assert.equal(main.end, start.at + 2000)
    assert.equal(main.tokens, 123)
    assert.equal(worker.status, 'running')
    assert.equal(worker.tokens, 44)
    await app.close()
    app = await listen('127.0.0.1')
    assert.deepEqual((await (await fetch(app.url + '?after=' + cursor)).json()).events, [])
  } finally {
    await app.close()
  }
})

test('Codex updates live usage without ending a new or mismatched turn', async (t) => {
  const { path, start, marker, recover } = fixture(t)
  const usage = JSON.stringify({
    type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 321 } } },
  })
  writeFileSync(
    path,
    [marker('task_complete', -1), marker('task_started', 1), usage, '{"partial":'].join('\n'),
  )
  const [update] = await recover([start])
  assert.equal(update.kind, 'activity')
  assert.equal(update.tokenTotal, 321)
  assert.deepEqual(await recover([start, update]), [])
  writeFileSync(path, marker('task_complete', 100, 'different'))
  assert.deepEqual(await recover([start, update]), [])
  writeFileSync(path, marker('turn_aborted', 200))
  const [end] = await recover([start, update])
  assert.equal(end.kind, 'failed')
  const next = { ...start, id: 'next', at: start.at + 300, turnId: undefined }
  assert.deepEqual(await recover([start, update, end, next]), [])
  assert.equal(projectEvents([start, update, end, next])[0].agents[0].status, 'running')
})

test('late usage fills a missing stop total once and leaves CLI increments alone', async (t) => {
  const { start, path, recover } = fixture(t)
  const stop = { ...start, id: 'end', at: start.at + 100, kind: 'completed' as const }
  assert.deepEqual(await recover([start, stop]), [])
  writeFileSync(
    path,
    JSON.stringify({
      type: 'token_usage_record',
      payload: { thread_token_usage: { total_tokens: 87 } },
    }),
  )
  const [update] = await recover([start, stop])
  assert.equal(update.kind, 'activity')
  assert.equal(update.tokenTotal, 87)
  assert.deepEqual(await recover([start, stop, update]), [])
  const stream = integrations.stream('codex-json', false, 'project')!
  stream({ type: 'thread.started', thread_id: start.sessionId })
  assert.deepEqual(await recover(stream({ type: 'turn.started' })), [])
  assert.deepEqual(await recover([{ ...stop, tokens: 42 }]), [])
})

test('turn usage and duration survive a repeated lifetime counter in the rollout tail', async (t) => {
  const { path, start, marker, recover } = fixture(t)
  const complete = JSON.parse(marker('task_complete', 1000))
  complete.payload.duration_ms = 370
  const total = { total_tokens: 7_800_042 }
  writeFileSync(
    path,
    [
      JSON.stringify({
        type: 'token_usage_record',
        payload: {
          turn_id: 'first',
          thread_token_usage: total,
          turn_token_usage: { total_tokens: 42 },
        },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { total_token_usage: total } },
      }),
      JSON.stringify(complete),
    ].join('\n'),
  )
  const updates = await recover([start])
  const [agent] = projectEvents([start, ...updates])[0].agents
  assert.equal(agent.end! - agent.start, 370)
  assert.equal(agent.events.at(-1)?.tokens, 42)
  assert.deepEqual(await recover([start, ...updates]), [])
})
