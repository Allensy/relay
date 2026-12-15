import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { exec } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { parse } from 'yaml'
import type { Host } from '../server/platform.ts'
import { integrations } from '../server/registry.ts'
import { projectEvents } from '../src/events.ts'
import { createApp } from '../server/app.ts'

const { locate, change, scan, ids, fromHook } = integrations

function sandbox(t: TestContext): Host {
  const home = mkdtempSync(join(tmpdir(), 'relay-tools-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return { platform: process.platform, home, env: {} }
}
test('macOS apps, Windows binaries, Linux CLIs and custom config roots are detected independently', () => {
  const mac: Host = {
    platform: 'darwin',
    home: '/Users/Sam',
    env: { CODEX_HOME: '/Users/Sam/Work/codex' },
  }
  const exists = (file: unknown) =>
    [
      '/Applications/Codex.app',
      '/Users/Sam/Applications/Cursor.app',
      '/opt/homebrew/bin/claude',
      '/Applications/Visual Studio Code.app',
    ].includes(String(file))
  assert.deepEqual(locate('codex', mac, exists), {
    found: ['Desktop'],
    file: '/Users/Sam/Work/codex/hooks.json',
  })
  assert.deepEqual(locate('cursor', mac, exists).found, ['Desktop'])
  assert.deepEqual(locate('claude', mac, exists).found, ['CLI'])
  assert.deepEqual(locate('copilot', mac, exists).found, ['VS Code'])
  assert.deepEqual(locate('hermes', mac, exists).found, [])
  const windows: Host = {
    platform: 'win32',
    home: 'C:\\Users\\Sam',
    env: { PATH: 'C:\\bin;D:\\tools' },
  }
  assert.deepEqual(
    locate('codex', windows, (f) => f === 'D:\\tools\\codex.cmd'),
    { found: ['CLI'], file: 'C:\\Users\\Sam\\.codex\\hooks.json' },
  )
  assert.deepEqual(
    locate(
      'hermes',
      { platform: 'linux', home: '/home/user', env: { HERMES_HOME: '/mnt/profile' } },
      (f) => f === '/home/user/.local/bin/hermes',
    ),
    { found: ['CLI'], file: '/mnt/profile/config.yaml' },
  )
})
test('connect multiple tools, update without duplication, preserve foreign hooks and back up originals', (t) => {
  const host = sandbox(t)
  const hermes = locate('hermes', host).file
  const claude = locate('claude', host).file
  const prior =
    '# preserve this\nmodel: hermes\nhooks:\n  subagent_start:\n    - command: "other"\n'
  for (const file of [hermes, claude]) mkdirSync(dirname(file), { recursive: true })
  writeFileSync(hermes, prior)
  const settings = {
    unrelated: 'unchanged',
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'keep' }] }] },
  }
  writeFileSync(claude, JSON.stringify(settings))
  for (const id of ids) change(host, 3401, id, 'connect', false)
  assert.ok(scan(host, 3401).every((tool) => tool.configured && !tool.capture))
  assert.ok(scan(host, 3402).every((tool) => tool.partial))
  change(host, 3401, 'hermes', 'connect', true)
  const content = readFileSync(hermes, 'utf8')
  assert.match(content, /preserve this/)
  assert.equal(parse(content).hooks.subagent_start.length, 2)
  assert.ok(scan(host, 3401).find((tool) => tool.id === 'hermes')?.capture)
  change(host, 3401, 'hermes', 'connect', true)
  assert.equal(readFileSync(hermes, 'utf8'), content)
  assert.ok(
    readdirSync(dirname(hermes)).some(
      (name) =>
        name.endsWith('.bak') && readFileSync(join(dirname(hermes), name), 'utf8') === prior,
    ),
  )
  for (const id of ids) change(host, 3401, id, 'disconnect', false)
  assert.deepEqual(parse(readFileSync(hermes, 'utf8')), parse(prior))
  assert.deepEqual(JSON.parse(readFileSync(claude, 'utf8')), settings)
})
test('invalid settings do not get overwritten or returned to the client', (t) => {
  const host = sandbox(t)
  const file = locate('cursor', host).file
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'broken secret')
  assert.throws(() => change(host, 3000, 'cursor', 'connect', true))
  assert.equal(readFileSync(file, 'utf8'), 'broken secret')
  assert.ok(!JSON.stringify(scan(host, 3000)).includes('secret'))
})
test('nested Hermes children stay in one flow and command metadata does not leak text', () => {
  const raw = {
    hook_event_name: 'subagent_start',
    session_id: 'root',
    extra: { child_goal: 'private', child_session_id: 'a', child_role: 'Research' },
  }
  assert.ok(!JSON.stringify(fromHook('hermes', raw)).includes('private'))
  const events = [
    ...fromHook('hermes', { hook_event_name: 'on_session_start', session_id: 'root' }),
    ...fromHook('hermes', raw, true),
    ...fromHook('hermes', { ...raw, session_id: 'a', extra: { child_session_id: 'b' } }),
    ...fromHook('hermes', {
      hook_event_name: 'on_tool_start',
      session_id: 'b',
      tool_name: 'read_file',
      extra: { conversation_id: 'root' },
    }),
    ...fromHook('hermes', {
      hook_event_name: 'subagent_stop',
      session_id: 'a',
      extra: { child_session_id: 'b', child_status: 'error' },
    }),
  ]
  const sessions = projectEvents(events)
  assert.equal(sessions.length, 1)
  assert.equal(sessions[0].agents[1].instructions, 'private')
  const b = sessions[0].agents[2]
  assert.equal(b.parentId, 'a')
  assert.equal(b.events[1].action, 'read_file')
  assert.equal(b.status, 'failed')
})
test('editor adapters honor native IDs, abstain from guessing a missing child ID and report failures', () => {
  const input = {
    hook_event_name: 'subagentStart',
    conversation_id: 'run',
    subagent_id: 'cursor-1',
    task: 'Explore files',
  }
  assert.equal(fromHook('cursor', input, true)[0].instructions, input.task)
  assert.equal(
    fromHook('cursor', { ...input, hook_event_name: 'subagentStop', status: 'aborted' })[0].kind,
    'failed',
  )
  assert.equal(
    fromHook('cursor', { ...input, hook_event_name: 'subagentStop', subagent_id: undefined })[0]
      .kind,
    'activity',
  )
  const [event] = fromHook('copilot', {
    hook_event_name: 'preToolUse',
    sessionId: 'chat',
    agentId: 'cc',
    toolName: 'Shell',
    toolArgs: { command: 'test' },
  })
  assert.equal(event.message, 'Started Shell')
  assert.equal(event.agentId, 'cc')
})
async function listen(t: TestContext, host: Host, address: string) {
  const server = createApp(':memory:', host).listen(0, address)
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const a = server.address()
  if (!a || typeof a === 'string') throw Error()
  return 'http://127.0.0.1:' + a.port
}
test('hosted preview never exposes local tool inventory or allows setup', async (t) => {
  const host = sandbox(t)
  const origin = await listen(t, host, '0.0.0.0')
  const endpoint = origin + '/api/v1/integrations'
  assert.deepEqual((await (await fetch(endpoint)).json()).tools, [])
  assert.equal(
    (
      await fetch(endpoint + '?tool=codex&action=connect&capture=true', {
        method: 'POST',
        headers: { origin, 'x-relay-setup': 'confirm' },
      })
    ).status,
    403,
  )
  assert.deepEqual(readdirSync(host.home), [])
})
test('approved local installation produces a runnable Hermes command on a custom port', async (t) => {
  const host = sandbox(t)
  const origin = await listen(t, host, '127.0.0.1')
  const endpoint = origin + '/api/v1/integrations?tool=hermes&action=connect&capture=true'
  for (const source of ['http://other.test', origin]) {
    const headers: Record<string, string> = { origin: source }
    if (source !== origin) headers['x-relay-setup'] = 'confirm'
    assert.equal((await fetch(endpoint, { method: 'POST', headers })).status, 403)
  }
  assert.deepEqual(readdirSync(host.home), [])
  const result = await fetch(endpoint, {
    method: 'POST',
    headers: { origin, 'x-relay-setup': 'confirm' },
  })
  assert.equal(result.status, 200)
  const file = locate('hermes', host).file
  const hook = parse(readFileSync(file, 'utf8')).hooks.subagent_start[0]
  const child = exec(hook.command)
  const done = once(child, 'close')
  child.stdin!.end(
    JSON.stringify({
      hook_event_name: 'subagent_start',
      session_id: 'parent',
      extra: { child_session_id: 'child', child_goal: 'Verify payments' },
    }),
  )
  assert.equal((await done)[0], 0)
  assert.equal(
    (await (await fetch(origin + '/api/v1/events')).json()).events[0].instructions,
    'Verify payments',
  )
})
