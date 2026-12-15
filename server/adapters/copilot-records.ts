import { dirname, join } from 'node:path'
import type { AgentEvent } from '../../src/events.ts'
import { reconcile, type Snapshot } from '../recovery.ts'
import { object, str } from './lifecycle.ts'
import {
  count,
  editorHome,
  folders,
  locateRecord,
  readRecords,
  safeId,
  time,
  usage,
  type Reader,
} from './records.ts'
import type { Adapter, Input } from './types.ts'

function sum(values: Iterable<number>) {
  let total: number | undefined
  for (const n of values) total = (total ?? 0) + n
  return count(total)
}

function cliReader(agentId: string): Reader {
  const records = new Map<string, number>()
  const calls = new Map<string, number>()
  let shutdown: number | undefined
  let turn: Snapshot['turn']
  let delegated = false
  let finalMessage = false
  return {
    add(row) {
      if (row.checkpoint === true) return
      const data = object(row.data)
      const owner = str(row.agentId) ?? str(data.agentId)
      if (owner || data.parentToolCallId || row.type === 'subagent.started') delegated = true
      if (!owner && String(row.type).startsWith('subagent.')) return
      if ((owner ?? 'main') !== agentId || (!owner && data.parentToolCallId)) return
      const at = time(row.occurredAt ?? row.timestamp)
      const id = str(data.apiCallId) ?? str(row.id)
      switch (row.type) {
        case 'session.usage_record':
        case 'assistant.usage': {
          const total = usage(data.usage ?? data)
          if (id && total !== undefined)
            (row.type === 'session.usage_record' ? records : calls).set(id, total)
          break
        }
        case 'user.message':
        case 'assistant.turn_start':
        case 'subagent.started':
          turn = undefined
          finalMessage = false
          break
        case 'assistant.message':
          finalMessage =
            Boolean(data.content) &&
            (!Array.isArray(data.toolRequests) || !data.toolRequests.length)
          break
        case 'assistant.turn_end':
          if (finalMessage) turn = { at, kind: 'completed' }
          break
        case 'session.shutdown': {
          const metrics = object(data.agentMetrics)
          const main = object(metrics.main)
          const models =
            main.modelMetrics ??
            (!delegated && !Object.keys(metrics).length ? data.modelMetrics : undefined)
          shutdown = sum(
            Object.values(object(models)).flatMap((model) => usage(object(model).usage) ?? []),
          )
          turn = { at, kind: data.shutdownType === 'error' ? 'failed' : 'completed' }
          break
        }
        case 'session.idle':
        case 'session.task_complete':
        case 'subagent.completed':
          turn = { at, kind: data.cancelled === true ? 'failed' : 'completed' }
          break
        case 'abort':
        case 'subagent.failed':
          turn = { at, kind: 'failed' }
          break
      }
    },
    finish() {
      return { turn, total: sum(records.values()) ?? sum(calls.values()) ?? shutdown }
    },
  }
}

// VS Code saves chat state as an initial snapshot followed by path-based edits.
// Keep only numeric counters and terminal evidence from each request.
interface Request {
  input?: number
  output?: number
  started?: number
  elapsed?: number
  completed?: number
  failed?: boolean
}

function requestFields(row: Input): Request {
  const result = object(row.result)
  const metadata = object(result.metadata)
  return {
    input: count(row.promptTokens ?? metadata.promptTokens),
    output: count(row.completionTokens ?? metadata.outputTokens),
    started: count(row.timestamp),
    elapsed: count(object(result.timings).totalElapsed),
    completed: count(row.completedAt),
    failed: row.isCanceled === true || Boolean(result.errorDetails),
  }
}

function vscodeReader(): Reader {
  let requests: Request[] = []
  return {
    add(row) {
      const path = row.k
      if (row.kind === 0) {
        const items = object(row.v).requests
        if (Array.isArray(items)) requests = items.map((item) => requestFields(object(item)))
      } else if (Array.isArray(path) && path[0] === 'requests') {
        if (row.kind === 2 && path.length === 1 && Array.isArray(row.v)) {
          if (count(row.i) !== undefined && Number(row.i) < requests.length)
            requests.length = Number(row.i)
          for (const item of row.v) requests.push(requestFields(object(item)))
        }
        if (row.kind !== 1 || typeof path[1] !== 'number') return
        const request = requests[path[1]]
        if (!request) return
        if (path.length === 2) requests[path[1]] = requestFields(object(row.v))
        if (path.length !== 3) return
        switch (path[2]) {
          case 'promptTokens':
            request.input = count(row.v)
            break
          case 'completionTokens':
            request.output = count(row.v)
            break
          case 'completedAt':
            request.completed = count(row.v)
            break
          case 'isCanceled':
            request.failed = row.v === true
            break
          case 'result': {
            const result = requestFields({ result: row.v })
            request.input = result.input ?? request.input
            request.output = result.output ?? request.output
            request.elapsed = result.elapsed
            request.failed ||= result.failed
          }
        }
      }
    },
    finish() {
      const total = sum(
        requests.flatMap((r) => usage({ inputTokens: r.input, outputTokens: r.output }) ?? []),
      )
      const last = requests.at(-1)
      const at =
        last?.completed ??
        (last?.started && last.elapsed !== undefined ? last.started + last.elapsed : undefined)
      return { total, turn: at ? { at, kind: last?.failed ? 'failed' : 'completed' } : undefined }
    },
  }
}

export const recoverCopilot: NonNullable<Adapter['recover']> = async (home, host, agents) => {
  let roots: string[] | undefined
  const updates: AgentEvent[] = []
  for (const agent of agents) {
    const { sessionId, agentId } = agent.events[0]
    if (!safeId(sessionId) || !safeId(agentId)) continue
    const path = join(dirname(home), 'session-state', sessionId, 'events.jsonl')
    let snapshot = await readRecords(path, 'copilot:' + agentId, () => cliReader(agentId))
    if (!snapshot && agentId === 'main') {
      if (!roots) {
        const base = editorHome(host, 'Code')
        const workspaces = await folders(join(base, 'workspaceStorage'))
        roots = [
          ...workspaces.map((w) => join(w, 'chatSessions')),
          join(base, 'globalStorage', 'emptyWindowChatSessions'),
        ]
      }
      snapshot = await readRecords(
        await locateRecord(roots, sessionId + '.jsonl'),
        'vscode',
        vscodeReader,
      )
    }
    if (snapshot) updates.push(...reconcile(agent, snapshot))
  }
  return updates
}

export const copilotTotal: NonNullable<Adapter['tokenTotal']> = async (input) => {
  if (
    !['agentStop', 'Stop', 'subagentStop', 'SubagentStop', 'sessionEnd'].includes(
      String(input.hook_event_name),
    )
  )
    return
  const agent = str(input.agentId ?? input.agent_id)
  if (String(input.hook_event_name).toLowerCase() === 'subagentstop' && !agent) return
  const path = str(input.transcriptPath ?? input.transcript_path, 4000)
  const snapshot = await readRecords(path, 'copilot:' + (agent ?? 'main'), () =>
    cliReader(agent ?? 'main'),
  )
  return snapshot?.total ?? usage(agent ? input.agentUsage : input.sessionUsage)
}
