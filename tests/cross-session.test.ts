import assert from 'node:assert/strict'
import test from 'node:test'
import { integrations } from '../server/registry.ts'
import { candidates } from '../server/recovery.ts'
import { flow, parseEvent, projectEvents, windowUsage, type AgentEvent } from '../src/events.ts'

const root = '3060a79f-5225-48da-9dbb-974f3984a420'
const explore = 'c3f7ffbf-c618-4961-b9e8-f4cd504b3cfb'
const general = '2a335fdf-2b0a-4097-8861-553619d2b688'

// Copilot CLI emits delegation hooks on the caller and prompt/tool hooks on
// the worker. Use the actual two session shapes, with one missing agentStop.
function copilotRun() {
  const hook = (
    at: number,
    sessionId: string,
    hook_event_name: string,
    agentId?: string,
    fields = {},
  ) => {
    const [event] = integrations.fromHook('copilot', {
      sessionId,
      hook_event_name,
      agentId,
      agentType: agentId === explore ? 'explore' : 'general-purpose',
      parentAgentId: agentId ? root : undefined,
      ...fields,
    })
    return parseEvent({ ...event, at: at * 1000, id: String(at) })
  }
  return [
    hook(1, root, 'userPromptSubmitted'),
    hook(4, root, 'subagentStart', explore),
    hook(5, explore, 'userPromptSubmitted', explore),
    hook(7, root, 'subagentStop', explore, { status: 'failed' }),
    hook(9, root, 'subagentStart', general),
    hook(10, general, 'userPromptSubmitted', general),
    hook(11, general, 'preToolUse', general, { toolName: 'view' }),
    { ...hook(31, general, 'agentStop', general), tokenTotal: 123, tokenBaseline: 0 },
    { ...hook(32, root, 'subagentStop', general), tokenTotal: 123, tokenBaseline: 0 },
    hook(40, root, 'agentStop'),
  ]
}

test('Copilot projects five rows as three agents and closes the failed worker without agentStop', () => {
  const events = copilotRun()
  const original = structuredClone(events)
  for (const history of [
    events,
    events.toReversed(),
    [...events.slice(5), ...events.slice(0, 5)],
  ]) {
    const sessions = projectEvents(history)
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].id, root)
    const rows = flow(sessions[0].agents)
    assert.deepEqual(
      rows.map(({ agent, depth }) => [agent.id, depth, agent.status, agent.end! - agent.start]),
      [
        ['main', 0, 'completed', 39000],
        [explore, 1, 'failed', 3000],
        [general, 1, 'completed', 23000],
      ],
    )
    const worker = rows[2].agent
    assert.equal(worker.events.filter((e) => e.action === 'view').length, 1)
    assert.equal(windowUsage(worker, 40000, 40000).total, 123)
    assert.equal(candidates(history).filter((a) => a.status === 'running').length, 0)
  }
  assert.deepEqual(events, original)
})

function event(
  sessionId: string,
  agentId: string,
  at: number,
  fields: Partial<AgentEvent> = {},
): AgentEvent {
  return { tool: 'Custom', id: String(at), sessionId, agentId, at, kind: 'started', ...fields }
}

for (const { name: tool, id } of integrations.catalog) {
  test(tool + ' joins nested sessions without letting a worker close its caller', () => {
    const main = id === 'hermes' ? root : 'main'
    const session = 'worker-session'
    const localRoot = id === 'hermes' ? session : 'main'
    const input = [
      event(root, main, 1),
      event(root, explore, 2, { parentId: main, childSessionId: session, name: 'Research' }),
      event(session, localRoot, 3, { name: 'Main agent', kind: 'activity', action: 'read' }),
      event(session, general, 4, { parentId: localRoot, childSessionId: 'grandchild' }),
      event('grandchild', general, 5, { kind: 'completed' }),
      event(session, localRoot, 6, { kind: 'completed' }),
      event(root, explore, 7, { kind: 'failed' }),
      event(session, localRoot, 8, { kind: 'completed' }),
      event(session, localRoot, 9, { kind: 'activity' }),
    ].map((e) => ({ ...e, tool }))
    const sessions = projectEvents(input.toReversed())
    assert.equal(sessions.length, 1)
    const rows = flow(sessions[0].agents)
    assert.deepEqual(
      rows.map(({ agent, depth }) => [agent.id, depth, agent.status]),
      [
        [main, 0, 'running'],
        [explore, 1, 'failed'],
        [general, 2, 'completed'],
      ],
    )
    assert.equal(rows[1].agent.name, 'Research')
    assert.equal(rows[1].agent.end, 7)
    assert.equal(rows[1].agent.events.filter((e) => e.action === 'read').length, 1)
  })
}

