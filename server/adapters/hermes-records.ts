import { join } from 'node:path'
import { reconcile, type Snapshot } from '../recovery.ts'
import { count, readDatabase, usage } from './records.ts'
import type { Adapter } from './types.ts'

export const recoverHermes: NonNullable<Adapter['recover']> = async (home, _host, agents) =>
  readDatabase(join(home, 'state.db'), (db) => {
    const fields = new Set(
      db
        .prepare('PRAGMA table_info(sessions)')
        .all()
        .map((c) => c.name),
    )
    const columns = [
      'input_tokens',
      'output_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
      'end_reason',
      'ended_at',
    ].filter((key) => fields.has(key))
    const session = db.prepare('SELECT ' + columns.join(',') + ' FROM sessions WHERE id = ?')
    const messages = new Set(
      db
        .prepare('PRAGMA table_info(messages)')
        .all()
        .map((c) => c.name),
    )
    const latest = messages.has('finish_reason')
      ? db.prepare(
          'SELECT timestamp,role,finish_reason FROM messages WHERE session_id = ? ' +
            (messages.has('active') ? 'AND active = 1 ' : '') +
            'ORDER BY timestamp DESC LIMIT 1',
        )
      : undefined
    return agents.flatMap((agent) => {
      const row = session.get(agent.id)
      if (!row) return []
      const total = usage(row, true)
      // Session counters default to zero even before the first model response.
      const snapshot: Snapshot = { total: total || undefined }
      const message = latest?.get(agent.id)
      if (message?.role === 'assistant' && typeof message.timestamp === 'number') {
        const at = Math.round(message.timestamp * 1000)
        if (
          ['stop', 'end_turn', 'stop_sequence', 'completed'].includes(String(message.finish_reason))
        )
          snapshot.turn = { at, kind: 'completed' }
        if (
          ['error', 'aborted', 'interrupted', 'cancelled'].includes(String(message.finish_reason))
        )
          snapshot.turn = { at, kind: 'failed' }
      }
      if (
        !snapshot.turn &&
        typeof row.ended_at === 'number' &&
        count(Math.round(row.ended_at * 1000))
      ) {
        const at = Math.round(row.ended_at * 1000)
        if (['completed', 'success', 'normal'].includes(String(row.end_reason)))
          snapshot.turn = { at, kind: 'completed' }
        if (['error', 'failed', 'interrupted', 'aborted'].includes(String(row.end_reason)))
          snapshot.turn = { at, kind: 'failed' }
      }
      return reconcile(agent, snapshot)
    })
  }) ?? []
