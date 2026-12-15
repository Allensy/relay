import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { object, str } from './lifecycle.ts'
import type { Input } from './types.ts'

const tailBytes = 1024 * 1024

export async function codexTokenTotal(input: Input) {
  let path
  switch (input.hook_event_name) {
    case 'SubagentStop':
      if (str(input.agent_id)) path = str(input.agent_transcript_path, 4000)
      break
    case 'Stop':
    case 'Interrupt':
      if (!str(input.agent_id)) path = str(input.transcript_path, 4000)
      break
  }
  if (path) return (await readRollout(path))?.total
}

interface Rollout {
  total?: number
  turn?: { kind: 'completed' | 'failed' | 'started'; at: number; id?: string }
}

export async function readRollout(path: string): Promise<Rollout | undefined> {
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
      const result: Rollout = {}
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
        if (!result.turn && record.type === 'event_msg') {
          const type = payload.type
          const at = Date.parse(str(record.timestamp) ?? '')
          if (type === 'task_started' || type === 'turn_started')
            result.turn = { kind: 'started', at, id: str(payload.turn_id) }
          if (type === 'task_complete' || type === 'turn_complete' || type === 'turn_aborted')
            result.turn = {
              kind: type === 'turn_aborted' ? 'failed' : 'completed',
              at,
              id: str(payload.turn_id),
            }
        }
        const info = object(payload.info)
        const usage =
          record.type === 'token_usage_record'
            ? object(payload.thread_token_usage)
            : record.type === 'event_msg' && payload.type === 'token_count'
              ? object(info.total_token_usage)
              : {}
        const total = usage.total_tokens
        if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0)
          result.total ??= total
        if (result.turn && result.total !== undefined) break
      }
      return result
    } finally {
      await file.close()
    }
  } catch {
    // Some sessions have no readable transcript. Keep the lifecycle event.
  }
}
