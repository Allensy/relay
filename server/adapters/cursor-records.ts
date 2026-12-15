import { join } from 'node:path'
import type { AgentEvent } from '../../src/events.ts'
import { reconcile, type Snapshot } from '../recovery.ts'
import {
  count,
  editorHome,
  folders,
  locateRecord,
  readDatabase,
  readRecords,
  safeId,
  time,
  usage,
  type Reader,
} from './records.ts'
import type { Adapter } from './types.ts'
import { str } from './lifecycle.ts'

function cursorReader(): Reader {
  let turn: Snapshot['turn']
  return {
    add(row) {
      if (row.role === 'user' || row.role === 'assistant') turn = undefined
      if (row.type !== 'turn_ended') return
      const at = time(row.timestamp)
      const id = str(row.generation_id)
      if (row.status === 'success' || row.status === 'completed')
        turn = { kind: 'completed', at, id }
      if (row.status === 'error' || row.status === 'aborted') turn = { kind: 'failed', at, id }
    },
    finish(modified) {
      // Older versions only timestamp the file. Use that bound only when
      // the final conversation record is an explicit turn_ended marker.
      if (turn && !Number.isFinite(turn.at)) turn.at = modified
      return { turn }
    },
  }
}

export const recoverCursor: NonNullable<Adapter['recover']> = async (home, host, agents) => {
  const projects = await folders(join(home, 'projects'))
  const updates: AgentEvent[] = []
  const file = join(editorHome(host, 'Cursor'), 'globalStorage', 'state.vscdb')
  const totals = readDatabase(file, (db) => {
    // Restrict the range to one composer and extract numeric fields only.
    const bubbles =
      db.prepare(`SELECT coalesce(json_extract(CAST(value AS TEXT),'$.tokenCount.inputTokens'),json_extract(CAST(value AS TEXT),'$.usage.inputTokens')) AS i,
      coalesce(json_extract(CAST(value AS TEXT),'$.tokenCount.outputTokens'),json_extract(CAST(value AS TEXT),'$.usage.outputTokens')) AS o
      FROM cursorDiskKV WHERE key >= ? AND key < ? AND json_valid(CAST(value AS TEXT))
      AND json_extract(CAST(value AS TEXT),'$.type')=2`)
    const result = new Map<string, number>()
    for (const agent of agents) {
      const id = agent.id === 'main' ? agent.events[0].sessionId : agent.id
      if (!safeId(id)) continue
      const prefix = 'bubbleId:' + id
      const sum = bubbles
        .all(prefix + ':', prefix + ';')
        .reduce((n, row) => n + (count(row.i) ?? 0) + (count(row.o) ?? 0), 0)
      if (sum > 0 && count(sum)) result.set(agent.key, sum)
    }
    return result
  })
  for (const agent of agents) {
    const { sessionId, agentId } = agent.events[0]
    if (!safeId(sessionId) || !safeId(agentId)) continue
    const parts = agentId === 'main' ? [sessionId + '.jsonl'] : ['subagents', agentId + '.jsonl']
    const path = await locateRecord(projects, 'agent-transcripts', sessionId, ...parts)
    const snapshot = await readRecords(path, 'cursor', cursorReader)
    updates.push(...reconcile(agent, { turn: snapshot?.turn, total: totals?.get(agent.key) }))
  }
  return updates
}

export const cursorTotal: NonNullable<Adapter['tokenTotal']> = async (input) => {
  if (input.hook_event_name === 'subagentStop' && (input.subagent_id || input.agent_id))
    return usage(input.subagent_usage)
  if (input.hook_event_name === 'stop' || input.hook_event_name === 'sessionEnd')
    return usage(input.session_usage)
}
