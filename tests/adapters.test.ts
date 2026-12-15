import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Adapter } from '../server/adapters/types.ts'
import { hookSettings } from '../server/adapters/configuration.ts'
import { createApp } from '../server/app.ts'
import { createIntegrations } from '../server/integrations.ts'
import { integrations } from '../server/registry.ts'
import { parseEvent, projectEvents } from '../src/events.ts'

// A deliberately different file layout and payload exercise the boundary
// without modifying the production registry or introducing a sixth real tool.
const example: Adapter = {
  info: { id: 'example', name: 'Example', description: 'Test source', next: 'Start a session.' },
  detection: { path: '.example/agent.conf', commands: { example: 'CLI' } },
  configure({ source = '', port, mode, capture }) {
    const lines = source.split('\n')
    const setting = lines.find((line) => line.startsWith('relay='))
    const others = lines.filter((line) => !line.startsWith('relay=') && line)
    if (mode === 'connect') others.push('relay=' + port + (capture ? ',text' : ''))
    const configured = setting === 'relay=' + port || setting === 'relay=' + port + ',text'
    return {
      configured,
      partial: !!setting && !configured,
      capture: setting?.endsWith(',text') ?? false,
      content: mode === 'inspect' ? source : others.join('\n'),
    }
  },
  normalize(input, capture) {
    return [
      {
        tool: 'Example',
        id: '1',
        kind: 'started',
        sessionId: String(input.run),
        agentId: String(input.worker),
        at: 1,
        instructions: capture ? String(input.todo) : undefined,
      },
    ]
  },
}

test('the HTTP API, configuration generator and event processor accept an independent adapter', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'relay-service-'))
  const service = createIntegrations([example])
  const host = { home, platform: process.platform, env: {} }
  const server = createApp(':memory:', host, service).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const endpoint = origin + '/api/v1/integrations'
  const setup = (action: string, tool = 'example') =>
    fetch(endpoint + '?action=' + action + '&tool=' + tool + '&capture=true', {
      method: 'POST',
      headers: { origin, 'x-relay-setup': 'confirm' },
    })
  assert.deepEqual((await (await fetch(endpoint)).json()).catalog, [example.info])
  assert.equal((await setup('connect', 'codex')).status, 400)
  const result = await (await setup('connect')).json()
  assert.equal(result.tools[0].configured, true)
  assert.equal(result.tools[0].capture, true)
  const saved = readFileSync(result.tools[0].file, 'utf8')
  assert.equal(saved, service.snippet('example', true, address.port))
  const input = { run: 'run', worker: 'child', todo: 'try again' }
  const [event] = await service.ingest('example', input, true)
  assert.equal(parseEvent(event).instructions, input.todo)
  assert.equal((await service.ingest('example', input, false))[0].instructions, undefined)
  assert.equal((await (await setup('disconnect')).json()).tools[0].configured, false)
  assert.equal(readFileSync(result.tools[0].file, 'utf8'), '')
})
test('registration rejects ID, name and stream collisions and unknown inputs', () => {
  assert.throws(() =>
    createIntegrations([example, { ...example, info: { ...example.info, name: 'Other' } }]),
  )
  assert.throws(() =>
    createIntegrations([example, { ...example, info: { ...example.info, id: 'other' } }]),
  )
  assert.throws(() =>
    createIntegrations([
      { ...example, info: { ...example.info, stream: 'example' }, stream: () => () => [] },
    ]),
  )
  assert.throws(() => integrations.snippet('../codex', false))
})
test('repairs hooks left by a moved installation, drops retired handlers and preserves unrelated commands', () => {
  const port = 3000
  const source = JSON.parse(integrations.snippet('cursor', false, port))
  const previous = source.hooks.stop[0]
  const moved = { command: previous.command.replace('bridge.ts', 'previous/bridge.ts') }
  source.hooks.stop = [moved]
  source.hooks.retired = [previous, { command: 'other-script' }]
  source.hooks.subagentStart.push({ ...previous })
  const adapter = hookSettings({
    format: 'json-v1',
    handler: 'command',
    windows: 'powershell',
    events: ['stop', 'subagentStart'],
  })
  const request = { port, id: 'cursor', capture: false, source: JSON.stringify(source) }
  assert.equal(adapter({ ...request, mode: 'inspect' }).partial, true)
  const repaired = adapter({ ...request, mode: 'connect' })
  const result = JSON.parse(repaired.content)
  assert.deepEqual(result.hooks.retired, [{ command: 'other-script' }])
  assert.deepEqual(result.hooks.stop, [previous])
  assert.equal(result.hooks.subagentStart.length, 1)
  assert.equal(adapter({ ...request, source: repaired.content, mode: 'inspect' }).configured, true)
})
test('legacy Hermes links join across pages without folding other providers into the flow', () => {
  const base = {
    id: '1',
    tool: 'Hermes Agent',
    at: 2,
    sessionId: 'root',
    agentId: 'child',
    parentId: 'root',
    kind: 'started',
  } as const
  const step = {
    ...base,
    id: '2',
    at: 1,
    sessionId: 'child',
    parentId: undefined,
    kind: 'activity',
  } as const
  const sessions = projectEvents([step, { ...step, tool: 'Other' }, base].map(integrations.restore))
  assert.equal(sessions.length, 2)
  assert.equal(sessions.find((s) => s.tool === 'Hermes Agent')?.agents[0].events.length, 2)
  assert.equal(sessions.find((s) => s.tool === 'Other')?.id, 'child')
})
