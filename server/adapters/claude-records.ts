import { join } from 'node:path'
import type { AgentEvent } from '../../src/events.ts'
import { reconcile, type Snapshot } from '../recovery.ts'
import { object, str } from './lifecycle.ts'
import {
  summarize,
  type Measurement,
  folders,
  locateRecord,
  readRecords,
  safeId,
  time,
  usage,
  type Reader,
} from './records.ts'
import type { Adapter, Input } from './types.ts'

function claudeReader(id: string, since?: number): Reader {
  const requests = new Map<string, Measurement>()
  let turn: Snapshot['turn']
  let promptAt: number | undefined
  return {
    add(row) {
      if (id === 'main' && row.isSidechain === true) return
      if (row.agentId && row.agentId !== id) return
      if (row.type === 'user') {
        const content = object(row.message).content
        const at = time(row.timestamp)
        if (
          Number.isFinite(at) &&
          (typeof content === 'string' ||
            (Array.isArray(content) && content.some((item) => item?.type === 'text')))
        )
          promptAt = at
        turn = undefined
        return
      }
      if (row.type !== 'assistant') return
      const message = object(row.message)
      const total = usage(message.usage, true)
      // Multiple content blocks can represent the same model request.
      const key = str(message.id) ?? str(row.requestId) ?? str(row.uuid)
      if (key && total !== undefined) requests.set(key, { tokens: total, at: time(row.timestamp) })
      const reason = message.stop_reason
      const at = time(row.timestamp)
      turn = undefined
      if (reason === 'end_turn' || reason === 'stop_sequence') turn = { kind: 'completed', at }
      if (row.isApiErrorMessage === true || reason === 'refusal' || reason === 'max_tokens')
        turn = { kind: 'failed', at }
    },
    finish() {
      return {
        turn,
        durationMs:
          turn && promptAt !== undefined && turn.at >= promptAt ? turn.at - promptAt : undefined,
        ...summarize(requests.values(), since ?? promptAt),
      }
    },
  }
}

export async function claudeSnapshot(input: Input) {
  if (
    ![
      'UserPromptSubmit',
      'SubagentStart',
      'Stop',
      'StopFailure',
      'Interrupt',
      'SubagentStop',
    ].includes(String(input.hook_event_name))
  )
    return
  const id = str(input.agent_id)
  if (input.hook_event_name === 'SubagentStop' && !id) return
  const path = str(id ? input.agent_transcript_path : input.transcript_path, 4000)
  return readRecords(path, 'claude:' + (id ?? 'main'), () => claudeReader(id ?? 'main'))
}

export const recoverClaude: NonNullable<Adapter['recover']> = async (home, _host, agents) => {
  const projects = await folders(join(home, 'projects'))
  const updates: AgentEvent[] = []
  for (const agent of agents) {
    const { sessionId, agentId } = agent.events.at(-1)!
    if (!safeId(sessionId) || !safeId(agentId)) continue
    const parts =
      agentId === 'main'
        ? [sessionId + '.jsonl']
        : [sessionId, 'subagents', 'agent-' + agentId + '.jsonl']
    const path = await locateRecord(projects, ...parts)
    const record = await readRecords(path, 'claude:' + agentId + ':' + agent.start, () =>
      claudeReader(agentId, agent.timed ? agent.start : undefined),
    )
    if (record) updates.push(...reconcile(agent, record))
  }
  return updates
}
