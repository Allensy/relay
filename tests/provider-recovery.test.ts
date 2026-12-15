import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { integrations } from '../server/registry.ts'
import { projectEvents, windowUsage, withActivityStatus, type AgentEvent } from '../src/events.ts'

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'relay-providers-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const host = {
    home,
    env: {
      APPDATA: join(home, 'Library', 'Application Support'),
      XDG_CONFIG_HOME: join(home, 'Library', 'Application Support'),
      CLAUDE_CONFIG_DIR: join(home, 'claude'),
      HERMES_HOME: join(home, 'hermes'),
      COPILOT_HOME: join(home, 'copilot'),
    },
    platform: process.platform,
  }
  const at = Date.now() - 3000
  const timestamp = new Date(at + 1000).toISOString()
  const hook = (provider: string, hook_event_name: string, extra = {}) => ({
    ...integrations.fromHook(provider, { hook_event_name, session_id: 'example', ...extra })[0],
    at,
  })
  function file(parts: string[], ...lines: object[]) {
    const path = join(home, ...parts)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, lines.map((v) => JSON.stringify(v)).join('\n') + '\n')
    return path
  }
  function database(parts: string[], sql: string) {
    const path = join(home, ...parts)
    mkdirSync(dirname(path), { recursive: true })
    const db = new DatabaseSync(path)
    try {
      db.exec(sql)
    } finally {
      db.close()
    }
  }
  const recover = (events: AgentEvent[]) =>
    integrations.recover(host, (tool) => events.filter((e) => e.tool === tool))
  return { hook, at, timestamp, file, database, recover }
}

test('Claude Code counts requests once, includes cache and never borrows parent usage', async (t) => {
  const { hook, timestamp, file, recover, at } = fixture(t)
  const main = hook('claude', 'UserPromptSubmit')
  const child = hook('claude', 'SubagentStart', { agent_id: 'worker' })
  const assistant = (id: string, n: number, stop_reason: string) => ({
    type: 'assistant',
    timestamp,
    message: {
      id,
      stop_reason,
      content: 'private reply',
      usage: {
        input_tokens: 10,
        output_tokens: n,
        cache_creation_input_tokens: 3,
        cache_read_input_tokens: 2,
      },
    },
  })
  const dir = ['claude', 'projects', 'repo']
  const path = file(
    [...dir, 'example.jsonl'],
    assistant('one', 1, 'tool_use'),
    assistant('one', 3, 'tool_use'),
    assistant('two', 4, 'end_turn'),
  )
  appendFileSync(path, '{"partial":')
  const idle = await recover([main, child])
  assert.equal(idle.length, 1)
  assert.equal(idle[0].kind, 'completed')
  assert.equal(idle[0].tokenTotal, 37)
  assert.doesNotMatch(JSON.stringify(idle), /private|jsonl|transcript/)
  const childPath = file(
    [...dir, 'example', 'subagents', 'agent-worker.jsonl'],
    assistant('three', 2, 'tool_use'),
  )
  const [update] = await recover([main, child, ...idle])
  assert.equal(update.agentId, 'worker')
  assert.equal(update.kind, 'activity')
  assert.equal(update.tokenTotal, 17)
  assert.equal(update.at, Date.parse(timestamp))
  appendFileSync(childPath, JSON.stringify(assistant('four', 5, 'end_turn')))
  const [done] = await recover([main, child, ...idle, update])
  assert.equal(done.tokenTotal, 37)
  assert.equal(done.kind, 'completed')
  const next = { ...main, id: 'next', at: at + 2000 }
  assert.deepEqual(await recover([main, child, ...idle, update, done, next]), [])
  const stop = {
    session_id: 'example',
    hook_event_name: 'SubagentStop',
    agent_id: 'worker',
    transcript_path: path,
  }
  assert.equal((await integrations.ingest('claude', stop, false))[0].tokenTotal, undefined)
  assert.equal(
    (await integrations.ingest('claude', { ...stop, agent_transcript_path: childPath }, false))[0]
      .tokenTotal,
    37,
  )
  assert.equal(hook('claude', 'Interrupt').kind, 'failed')
  assert.equal(
    hook('claude', 'Notification', { notification_type: 'idle_prompt' }).kind,
    'completed',
  )
})

