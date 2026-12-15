import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AgentEvent } from '../../src/events.ts'
import type { Input } from './types.ts'
import { object, str } from './lifecycle.ts'
import { count, safeId, time, summarize, type Measurement } from './records.ts'

function stableId(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

type Action = { name: string; at: number; message: string }

function toolEvents(
  owner: Pick<AgentEvent, 'tool' | 'sessionId' | 'agentId'>,
  actions: Map<string, Action>,
  since: number,
): AgentEvent[] {
  return Array.from(actions)
    .filter(([, action]) => action.at >= since)
    .map(([id, action]) => ({
      ...owner,
      id,
      at: action.at,
      kind: 'activity',
      action: action.name,
      message: action.message,
    }))
}

// Gemini appends a replacement message when its usage arrives. Keep one measurement
// per message ID, even when tool results or a legacy checkpoint repeat the message.
async function readRecording(file: string, owner: string, capture: boolean, since?: number) {
  let handle
  try {
    handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
    const stat = await handle.stat()
    if (
      (since !== undefined && stat.mtimeMs < since) ||
      !stat.isFile() ||
      stat.size === 0 ||
      stat.size > 128 * 1024 * 1024
    )
      return
    let header: Input | undefined
    let meta: Input = {}
    let promptAt: number | undefined
    let model: string | undefined
    const delegates = new Map<
      string,
      { name?: string; reason?: string; objective?: string; at: number }
    >()
    const actions = new Map<string, Action>()
    const requests = new Map<string, Measurement>()
    function message(row: Input) {
      const at = time(row.timestamp)
      const parts = Array.isArray(row.content) ? row.content : []
      // Gemini records tool responses as user messages within the same turn.
      if (
        row.type === 'user' &&
        !parts.some((part) => object(part).functionResponse) &&
        Number.isFinite(at)
      )
        promptAt = Math.max(promptAt ?? 0, at)
      const id = str(row.id)
      if (row.type === 'gemini') model = str(row.model) ?? model
      if (Array.isArray(row.toolCalls))
        for (const value of row.toolCalls) {
          const call = object(value)
          const display = object(call.resultDisplay)
          const childId = str(call.agentId)
          const at = time(call.timestamp)
          const callId = str(call.id)
          const tool = str(call.name)
          if (callId && tool && Number.isFinite(at)) {
            const label =
              call.status === 'scheduled'
                ? 'Started'
                : call.status === 'success'
                  ? 'Finished'
                  : call.status === 'error'
                    ? 'Failed'
                    : 'Used'
            const args = object(call.args)
            const detail = capture ? str(args.command ?? args.file_path, 31000) : undefined
            actions.set(stableId([owner, callId, label]), {
              name: tool,
              at,
              message: [label, tool, detail].filter(Boolean).join(' '),
            })
          }
          if (childId && display.isSubagentProgress === true)
            delegates.set(childId, {
              name: str(display.agentName),
              reason:
                str(display.terminateReason) ??
                (display.state === 'completed'
                  ? 'GOAL'
                  : display.state === 'error'
                    ? 'ERROR'
                    : undefined),
              objective: capture ? str(object(call.args).prompt, 32000) : undefined,
              at,
            })
        }
      const tokens = count(object(row.tokens).total)
      if (id && row.type === 'gemini' && tokens !== undefined) requests.set(id, { at, tokens })
    }
    const stream = handle.createReadStream({ end: stat.size - 1, autoClose: false })
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line.trim()) continue
      const row = object(line)
      if (!header) {
        if (row.sessionId !== owner) return
        header = row
      }
      const update = object(row.$set)
      if (row.subagentMetadata || update.subagentMetadata)
        meta = object(update.subagentMetadata ?? row.subagentMetadata)
      if (Array.isArray(update.messages)) for (const msg of update.messages) message(object(msg))
      message(row)
    }
    if (!header) return
    return {
      kind: header.kind,
      start: time(header.startTime),
      promptAt,
      parent: str(meta.parentSessionId),
      name: str(meta.agentName),
      model: model ?? str(meta.model),
      delegates,
      actions,
      objective: capture ? str(meta.objective, 32000) : undefined,
      reason: str(meta.terminateReason),
      duration: count(meta.durationMs),
      ...summarize(
        requests.values(),
        header.kind === 'subagent' ? time(header.startTime) : promptAt,
      ),
    }
  } catch {
    // CLI recordings are optional and may be rotated while hooks run.
  } finally {
    await handle?.close()
  }
}

