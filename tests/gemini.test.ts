import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { integrations } from '../server/registry.ts'
import { parseEvent, projectEvents } from '../src/events.ts'

test('Gemini CLI settings resolve against the machine and install native command hooks', () => {
  const host = {
    home: '/Users/allen',
    env: { GEMINI_CLI_HOME: '/tmp/gemini', PATH: '/tools' },
    platform: 'darwin' as const,
  }
  const found = integrations.locate('gemini', host, (p) => p === '/tools/gemini')
  assert.equal(found.file, '/tmp/gemini/.gemini/settings.json')
  assert.ok(found.found.includes('CLI'))
  assert.equal(
    integrations.locate('gemini', { home: 'C:\\Users\\a', platform: 'win32', env: {} }, () => false)
      .file,
    'C:\\Users\\a\\.gemini\\settings.json',
  )
  const hooks = JSON.parse(integrations.snippet('gemini', false)).hooks
  assert.deepEqual(Object.keys(hooks), [
    'BeforeAgent',
    'AfterAgent',
    'BeforeTool',
    'AfterTool',
    'SessionEnd',
  ])
  assert.ok(hooks.AfterAgent[0].hooks[0].command.includes('gemini --relay-monitor'))
})

test('Gemini recordings confirm separate workers, deduplicate measured usage and honor text opt-in', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-gemini-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const chats = join(dir, 'chats')
  const file = join(chats, 'session-main.jsonl')
  const at = (n: number) => new Date(10000 + n).toISOString()
  const msg = (id: string, tokens: number, n: number) => ({
    id,
    type: 'gemini',
    timestamp: at(n),
    tokens: { total: tokens, cached: tokens },
  })
  async function save(file: string, rows: unknown[]) {
    await writeFile(file, rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
  }
  async function worker(parent: string, id: string, actual: string, reason: string, start: number) {
    await mkdir(join(chats, parent), { recursive: true })
    await save(join(chats, parent, id + '.jsonl'), [
      { sessionId: id, kind: 'subagent', startTime: at(start) },
      {
        $set: {
          subagentMetadata: {
            parentSessionId: actual,
            objective: 'private task',
            agentName: 'researcher',
            model: 'gemini',
          },
        },
      },
      msg('s', 13, start + 1),
      msg('s', 13, start + 1),
      {
        $set: {
          subagentMetadata: {
            parentSessionId: actual,
            objective: 'private task',
            agentName: 'researcher',
            model: 'gemini',
            terminateReason: reason,
            durationMs: 3,
          },
        },
      },
    ])
  }
  await worker('root', 'worker', 'root', 'GOAL', 10)
  await worker('worker', 'nested', 'worker', 'ERROR', 11)
  await worker('root', 'unrelated', 'other', 'GOAL', 10)
  await worker('root', 'old', 'root', 'GOAL', 1)
  await save(file, [
    { sessionId: 'root', kind: 'main', startTime: at(0) },
    msg('historical', 900, 0),
    { id: 'p', type: 'user', timestamp: at(8) },
    msg('m', 7, 14),
    msg('m', 7, 14),
  ])
  const input = {
    session_id: 'root',
    transcript_path: file,
    cwd: '/project',
    hook_event_name: 'AfterAgent',
    timestamp: at(20),
    prompt_response: 'private reply',
    prompt: 'private prompt',
  }
  const [start] = integrations.fromHook('gemini', {
    ...input,
    hook_event_name: 'BeforeAgent',
    timestamp: at(8),
  })
  const records = await integrations.ingest('gemini', input, false)
  assert.ok(!JSON.stringify(records).includes('private'))
  assert.equal(records[0].tokenTotal, 907)
  assert.equal(records[0].tokenBaseline, 900)
  const joined = projectEvents([start, ...records.map(parseEvent)])[0]
  assert.deepEqual(
    joined.agents.map((a) => [a.id, a.parentId, a.tokens, a.status]),
    [
      ['main', undefined, 907, 'completed'],
      ['worker', 'main', 13, 'completed'],
      ['nested', 'worker', 13, 'failed'],
    ],
  )
  const on = await integrations.ingest('gemini', input, true)
  assert.equal(on[0].message, 'private reply')
  assert.equal(
    on.find((e) => e.agentId === 'worker' && e.kind === 'assigned')?.instructions,
    'private task',
  )
  assert.deepEqual(
    on.filter((e) => e.kind === 'started').map((e) => e.id),
    records.filter((e) => e.kind === 'started').map((e) => e.id),
  )
  const wrong = await integrations.ingest('gemini', { ...input, session_id: 'different' }, false)
  assert.equal(wrong.length, 1)
  assert.equal(wrong[0].tokenTotal, undefined)
  assert.equal(
    integrations.fromHook('gemini', {
      ...input,
      hook_event_name: 'SubagentStart',
      agent_id: 'unconfirmed',
    }).length,
    0,
  )
  const ordinary = integrations.fromHook('gemini', {
    ...input,
    hook_event_name: 'AfterTool',
    tool_name: 'read_file',
    tool_response: { agentId: 'unconfirmed' },
  })
  assert.equal(ordinary.length, 1)
  assert.equal(ordinary[0].kind, 'activity')
})