test('Hermes links child sessions, deduplicates request counters and recovers idle and failed turns', async (t) => {
  const { hook, at, database, recover } = fixture(t)
  const main = hook('hermes', 'pre_llm_call')
  const child = hook('hermes', 'subagent_start', { extra: { child_session_id: 'worker' } })
  const request = {
    extra: {
      api_request_id: 'req',
      usage: { prompt_tokens: 15, completion_tokens: 5 },
      assistant_message: 'private',
    },
  }
  const reported = hook('hermes', 'post_api_request', request)
  assert.equal(reported.id, hook('hermes', 'post_api_request', request).id)
  assert.equal(reported.tokens, 20)
  assert.doesNotMatch(JSON.stringify(reported), /private/)
  database(
    ['hermes', 'state.db'],
    `
    CREATE TABLE sessions(id TEXT PRIMARY KEY,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER);
    CREATE TABLE messages(session_id TEXT, role TEXT,finish_reason TEXT,timestamp REAL);
    INSERT INTO sessions VALUES ('example',25,7,4,1),('worker',4,2,1,0);
    INSERT INTO messages VALUES ('example','assistant','stop',${at / 1000 + 1}),('worker','assistant','interrupted',${at / 1000 + 1});
  `,
  )
  const history = [main, child, reported]
  const updates = await recover(history)
  const [parent, worker] = projectEvents([...history, ...updates])[0].agents
  assert.deepEqual(
    [parent.tokens, parent.status, worker.tokens, worker.status],
    [37, 'completed', 7, 'failed'],
  )
  assert.deepEqual(await recover([...history, ...updates]), [])
  assert.equal(
    projectEvents([...history, ...updates, { ...main, id: 'next', at: at + 2000 }])[0].agents[0]
      .status,
    'running',
  )
})

test('Cursor uses per-conversation counts and the last turn marker, never context size', async (t) => {
  const { hook, file, database, recover, timestamp } = fixture(t)
  const start = hook('cursor', 'beforeSubmitPrompt', { generation_id: 'new' })
  const child = hook('cursor', 'subagentStart', { subagent_id: 'child' })
  const dir = ['.cursor', 'projects', 'repo', 'agent-transcripts', 'example']
  const path = file(
    [...dir, 'example.jsonl'],
    { type: 'turn_ended', status: 'success', timestamp },
    { role: 'user' },
  )
  file([...dir, 'subagents', 'child.jsonl'], { type: 'turn_ended', status: 'error', timestamp })
  database(
    ['Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb'],
    `
    CREATE TABLE cursorDiskKV(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO cursorDiskKV VALUES
    ('bubbleId:example:one','{"type":2,"tokenCount":{"inputTokens":42,"outputTokens":8}}'),
    ('bubbleId:example:two','{"type":2,"createdAt":"${timestamp}","tokenCount":{"inputTokens":8,"outputTokens":2}}'),
    ('bubbleId:child:one','{"type":2,"tokenCount":{"inputTokens":0,"outputTokens":0}}'),
    ('bubbleId:example2:one','{"type":2,"tokenCount":{"inputTokens":999,"outputTokens":8}}');
  `,
  )
  const history = [start, child]
  const updates = await recover(history)
  const [parent, worker] = projectEvents([...history, ...updates])[0].agents
  assert.deepEqual([parent.tokens, parent.status, worker.status], [60, 'running', 'failed'])
  assert.equal(worker.events.at(-1)?.tokenTotal, undefined)
  assert.equal(windowUsage(parent, Date.now(), 60000).total, 10)
  const ended = { type: 'turn_ended', status: 'success', timestamp, generation_id: 'old' }
  appendFileSync(path, JSON.stringify(ended) + '\n')
  assert.deepEqual(await recover([...history, ...updates]), [])
  appendFileSync(path, JSON.stringify({ ...ended, generation_id: 'new' }) + '\n')
  assert.equal((await recover([...history, ...updates]))[0].kind, 'completed')
  assert.equal(hook('cursor', 'sessionEnd', { reason: 'error' }).kind, 'failed')
  assert.equal(
    (
      await integrations.ingest(
        'cursor',
        { session_id: 'x', hook_event_name: 'stop', context_tokens: 100 },
        false,
      )
    )[0].tokenTotal,
    undefined,
  )
})

test('Copilot scopes CLI usage and completion by agent and excludes replayed records', async (t) => {
  const { hook, file, timestamp, recover } = fixture(t)
  const main = hook('copilot', 'userPromptSubmitted')
  const child = hook('copilot', 'subagentStart', { agentId: 'child' })
  const usage = {
    type: 'session.usage_record',
    id: 'call',
    timestamp,
    data: { usage: { inputTokens: 34, outputTokens: 6, cacheReadTokens: 10 } },
  }
  file(
    ['copilot', 'session-state', 'example', 'events.jsonl'],
    usage,
    usage,
    { ...usage, checkpoint: true, id: 'replay' },
    { type: 'assistant.usage', id: 'duplicate', data: usage.data.usage },
    {
      type: 'assistant.usage',
      agentId: 'child',
      id: 'child-call',
      data: { inputTokens: 9, outputTokens: 1 },
    },
    { type: 'subagent.failed', agentId: 'child', timestamp },
    { type: 'subagent.completed', timestamp },
    { type: 'assistant.message', data: { content: 'private', toolRequests: [{}] } },
    { type: 'assistant.turn_end', timestamp },
  )
  const events = [main, child]
  const updates = await recover(events)
  const [parent, worker] = projectEvents([...events, ...updates])[0].agents
  assert.deepEqual(
    [parent.tokens, parent.status, worker.tokens, worker.status],
    [40, 'running', 10, 'failed'],
  )
  assert.equal(windowUsage(parent, Date.now(), 60000).total, 40)
  file(['copilot', 'session-state', 'example', 'events.jsonl'], usage, {
    type: 'session.idle',
    timestamp,
  })
  const [end] = await recover([...events, ...updates])
  assert.equal(end.kind, 'completed')
  assert.equal(end.agentId, 'main')
  assert.equal(hook('copilot', 'sessionEnd', { reason: 'timeout' }).kind, 'failed')
})