test('conflicts, cycles and unrelated roots remain separate regardless of input order', () => {
  const records = [
    event('a', 'lead', 1, { childSessionId: 'c' }),
    event('b', 'lead', 2, { childSessionId: 'c' }),
    event('c', 'lead', 3),
    event('x', 'lead', 4, { childSessionId: 'y' }),
    event('y', 'lead', 5, { childSessionId: 'x' }),
    event('other', 'lead', 6),
  ]
  for (const input of [records, records.toReversed()]) assert.equal(projectEvents(input).length, 6)
})

test('reused IDs across roots, providers and lookalike suffixes never combine', () => {
  const run = copilotRun()
  const tool = run[0].tool
  const other = [
    event('unrelated', 'main', 100, { tool }),
    event('unrelated', explore, 101, { tool, parentId: 'main' }),
    event('different', 'prefix4b3cfb', 102, { tool, parentId: root }),
    event(explore, explore, 103, { tool: 'Other' }),
  ]
  const sessions = projectEvents([...run, ...other])
  assert.equal(sessions.length, 4)
  assert.equal(sessions.find((s) => s.id === 'unrelated')!.agents.length, 2)
  assert.equal(
    sessions.find((s) => s.id === root)!.agents.find((a) => a.id === explore)!.status,
    'failed',
  )
})

test('each hook adapter preserves native session links from dispatch to local completion', () => {
  const cases: Record<string, [object, object, object]> = {
    claude: [
      { hook_event_name: 'UserPromptSubmit', session_id: root },
      {
        hook_event_name: 'SubagentStart',
        session_id: root,
        agent_id: explore,
        child_session_id: 'worker',
      },
      { hook_event_name: 'Stop', session_id: 'worker' },
    ],
    cursor: [
      { hook_event_name: 'beforeSubmitPrompt', conversation_id: root },
      {
        hook_event_name: 'subagentStart',
        parent_conversation_id: root,
        conversation_id: 'worker',
        subagent_id: explore,
      },
      { hook_event_name: 'stop', conversation_id: 'worker' },
    ],
    copilot: [
      { hook_event_name: 'UserPromptSubmit', session_id: root },
      {
        hook_event_name: 'SubagentStart',
        session_id: root,
        agent_id: explore,
        parent_agent_id: root,
        child_session_id: 'worker',
      },
      { hook_event_name: 'Stop', session_id: 'worker' },
    ],
    codex: [
      { hook_event_name: 'UserPromptSubmit', session_id: root },
      { hook_event_name: 'SubagentStart', session_id: root, agent_id: explore },
      { hook_event_name: 'Stop', session_id: explore },
    ],
    hermes: [
      { hook_event_name: 'pre_llm_call', session_id: root },
      { hook_event_name: 'pre_llm_call', session_id: explore, extra: { parent_session_id: root } },
      { hook_event_name: 'post_llm_call', session_id: explore },
    ],
  }
  assert.deepEqual(
    Object.keys(cases).sort(),
    integrations.ids.filter((id) => id !== 'gemini').sort(),
  )
  for (const [name, inputs] of Object.entries(cases)) {
    const events = inputs
      .flatMap((input) => integrations.fromHook(name, { ...input }))
      .map((e, i) => parseEvent({ ...e, at: i + 1 }))
    const sessions = projectEvents(events.toReversed())
    assert.equal(sessions.length, 1, name)
    const rows = flow(sessions[0].agents)
    assert.deepEqual(
      rows.map(({ agent, depth }) => [agent.id, depth, agent.status]),
      [
        [name === 'hermes' ? root : 'main', 0, 'running'],
        [explore, 1, 'completed'],
      ],
      name,
    )
  }
})