test('Gemini CLI 0.73 matches the caller’s dispatch to its worker recording and keeps tool responses inside the turn', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-gemini-release-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const chats = join(dir, 'chats')
  await mkdir(join(chats, 'caller'), { recursive: true })
  const at = (n: number) => new Date(n * 1000).toISOString()
  const file = join(chats, 'session-caller.jsonl')
  async function save(path: string, rows: unknown[]) {
    await writeFile(path, rows.map((r) => JSON.stringify(r)).join('\n'))
  }
  const dispatch = {
    id: 'invoke-1',
    name: 'invoke_agent',
    agentId: 'child',
    args: { prompt: 'private objective' },
    status: 'success',
    timestamp: at(8),
    resultDisplay: {
      isSubagentProgress: true,
      agentName: 'generalist',
      state: 'completed',
      terminateReason: 'GOAL',
    },
  }
  await save(file, [
    { sessionId: 'caller', kind: 'main', startTime: at(1) },
    { type: 'user', id: 'prompt', timestamp: at(2), content: [{ text: 'delegate' }] },
    {
      type: 'gemini',
      id: 'request1',
      timestamp: at(3),
      tokens: { total: 17 },
      toolCalls: [dispatch],
    },
    {
      type: 'user',
      id: 'toolresponse',
      timestamp: at(8),
      content: [{ functionResponse: { name: 'invoke_agent' } }],
    },
    { type: 'gemini', id: 'request2', timestamp: at(9), tokens: { total: 17 } },
  ])
  await save(join(chats, 'caller', 'child.jsonl'), [
    { sessionId: 'child', kind: 'subagent', startTime: at(4) },
    {
      type: 'gemini',
      id: 'subrequest',
      timestamp: at(5),
      model: 'test',
      tokens: { total: 17 },
      toolCalls: [{ name: 'complete_task', id: 'c', timestamp: at(6) }],
    },
  ])
  const input = {
    session_id: 'caller',
    hook_event_name: 'AfterAgent',
    timestamp: at(9),
    transcript_path: file,
  }
  const events = await integrations.ingest('gemini', input, true)
  const worker = events.filter((e) => e.agentId === 'child')
  assert.equal(events[0].tokenTotal, 34)
  assert.equal(events[0].tokenBaseline, 0)
  assert.equal(worker.find((e) => e.kind === 'assigned')?.instructions, 'private objective')
  assert.equal(worker.find((e) => e.action)?.action, 'complete_task')
  assert.deepEqual(
    worker.filter((e) => e.kind === 'started' || e.kind === 'completed').map((e) => [e.kind, e.at]),
    [
      ['started', 4000],
      ['completed', 8000],
    ],
  )
  assert.equal(worker.find((e) => e.tokenTotal !== undefined)?.tokenTotal, 17)
  const toolHook = await integrations.ingest(
    'gemini',
    { ...input, hook_event_name: 'AfterTool', tool_name: 'complete_task' },
    false,
  )
  assert.deepEqual(
    toolHook.filter((e) => e.action === 'complete_task').map((e) => e.agentId),
    ['child'],
  )
  assert.ok(toolHook.some((e) => e.action === 'invoke_agent' && e.agentId === 'main'))
  assert.ok(
    !JSON.stringify(await integrations.ingest('gemini', input, false)).includes(
      'private objective',
    ),
  )
})