test('VS Code chat patches supply tokens and a terminal time only to the main agent', async (t) => {
  const { hook, file, recover, at } = fixture(t)
  const events = [
    hook('copilot', 'userPromptSubmitted'),
    hook('copilot', 'subagentStart', { agentId: 'child' }),
  ]
  file(
    [
      'Library',
      'Application Support',
      'Code',
      'User',
      'workspaceStorage',
      'ws',
      'chatSessions',
      'example.jsonl',
    ],
    { kind: 0, v: { requests: [] } },
    { kind: 2, k: ['requests'], v: [{ timestamp: at }] },
    { kind: 1, k: ['requests', 0, 'promptTokens'], v: 34 },
    { kind: 1, k: ['requests', 0, 'completionTokens'], v: 6 },
    { kind: 1, k: ['requests', 0, 'result'], v: { timings: { totalElapsed: 700 } } },
  )
  const updates = await recover(events)
  assert.equal(updates.length, 1)
  assert.equal(updates[0].durationMs, 700)
  assert.equal(updates[0].tokenBaseline, 0)
  assert.deepEqual(
    [updates[0].agentId, updates[0].tokenTotal, updates[0].kind, updates[0].at],
    ['main', 40, 'completed', at + 700],
  )
})

test('quiet agents become unknown in the display only and resume on fresh activity', (t) => {
  const { hook, at } = fixture(t)
  const events = [hook('cursor', 'beforeSubmitPrompt')]
  const history = projectEvents(events)
  const now = at + 300000
  assert.equal(withActivityStatus(history, now)[0].agents[0].status, 'unknown')
  assert.equal(history[0].agents[0].status, 'running')
  const fresh = [...events, { ...hook('cursor', 'preToolUse'), at: now }]
  assert.equal(withActivityStatus(projectEvents(fresh), now)[0].agents[0].status, 'running')
})

test('late fallback hooks preserve failures and cannot close a newer prompt', (t) => {
  const { hook, at } = fixture(t)
  const start = hook('claude', 'UserPromptSubmit', { prompt_id: 'first' })
  const error = { ...hook('claude', 'StopFailure'), at: at + 500 }
  const idle = {
    ...hook('claude', 'Notification', { notification_type: 'idle_prompt', prompt_id: 'first' }),
    at: at + 1000,
  }
  const [agent] = projectEvents([start, error, idle])[0].agents
  assert.equal(agent.status, 'failed')
  assert.equal(agent.end, error.at)
  const next = { ...hook('claude', 'UserPromptSubmit', { prompt_id: 'next' }), at: at + 800 }
  assert.equal(projectEvents([start, error, next, idle])[0].agents[0].status, 'running')
})

test('Claude stop retains transcript duration and usage until a matching assignment arrives', async (t) => {
  const { file, at, timestamp } = fixture(t)
  const agent_transcript_path = file(
    ['child.jsonl'],
    {
      type: 'assistant',
      timestamp: new Date(at - 5000).toISOString(),
      message: { id: 'old', usage: { total_tokens: 7_800_000 } },
    },
    { type: 'user', timestamp: new Date(at).toISOString(), message: { content: 'private' } },
    {
      type: 'assistant',
      timestamp,
      message: { id: 'new', usage: { total_tokens: 123 }, stop_reason: 'end_turn' },
    },
  )
  const events = await integrations.ingest(
    'claude',
    {
      session_id: 'example',
      agent_id: 'worker',
      hook_event_name: 'SubagentStop',
      agent_transcript_path,
    },
    false,
  )
  const [pending] = projectEvents(events)
  assert.equal(pending.agents.length, 0)
  assert.equal(pending.unidentified[0].durationMs, 1000)
  const [agent] = projectEvents([
    ...events,
    {
      id: 'task',
      kind: 'assigned',
      agentId: 'worker',
      tool: 'Claude Code',
      sessionId: 'example',
      at: Date.now(),
    },
  ])[0].agents
  assert.equal(agent.end! - agent.start, 1000)
  assert.equal(windowUsage(agent, Date.now(), 60000).total, 123)
  assert.doesNotMatch(JSON.stringify(events), /private|jsonl/)
})
