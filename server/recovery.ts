import { createHash } from 'node:crypto'
import { projectEvents, type AgentEvent, type Agent } from '../src/events.ts'

export interface Snapshot {
  total?: number
  baseline?: number
  measuredAt?: number
  durationMs?: number
  turn?: { kind: 'completed' | 'failed' | 'started'; at: number; id?: string }
}

export const waitingForPrompt = 'Turn complete · Waiting for prompt'

export function candidates(events: AgentEvent[]) {
  return projectEvents(events)
    .flatMap((session) => session.agents)
    .filter((agent) => {
      // Allow final usage to arrive after a stop hook or a lagging transcript write.
      const last = agent.events.at(-1)!
      return !agent.end || last.tokenTotal === undefined || Date.now() - agent.end < 60000
    })
    .sort((a, b) => b.events.at(-1)!.at - a.events.at(-1)!.at)
    .slice(0, 24)
}

export function reconcile(agent: Agent, snapshot: Snapshot): AgentEvent[] {
  const last = agent.events.at(-1)!
  const { turn } = snapshot
  const turnId = agent.events.findLast((e) => e.turnId || e.kind === 'started')?.turnId
  if (turnId && turn?.id && turn.id !== turnId) return []
  const total = snapshot.total
  const finished =
    agent.status === 'running' &&
    turn &&
    turn.kind !== 'started' &&
    turn.at >= last.at &&
    turn.at <= Date.now() + 60000
  const changed =
    total !== undefined &&
    (total > agent.tokens ||
      !agent.events.some((e) => e.tokens !== undefined || e.tokenTotal !== undefined))
  if (!finished && !changed) return []
  const measured = snapshot.measuredAt
  const at = finished
    ? turn.at
    : measured !== undefined &&
        measured > last.at &&
        measured <= Date.now() &&
        agent.end === undefined
      ? measured
      : last.at
  const kind = finished ? turn.kind : 'activity'
  let message = 'Token usage updated'
  if (kind === 'failed') message = 'Turn interrupted'
  if (kind === 'completed') message = agent.id === 'main' ? waitingForPrompt : 'Turn completed'
  return [
    {
      id: createHash('sha256')
        .update(JSON.stringify(['recovery', agent.id, kind, at, total]))
        .digest('hex'),
      tool: last.tool,
      sessionId: last.sessionId,
      agentId: agent.id,
      turnId,
      at,
      kind,
      fallback: finished ? true : undefined,
      tokenTotal: total,
      tokenBaseline: snapshot.baseline,
      durationMs:
        finished && snapshot.durationMs !== undefined && snapshot.durationMs <= at
          ? snapshot.durationMs
          : undefined,
      message,
    },
  ]
}
