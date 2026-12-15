import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { Snapshot } from '../recovery.ts'
import { count } from './records.ts'
import { elapsed, object, str } from './lifecycle.ts'
import type { Input } from './types.ts'

const tailBytes = 1024 * 1024

export async function codexSnapshot(input: Input) {
  let path
  switch (input.hook_event_name) {
    case 'SubagentStop':
      if (str(input.agent_id)) path = str(input.agent_transcript_path, 4000)
      break
    case 'UserPromptSubmit':
    case 'Stop':
    case 'Interrupt':
      if (!str(input.agent_id)) path = str(input.transcript_path, 4000)
      break
  }
  if (path) return readRollout(path)
}

export async function readRollout(path: string): Promise<Snapshot | undefined> {
  if (!isAbsolute(path) || !path.endsWith('.jsonl')) return

  try {
    const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    try {
      const stat = await file.stat()
      if (!stat.isFile()) return
      const start = Math.max(0, stat.size - tailBytes)
      const buffer = Buffer.alloc(stat.size - start)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n')
      const result: Snapshot = {}
      let crossedStart = false
      // The tail can start midway through a JSONL record.
      for (let i = lines.length - 1; i >= (start ? 1 : 0); i--) {
        const line = lines[i]
        if (
          !/token_count|token_usage_record|task_started|turn_started|task_complete|turn_complete|turn_aborted/.test(
            line,
          )
        )
          continue
        const record = object(line)
        const payload = object(record.payload)
        if (record.type === 'event_msg') {
          const type = payload.type
          const at = Date.parse(str(record.timestamp) ?? '')
          const id = str(payload.turn_id)
          if (type === 'task_started' || type === 'turn_started') {
            result.turn ??= { kind: 'started', at, id }
            crossedStart = true
          }
          if (
            !result.turn &&
            (type === 'task_complete' || type === 'turn_complete' || type === 'turn_aborted')
          ) {
            result.turn = { kind: type === 'turn_aborted' ? 'failed' : 'completed', at, id }
            result.durationMs = elapsed(payload.duration_ms)
          }
        }
        const info = object(payload.info)
        const usage =
          record.type === 'token_usage_record'
            ? object(payload.thread_token_usage)
            : record.type === 'event_msg' && payload.type === 'token_count'
              ? object(info.total_token_usage)
              : {}
        const total = count(usage.total_tokens)
        if (total === undefined) continue
        if (result.total === undefined) {
          result.total = total
          result.measuredAt = count(Date.parse(str(record.timestamp) ?? ''))
        }
        // A token_count often repeats the preceding token_usage_record.
        // Keep scanning for that record or the counter before this turn.
        if (crossedStart) {
          if (total <= result.total) result.baseline ??= total
          break
        }
        const turn = count(object(payload.turn_token_usage).total_tokens)
        if (
          turn !== undefined &&
          total === result.total &&
          turn <= total &&
          (!result.turn?.id || !payload.turn_id || result.turn.id === payload.turn_id)
        )
          result.baseline ??= total - turn
      }
      return result
    } finally {
      await file.close()
    }
  } catch {
    // Some sessions have no readable transcript. Keep the lifecycle event.
  }
}
