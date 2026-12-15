import { providers } from '../../src/integrations.ts'
import { elapsed } from './lifecycle.ts'
import { randomUUID } from 'node:crypto'
import type { AgentEvent } from '../../src/events.ts'

interface Item {
  type: string
  tool?: string
  sender_thread_id?: string
  receiver_thread_ids?: string[]
  prompt?: string
  agents_states?: Record<string, { status: string; message?: string; duration_ms?: number }>
  command?: string
  text?: string
  status?: string
  items?: { completed: boolean }[]
}
interface RecordLine {
  type?: string
  thread_id?: string
  duration_ms?: number
  item?: Item
  usage?: { input_tokens: number; output_tokens: number }
  error?: { message: string }
}

// The parent stream reports snapshots of children on collaboration calls.
// Do not attribute the parent's commands or aggregate tokens to individual children.
export function codexStream(capture: boolean, project: string) {
  let sessionId = ''
  const terminal = new Set<string>()
  const text = (value?: string) =>
    capture && typeof value === 'string' && value.trim() ? value.slice(0, 32000) : undefined
  return (line: RecordLine): AgentEvent[] => {
    if (line.type === 'thread.started') {
      sessionId = line.thread_id ?? ''
      terminal.clear()
      return []
    }
    if (!sessionId || !line.type) return []
    const make = (): AgentEvent => ({
      id: 'codex-json-' + randomUUID(),
      tool: providers.codex,
      sessionId,
      project,
      agentId: 'main',
      name: 'Main agent',
      at: Date.now(),
      kind: 'activity',
    })
    if (line.type === 'turn.started') return [{ ...make(), kind: 'started' }]
    if (line.type === 'turn.failed')
      return [
        {
          ...make(),
          kind: 'failed',
          durationMs: elapsed(line.duration_ms),
          message: text(line.error?.message),
        },
      ]
    if (line.type === 'turn.completed') {
      const usage = line.usage
      return [
        {
          ...make(),
          kind: 'completed',
          durationMs: elapsed(line.duration_ms),
          tokens: usage ? usage.input_tokens + usage.output_tokens : undefined,
        },
      ]
    }
    const item = line.item
    if (!item || !['item.started', 'item.updated', 'item.completed'].includes(line.type)) return []
    if (item.type === 'collab_tool_call') {
      if (line.type !== 'item.completed') return []
      const ids = new Set([
        ...(item.receiver_thread_ids ?? []),
        ...Object.keys(item.agents_states ?? {}),
      ])
      const sender =
        item.sender_thread_id === sessionId ? 'main' : (item.sender_thread_id ?? 'main')
      const reply: AgentEvent[] = [
        {
          ...make(),
          agentId: sender,
          name: sender === 'main' ? 'Main agent' : undefined,
          action: item.tool,
          message: [item.tool, item.status].join(' '),
        },
      ]
      for (const id of ids) {
        const state = item.agents_states?.[id]
        const spawn = item.tool === 'spawn_agent'
        const assignment =
          spawn ||
          item.tool === 'followup_task' ||
          item.tool === 'send_input' ||
          item.tool === 'send_message'
        if (terminal.has(id) && !assignment) continue
        const e = { ...make(), agentId: id, name: 'Agent ' + id.slice(-6) }
        if (assignment && item.status === 'completed') {
          const kind = spawn || terminal.has(id) ? 'started' : 'assigned'
          reply.push({
            ...e,
            kind,
            parentId: spawn ? sender : undefined,
            childSessionId: spawn ? id : undefined,
            instructions: text(item.prompt),
            action: item.tool,
          })
          terminal.delete(id)
        }
        if (!state) continue
        const done = state.status === 'completed'
        const failed = ['interrupted', 'errored', 'shutdown', 'not_found'].includes(state.status)
        if (done || failed) terminal.add(id)
        if (!assignment || done || failed)
          reply.push({
            ...e,
            id: 'codex-json-' + randomUUID(),
            kind: done ? 'completed' : failed ? 'failed' : 'activity',
            durationMs: elapsed(state.duration_ms),
            message: text(state.message) ?? state.status,
          })
      }
      return reply
    }
    if (
      ![
        'command_execution',
        'file_change',
        'web_search',
        'agent_message',
        'todo_list',
        'mcp_tool_call',
        'tool_call',
      ].includes(item.type)
    )
      return []
    const progress = item.items?.length
      ? Math.round((100 * item.items.filter((step) => step.completed).length) / item.items.length)
      : undefined
    return [
      {
        ...make(),
        action: item.tool ?? item.type,
        progress,
        message:
          text(item.command) ??
          text(item.text) ??
          [item.type, item.status].filter(Boolean).join(' '),
      },
    ]
  }
}
