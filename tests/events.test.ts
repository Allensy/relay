import { codexStream } from '../server/adapters/codex-stream.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { projectEvents, flow, parseEvent } from '../src/events.ts'
import { integrations } from '../server/registry.ts'
import { codex } from '../server/adapters/codex.ts'
import { claude } from '../server/adapters/claude.ts'
const { fromHook } = integrations
const transcriptPrompt = (line: string, provider: 'codex' | 'claude') =>
  ({ codex, claude })[provider].transcript!.task(line)

const base = {
  tool: 'Custom',
  sessionId: 'run',
  agentId: 'worker',
  id: 'first',
  kind: 'started',
  at: 10,
} as const

test('late, out-of-order assignments attach to the right agent and preserve terminal state', () => {
  const sessions = projectEvents([
    { ...base, id: 'end', kind: 'failed', at: 20, tokens: 40 },
    { ...base, id: 'other', agentId: 'worker-2', name: 'Explore' },
    {
      ...base,
      id: 'assigned',
      kind: 'assigned',
      at: 30,
      instructions: 'Verify docs',
      parentId: 'parent',
    },
    { ...base, name: 'Explore', tokens: 20, progress: 35 },
    { ...base, id: 'parent', agentId: 'parent', at: 2 },
    { ...base, tool: 'Codex' },
    { ...base, sessionId: 'other' },
  ])
  assert.equal(sessions.length, 3)
  const [parent, other, worker] = sessions[0].agents
  assert.equal(worker.instructions, 'Verify docs')
  assert.equal(worker.status, 'failed')
  assert.equal(worker.tokens, 60)
  assert.equal(worker.progress, 35)
  assert.equal(other.instructions, undefined)
  assert.deepEqual(
    flow(sessions[0].agents).map((r) => r.agent.id),
    [parent.id, worker.id, other.id],
  )
})

test('missing and cyclic links do not lose agents', () => {
  const [s] = projectEvents([
    { ...base, parentId: 'b' },
    { ...base, agentId: 'b', parentId: 'worker' },
    { ...base, agentId: 'c', parentId: 'missing' },
  ])
  assert.equal(flow(s.agents).length, 3)
})
test('cumulative usage is ordered by timestamp and counted once per agent', () => {
  const [session] = projectEvents([
    { ...base, id: 'latest', at: 50, tokenTotal: 120 },
    { ...base, id: 'older', at: 10, tokenTotal: 70 },
    { ...base, id: 'retry', at: 20, tokenTotal: 70 },
    { ...base, id: 'smaller', at: 30, tokenTotal: 50 },
    { ...base, id: 'worker2', at: 40, agentId: 'child', tokenTotal: 30 },
  ])
  const [worker, child] = session.agents
  assert.equal(worker.tokens, 120)
  assert.equal(child.tokens, 30)
  assert.deepEqual(
    worker.events.map((event) => event.tokens),
    [70, 0, 0, 50],
  )
  assert.equal(parseEvent({ ...base, tokenTotal: 0 }).tokenTotal, 0)
})
test('validation rejects invalid fields and drops unrelated data', () => {
  for (const overrides of [
    { progress: 101 },
    { progress: -1 },
    { tokens: 2.1 },
    { tokenTotal: -1 },
    { tokenTotal: 2.1 },
    { tokenTotal: 12, tokens: 3 },
    { kind: 'unknown' },
    { agentId: '' },
    { parentId: 'worker' },
    { message: 'x'.repeat(32001) },
  ])
    assert.throws(() => parseEvent({ ...base, ...overrides }))
  assert.deepEqual(parseEvent({ ...base, secret: 'drop' }), base)
})

const payload = {
  session_id: 'run',
  agent_id: 'child',
  agent_type: 'Explore',
  prompt: 'sensitive',
  cwd: '/tmp/repo',
}
test('hook capture is opt-in, tool call IDs are stable and no raw outputs are included', () => {
  for (const tool of ['claude', 'codex']) {
    const input = {
      ...payload,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_use_id: 'call_1',
      tool_input: { command: 'sensitive' },
      tool_response: 'sensitive',
    }
    const [e] = fromHook(tool, input)
    assert.equal(e.project, 'repo')
    assert.equal(e.agentId, 'child')
    assert.ok(!JSON.stringify(e).includes('sensitive'))
    assert.equal(e.id, fromHook(tool, input)[0].id)
    assert.equal(fromHook(tool, input, true)[0].message, 'Started Bash sensitive')
    const [start] = fromHook(tool, { ...payload, hook_event_name: 'SubagentStart' }, true)
    assert.equal(start.instructions, 'sensitive')
    assert.equal(start.parentId, 'main')
    assert.equal(
      fromHook(tool, { ...payload, hook_event_name: 'SubagentStop' })[0].kind,
      'completed',
    )
  }
})
test('dispatch results link a prompt by child id, not role', () => {
  const [activity, assignment] = fromHook(
    'claude',
    {
      ...payload,
      hook_event_name: 'PostToolUse',
      tool_name: 'Agent',
      tool_input: { prompt: 'run tests', subagent_type: 'Explore' },
      tool_response: { agentId: 'grandchild' },
    },
    true,
  )
  assert.equal(activity.agentId, 'child')
  assert.equal(assignment.agentId, 'grandchild')
  assert.equal(assignment.parentId, 'child')
  assert.equal(assignment.instructions, 'run tests')
})
test('subagent transcript fallback only accepts user messages', () => {
  assert.equal(
    transcriptPrompt(
      '{"type":"event_msg","payload":{"type":"user_message","message":"Run checks"}}',
      'codex',
    ),
    'Run checks',
  )
  assert.equal(
    transcriptPrompt(
      '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Read docs"}]}}',
      'claude',
    ),
    'Read docs',
  )
  assert.equal(
    transcriptPrompt(
      '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","text":"private"}]}}',
      'claude',
    ),
    undefined,
  )
  assert.equal(transcriptPrompt('bad json', 'claude'), undefined)
})

test('Codex CLI attributes a live dispatch, progress, wait result and aggregate usage to the correct agents', () => {
  const convert = codexStream(true, 'repo')
  convert({ type: 'thread.started', thread_id: 'root' })
  const item = {
    type: 'collab_tool_call',
    sender_thread_id: 'root',
    receiver_thread_ids: ['child-36'],
    status: 'completed',
  }
  const records = [
    ...convert({ type: 'turn.started' }),
    ...convert({
      type: 'item.completed',
      item: { ...item, tool: 'spawn_agent', prompt: 'Check the schema' },
    }),
    ...convert({
      type: 'item.updated',
      item: { type: 'todo_list', items: [{ completed: true }, { completed: false }] },
    }),
    ...convert({
      type: 'item.completed',
      item: {
        ...item,
        tool: 'wait',
        agents_states: { 'child-36': { status: 'completed', message: 'Schema verified' } },
      },
    }),
    ...convert({ type: 'turn.completed', usage: { input_tokens: 17, output_tokens: 4 } }),
  ]
  const [root, child] = projectEvents(records.map(parseEvent))[0].agents
  assert.equal(root.tokens, 21)
  assert.equal(root.events.find((e) => e.action === 'todo_list')?.progress, 50)
  assert.equal(child.parentId, 'main')
  assert.equal(child.instructions, 'Check the schema')
  assert.equal(child.status, 'completed')
  assert.equal(child.events.at(-1)?.message, 'Schema verified')
  assert.equal(child.tokens, 0)
})
