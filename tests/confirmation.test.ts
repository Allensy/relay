import assert from 'node:assert/strict'
import test from 'node:test'
import { integrations } from '../server/registry.ts'
import { candidates } from '../server/recovery.ts'
import { projectEvents, parseEvent, type AgentEvent } from '../src/events.ts'

const sessionId = 'repo'
const base: AgentEvent = {
  id: 'one',
  tool: 'Custom',
  sessionId,
  agentId: 'worker',
  kind: 'completed',
  at: 5000,
}
for (const { id, name } of integrations.catalog.filter((tool) => tool.id !== 'gemini')) {
  test(
    name + ' counts one worker and separates unmatched stops even with a role or duration',
    () => {
      const root = id === 'hermes' ? sessionId : 'main'
      function child(start: boolean, agentId?: string) {
        const native = {
          claude: { hook_event_name: start ? 'SubagentStart' : 'SubagentStop', agent_id: agentId },
          codex: { hook_event_name: start ? 'SubagentStart' : 'SubagentStop', agent_id: agentId },
          hermes: {
            hook_event_name: start ? 'subagent_start' : 'subagent_stop',
            extra: { child_session_id: agentId, child_status: 'completed' },
          },
          cursor: {
            hook_event_name: start ? 'subagentStart' : 'subagentStop',
            subagent_id: agentId,
          },
          copilot: { hook_event_name: start ? 'subagentStart' : 'subagentStop', agentId },
        }
        const [event] = integrations.fromHook(id, {
          session_id: sessionId,
          ...native[id as keyof typeof native],
        })
        return parseEvent({ ...event, at: start ? 2000 : 4000 })
      }
      const main = { ...base, tool: name, agentId: root }
      const orphan = child(false, '98de04')
      const failed = {
        ...child(false, 'a019ce'),
        kind: 'failed' as const,
        durationMs: 1200,
        name: 'Explore',
        tokens: 990,
      }
      const events: AgentEvent[] = [
        { ...main, kind: 'started', id: 'prompt', at: 1000 },
        child(true, '0d0947'),
        child(false, '0d0947'),
        orphan,
        failed,
        main,
      ]
      const [session] = projectEvents(events)
      assert.deepEqual(
        session.agents.map((a) => [a.id, a.status]),
        [
          [root, 'completed'],
          ['0d0947', 'completed'],
        ],
      )
      assert.deepEqual(
        session.unidentified.map((e) => e.agentId),
        ['98de04', 'a019ce'],
      )
      assert.deepEqual(
        session.unidentified.map((e) => e.kind),
        ['completed', 'failed'],
      )
      assert.equal(session.unidentified[1].durationMs, 1200)
      assert.equal(candidates(events).length, 2)
      const [updated] = projectEvents([
        ...events,
        child(true, '98de04'),
        { ...failed, id: 'dispatch', kind: 'assigned', at: 6000, tokens: undefined },
      ])
      assert.equal(updated.unidentified.length, 0)
      assert.equal(updated.agents.length, 4)
      assert.equal(updated.agents.find((a) => a.id === '98de04')!.end, 4000)
      const recovered = updated.agents.find((a) => a.id === 'a019ce')!
      assert.equal(recovered.status, 'failed')
      assert.equal(recovered.tokens, 990)
      assert.equal(recovered.start, 2800)
      const [missing] = projectEvents([...events, child(true), child(false)])
      assert.equal(missing.unidentified.length, 4)
      assert.equal(missing.agents[0].events.length, 2)
    },
  )
}

test('confirmation is scoped to a resolved identity and retains unmatched records without mutating history', () => {
  const unknown = [
    base,
    { ...base, id: 'two', kind: 'activity' as const, action: 'Read', tokens: 10, at: 4000 },
  ]
  const before = structuredClone(unknown)
  const start = { ...base, id: 'start', kind: 'started' as const, at: 1 }
  const [only] = projectEvents(unknown)
  assert.equal(only.agents.length, 0)
  assert.deepEqual(only.unidentified, unknown.toReversed())
  const sessions = projectEvents([
    ...unknown,
    { ...start, tool: 'Other' },
    { ...start, sessionId: 'other' },
    { ...start, agentId: 'another-worker' },
  ])
  const separate = sessions.find((s) => s.tool === base.tool && s.id === sessionId)!
  assert.equal(separate.unidentified.length, 2)
  assert.equal(separate.agents.length, 1)
  const [joined] = projectEvents([
    ...unknown,
    { ...start, sessionId: 'owner', childSessionId: sessionId },
  ])
  assert.equal(joined.unidentified.length, 0)
  assert.equal(joined.agents[0].events.length, 3)
  assert.equal(joined.agents[0].tokens, 10)
  assert.deepEqual(unknown, before)
})

test('Codex stream wait results cannot create workers without a dispatch', () => {
  const convert = integrations.stream('codex-json', false, 'repo')!
  convert({ type: 'thread.started', thread_id: 'run' })
  const events = [
    ...convert({ type: 'turn.started' }),
    ...convert({
      type: 'item.completed',
      item: {
        type: 'collab_tool_call',
        tool: 'wait',
        agents_states: { unknown: { status: 'completed' } },
      },
    }),
  ]
  const [session] = projectEvents(events)
  assert.deepEqual(
    session.agents.map((a) => a.id),
    ['main'],
  )
  assert.deepEqual(
    session.unidentified.map((e) => e.agentId),
    ['unknown'],
  )
})
