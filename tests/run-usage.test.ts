import assert from 'node:assert/strict'
import test from 'node:test'
import { currentRunUsage, projectEvents, windowUsage, type AgentEvent } from '../src/events.ts'

function history(events: Partial<AgentEvent>[]) {
  return projectEvents(
    events.map((e, i) => ({
      id: String(i),
      at: i + 1,
      tool: 'Codex',
      sessionId: 'session',
      agentId: 'main',
      kind: 'activity',
      ...e,
    })),
  )[0].agents[0]
}

test('run usage spans the window and restarts on a resumed prompt', () => {
  const agent = history([
    { kind: 'started', tokenTotal: 1000 },
    { kind: 'completed', tokenTotal: 1070 },
    { kind: 'started', tokenTotal: 2000 },
    { tokenTotal: 2005 },
    { kind: 'started' },
    { kind: 'completed', tokenTotal: 2017 },
    { tokenTotal: 2017 },
  ])
  assert.equal(currentRunUsage(agent, 2), 70)
  assert.equal(currentRunUsage(agent, 3), undefined)
  assert.equal(currentRunUsage(agent, 4), 5)
  assert.equal(currentRunUsage(agent, 7), 17)
  assert.equal(windowUsage(agent, 7, 2).total, 12)
  assert.equal(agent.tokens, 2017)
})
test('a new turn ID resets an open run and ignores usage tagged to the previous turn', () => {
  const agent = history([
    { kind: 'started', turnId: 'old', tokens: 11 },
    { kind: 'started', turnId: 'new', tokens: 3 },
    { turnId: 'old', tokens: 22 },
    { kind: 'started', turnId: 'new', tokens: 4 },
  ])
  assert.equal(currentRunUsage(agent, 4), 7)
})
test('late assignments retain completed usage and reported zero is visible', () => {
  const agent = history([
    { kind: 'failed', tokens: 9 },
    { kind: 'assigned' },
    { kind: 'started' },
    { tokens: 0 },
  ])
  assert.equal(currentRunUsage(agent, 2), 9)
  assert.equal(currentRunUsage(agent, 3), undefined)
  assert.equal(currentRunUsage(agent, 4), 0)
})