export async function geminiRecordingEvents(input: Input, root: AgentEvent, capture: boolean) {
  const events = [root]
  const file = str(input.transcript_path, 4000)
  if (!file || !isAbsolute(file) || !file.endsWith('.jsonl') || !safeId(root.sessionId))
    return events
  const main = await readRecording(file, root.sessionId, capture)
  if (!main || main.kind === 'subagent') return events
  root.model = main.model
  root.tokenTotal = main.total
  if (root.kind === 'started') return events
  root.tokenBaseline = main.baseline
  const since = main.promptAt
  const chats = dirname(file)
  if (since === undefined || basename(chats) !== 'chats') return events
  // Tool hooks have only a session ID, including calls inside a worker. Use the
  // owning transcript and call ID when available to avoid echoing a child on main.
  if (root.kind === 'activity') {
    events.length = 0
    if (main.total !== undefined)
      events.push({
        tool: root.tool,
        sessionId: root.sessionId,
        agentId: 'main',
        id: stableId(['main-usage', String(main.total)]),
        kind: 'activity',
        at: root.at,
        tokenTotal: main.total,
        tokenBaseline: main.baseline,
        message: 'Token usage updated',
      })
  }
  events.push(
    ...toolEvents(
      { tool: root.tool, sessionId: root.sessionId, agentId: 'main' },
      main.actions,
      since,
    ),
  )
  // Never discover workers by role, workspace or timestamp alone. Each directory,
  // recording header and parent link must agree before a child is projected.
  const parents = [{ id: root.sessionId, delegates: main.delegates }]
  const seen = new Set([root.sessionId])
  for (const { id: parent, delegates } of parents) {
    const dir = join(chats, parent)
    if (!(await lstat(dir).catch(() => undefined))?.isDirectory()) continue
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
      const id = basename(entry.name, '.jsonl')
      if (id === 'main' || !safeId(id) || seen.has(id)) continue
      const dispatch = delegates.get(id)
      const child = await readRecording(join(dir, entry.name), id, capture, since)
      if (
        child?.kind !== 'subagent' ||
        (child.parent ? child.parent !== parent : !dispatch) ||
        !Number.isFinite(child.start) ||
        child.start < since
      )
        continue
      seen.add(id)
      parents.push({ id, delegates: child.delegates })
      const base = {
        tool: root.tool,
        sessionId: root.sessionId,
        agentId: id,
        childSessionId: id,
        parentId: parent === root.sessionId ? 'main' : parent,
        name: child.name ?? dispatch?.name,
        project: root.project,
        model: child.model,
      }
      events.push({ ...base, id: 'gemini-start-' + id, kind: 'started', at: child.start })
      const task = child.objective ?? dispatch?.objective
      if (task)
        events.push({
          ...base,
          id: 'gemini-task-' + id,
          kind: 'assigned',
          instructions: task,
          at: child.start,
        })
      events.push(...toolEvents(base, child.actions, child.start))
      if (child.total !== undefined)
        events.push({
          ...base,
          id: 'gemini-usage-' + id + '-' + child.total,
          kind: 'activity',
          at: child.measuredAt ?? child.start,
          tokenTotal: child.total,
          tokenBaseline: 0,
        })
      const reason = child.reason ?? dispatch?.reason
      const observedEnd = dispatch && Number.isFinite(dispatch.at) ? dispatch.at : root.at
      if (reason)
        events.push({
          ...base,
          id: 'gemini-stop-' + id,
          kind: reason === 'GOAL' ? 'completed' : 'failed',
          at: child.duration === undefined ? observedEnd : child.start + child.duration,
          durationMs: child.duration,
          message: reason,
        })
    }
  }
  return events
}