test('a Codex JSON worker thread reported separately completes only its spawned agent', () => {
  const stream = integrations.stream('codex-json', false, 'repo')!
  const events = [
    ...stream({ type: 'thread.started', thread_id: root }),
    ...stream({ type: 'turn.started' }),
    ...stream({
      type: 'item.completed',
      item: {
        type: 'collab_tool_call',
        tool: 'spawn_agent',
        sender_thread_id: root,
        receiver_thread_ids: [explore],
        status: 'completed',
      },
    }),
    ...stream({ type: 'thread.started', thread_id: explore }),
    ...stream({ type: 'turn.started' }),
    ...stream({ type: 'turn.completed', usage: { input_tokens: 30, output_tokens: 5 } }),
  ]
  const sessions = projectEvents(events.map(parseEvent))
  assert.equal(sessions.length, 1)
  assert.deepEqual(
    sessions[0].agents.map((a) => [a.id, a.status, a.tokens]),
    [
      ['main', 'running', 0],
      [explore, 'completed', 35],
    ],
  )
})

test('an opaque parent ID links only one matching orphan and never two independent roots', () => {
  const tool = 'VS Code · Copilot'
  const group = (id: string) => [
    event(id, 'main', 1, { tool }),
    event(id, explore, 2, { tool, parentId: 'opaque' }),
  ]
  const step = event('worker-scope', explore, 3, { tool, parentId: 'opaque', kind: 'activity' })
  const history = [...group(root), step]
  assert.equal(projectEvents(history).length, 1)
  assert.equal(projectEvents([...history, ...group('another')]).length, 3)
  assert.equal(projectEvents([...history, event('worker-scope', 'main', 4, { tool })]).length, 2)
})

test('a new dispatch can reopen a worker, late local echoes cannot reverse its failure', () => {
  const history = copilotRun()
  const failed = { ...history[3], fallback: true }
  const events = [
    ...history.slice(0, 3),
    failed,
    { ...history[2], at: 8000 },
    { ...history[7], agentId: explore, sessionId: explore, at: 9000 },
  ]
  const worker = (events: AgentEvent[]) =>
    projectEvents(events)[0].agents.find((a) => a.id === explore)!
  assert.equal(worker(events).status, 'failed')
  assert.equal(worker(events).end, failed.at)
  assert.equal(worker([...events, { ...history[1], at: 10000 }]).status, 'running')
})

test('custom events resolve explicit links across pages and preserve independent IDs', () => {
  const inputs = [
    event('session', 'leader', 1),
    event('child', 'main', 2, { kind: 'activity', tokens: 5 }),
    event('child', 'main', 3, { kind: 'completed' }),
    event('session', 'worker', 4, {
      parentId: 'leader',
      childSessionId: 'child',
      kind: 'assigned',
    }),
    event('other', 'worker', 5, { parentId: 'leader' }),
  ]
  assert.equal(projectEvents(inputs.slice(0, 3)).length, 2)
  const sessions = projectEvents(inputs)
  assert.equal(sessions.length, 2)
  assert.deepEqual(
    flow(sessions[0].agents).map(({ agent, depth }) => [
      agent.id,
      agent.status,
      depth,
      agent.tokens,
    ]),
    [
      ['leader', 'running', 0, 0],
      ['worker', 'completed', 1, 5],
    ],
  )
})

test('a worker-only tool event needs an exact session and worker ID or a declared link', () => {
  const tool = 'Claude Code'
  const history = [
    event(root, 'main', 1, { tool }),
    event(root, explore, 2, { tool, parentId: 'main' }),
    event(explore, explore, 3, { tool, kind: 'activity', action: 'read' }),
    event(root, explore, 4, { tool, kind: 'completed' }),
  ]
  assert.equal(projectEvents(history).length, 1)
  const other = [
    event('other', 'main', 1, { tool }),
    event('other', explore, 2, { tool, parentId: 'main' }),
  ]
  assert.equal(projectEvents([...history, ...other]).length, 3)
  const orphan = { ...history[2], sessionId: 'unconfirmed' }
  assert.equal(projectEvents([...history, orphan]).length, 2)
})
