import test from 'node:test'
import assert from 'node:assert/strict'
import { integrations } from '../server/registry.ts'
import { flow, parseEvent, projectEvents, windowUsage, type AgentEvent } from '../src/events.ts'

const base: AgentEvent = {
  tool: 'Custom',
  sessionId: 'session',
  agentId: 'main',
  id: 'start',
  at: 1000,
  kind: 'started',
}
const end: AgentEvent = { ...base, id: 'end', kind: 'completed', at: 5000 }

// Gemini uses recording-based delegation, exercised in gemini.test.ts.
for (const { id, name: tool } of integrations.catalog.filter((tool) => tool.id !== 'gemini')) {
  test(
    tool + ' separates orphan stops, honors measured times and preserves nested dispatches',
    () => {
      const hermes = id === 'hermes'
      const root = hermes ? 'session' : 'main'
      const stop = (child: string, ms?: number) => {
        const fields = {
          claude: { hook_event_name: 'SubagentStop', agent_id: child, duration_ms: ms },
          codex: { hook_event_name: 'SubagentStop', agent_id: child, duration_ms: ms },
          copilot: { hook_event_name: 'subagentStop', agentId: child, durationMs: ms },
          cursor: { hook_event_name: 'subagentStop', subagent_id: child, duration_ms: ms },
          hermes: {
            hook_event_name: 'subagent_stop',
            extra: { child_session_id: child, child_status: 'completed', duration_ms: ms },
          },
        }
        return parseEvent({
          ...integrations.fromHook(id, {
            session_id: 'session',
            ...fields[id as keyof typeof fields],
          })[0],
          at: 5000,
        })
      }
      const [session] = projectEvents([
        { ...base, tool, agentId: 'named', kind: 'assigned', parentId: root },
        stop('named', 350),
        stop('nested'),
        stop('orphan'),
        { ...base, tool, agentId: 'nested', kind: 'assigned', parentId: 'named' },
        { ...base, tool, agentId: root, at: 6000 },
      ])
      const rows = flow(session.agents)
      assert.deepEqual(
        rows.map(({ agent, depth }) => [agent.id, depth]),
        [
          [root, 0],
          ['named', 1],
          ['nested', 2],
        ],
      )
      const measured = rows[1].agent
      assert.equal(measured.end! - measured.start, 350)
      assert.ok(measured.timed)
      assert.deepEqual(
        session.unidentified.map((e) => e.agentId),
        ['orphan'],
      )
      const missing = rows[2].agent
      assert.equal(missing.name, 'Subagent')
      assert.ok(!missing.timed)
      assert.equal(missing.status, 'completed')
    },
  )
}

for (const { id, name: tool } of integrations.catalog) {
  test(tool + ' excludes historical counters, retries and samples outside the window', () => {
    const agentId = id === 'hermes' ? base.sessionId : 'main'
    const history: AgentEvent[] = [
      { ...base, tokenTotal: 7_800_000 },
      { ...end, tokenTotal: 7_800_200 },
      { ...base, id: 'next', at: 6000, tokenTotal: 7_900_000 },
      { ...end, id: 'stop', at: 7000, tokenTotal: 7_900_042 },
      { ...end, id: 'retry', at: 8000, tokenTotal: 7_900_042 },
      { ...end, id: 'future', at: 9000, tokenTotal: 7_900_099 },
    ]
    const agent = projectEvents(history.reverse().map((e) => ({ ...e, tool, agentId })))[0]
      .agents[0]
    assert.equal(agent.tokens, 7_900_099)
    assert.equal(windowUsage(agent, 8000, 3000).total, 42)
    assert.equal(windowUsage(agent, 8000, 8000).total, 242)
    assert.equal(windowUsage(agent, 8000, 1000).total, undefined)
    const assigned = { ...base, tool, agentId, kind: 'assigned' as const }
    const lone = projectEvents([assigned, { ...end, tool, agentId, tokenTotal: 7_800_000 }])[0]
      .agents[0]
    assert.equal(windowUsage(lone, 6000, 6000).total, undefined)
    const recent = projectEvents([
      assigned,
      { ...end, tool, agentId, tokenTotal: 7_800_042, tokenBaseline: 7_800_000 },
    ])[0].agents[0]
    assert.equal(windowUsage(recent, 6000, 6000).total, 42)
  })
}

test('custom senders preserve independent roots, allow explicit baselines and validate durations', () => {
  const [session] = projectEvents([
    base,
    { ...base, id: 'assign', agentId: 'other', kind: 'assigned' },
    { ...end, agentId: 'other', tokenTotal: 50, durationMs: 1200 },
  ])
  assert.deepEqual(
    flow(session.agents).map((r) => r.depth),
    [0, 0],
  )
  assert.equal(windowUsage(session.agents[1], 5000, 5000).total, 50)
  assert.equal(session.agents[1].start, 3800)
  for (const fields of [
    { durationMs: -1 },
    { durationMs: 1.5 },
    { durationMs: 5001 },
    { tokenBaseline: 2 },
    { tokenTotal: 1, tokenBaseline: 2 },
  ])
    assert.throws(() => parseEvent({ ...end, ...fields }))
})

test('request increments and overlapping lifetime updates are counted once after resuming', () => {
  const [session] = projectEvents(
    [
      { ...base, tokenTotal: 7_800_000 },
      { ...base, id: 'request', kind: 'activity', at: 2000, tokens: 20 },
      { ...end, tokenTotal: 7_800_020 },
      { ...end, id: 'next', at: 6000, tokens: 4 },
      { ...end, id: 'final', at: 7000, tokenTotal: 7_800_024 },
    ].map((e) => ({ ...e, tool: 'Hermes Agent', agentId: 'session' }) as AgentEvent),
  )
  assert.equal(windowUsage(session.agents[0], 7000, 7000).total, 24)
  assert.equal(windowUsage(session.agents[0], 7000, 2000).total, 4)
})
