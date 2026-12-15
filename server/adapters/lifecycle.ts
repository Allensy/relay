import { randomUUID, createHash } from 'node:crypto'
import { basename } from 'node:path'
import { waitingForPrompt } from '../recovery.ts'
import type { Input } from './types.ts'
import type { AgentEvent } from '../../src/events.ts'

export function str(value: unknown, max = 200) {
  return typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined
}
export function object(value: unknown): Input {
  if (typeof value === 'string') {
    try {
      return object(JSON.parse(value))
    } catch {
      return {}
    }
  }
  return value && typeof value === 'object' ? (value as Input) : {}
}

export function elapsed(value: unknown) {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= Date.now()
    ? value
    : undefined
}

export const lifecycleEvents = [
  'UserPromptSubmit',
  'SubagentStart',
  'PreToolUse',
  'PostToolUse',
  'SubagentStop',
  'Stop',
]
export function lifecycle(
  tool: string,
  input: Input,
  capture: boolean,
  transcript?: string,
): AgentEvent[] {
  const source = str(input.session_id)
  const agentId = str(input.agent_id) || 'main'
  const caller = agentId !== 'main' ? str(input.parent_session_id) : undefined
  const sessionId = caller ?? source
  if (!sessionId) throw Error('Missing session_id')
  const event = input.hook_event_name
  const toolName = str(input.tool_name)
  const callId = str(input.tool_use_id)
  const args = object(input.tool_input)
  const response = object(input.tool_response)
  const text = (value: unknown) => (capture ? str(value, 32000) : undefined)
  const prompt = text(input.prompt) ?? text(input.instructions) ?? text(transcript)
  const id = callId
    ? createHash('sha256')
        .update(JSON.stringify([agentId, event, callId]))
        .digest('hex')
    : randomUUID()
  const e: AgentEvent = {
    id,
    tool,
    sessionId,
    agentId,
    at: Date.now(),
    turnId: agentId === 'main' ? str(input.turn_id ?? input.prompt_id) : undefined,
    kind: 'activity',
    project: str(basename(str(input.cwd, 4000) ?? '')),
    model: str(input.model),
    name: agentId === 'main' ? 'Main agent' : str(input.agent_type),
  }
  if ((event === 'SubagentStart' || event === 'SubagentStop') && !str(input.agent_id)) {
    // Never finish a parent or guess a sibling's identity when a host omits the child ID.
    return [
      {
        ...e,
        unlinked: true,
        message: [event, str(input.agent_type), str(input.status), prompt]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 32000),
      },
    ]
  }
  if (agentId !== 'main') {
    e.parentId = str(input.parent_agent_id)
    const child = str(input.child_session_id) ?? (caller ? source : undefined)
    if (child && child !== sessionId) e.childSessionId = child
  }
  switch (event) {
    case 'UserPromptSubmit':
    case 'SubagentStart':
      return [
        {
          ...e,
          kind: 'started',
          instructions: prompt,
          parentId: agentId === 'main' ? undefined : (str(input.parent_agent_id) ?? 'main'),
        },
      ]
    case 'Idle':
    case 'SessionEnd':
    case 'SubagentStop':
    case 'Stop': {
      const failed = [
        'error',
        'failed',
        'aborted',
        'abort',
        'timeout',
        'cancelled',
        'canceled',
        'interrupted',
      ].includes(String(input.status))
      return [
        {
          ...e,
          durationMs: elapsed(input.duration_ms ?? input.durationMs),
          kind: failed ? 'failed' : 'completed',
          fallback: event === 'Idle' || event === 'SessionEnd' || undefined,
          instructions: prompt,
          message:
            text(input.last_assistant_message) ??
            (!failed && agentId === 'main' ? waitingForPrompt : undefined),
        },
      ]
    }
    case 'StopFailure':
    case 'Interrupt':
      return [
        {
          ...e,
          kind: 'failed',
          durationMs: elapsed(input.duration_ms ?? input.durationMs),
          message: text(input.error) ?? String(event),
        },
      ]
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const label =
        event === 'PreToolUse' ? 'Started' : event === 'PostToolUse' ? 'Finished' : 'Failed'
      const detail =
        text(args.command) ?? text(args.file_path) ?? text(args.description) ?? text(args.query)
      const activity: AgentEvent = {
        ...e,
        action: toolName,
        message: [label, toolName, detail].filter(Boolean).join(' ').slice(0, 32000),
      }
      if (event === 'PostToolUse' && ['Agent', 'Task', 'spawn_agent'].includes(toolName ?? '')) {
        const child = str(response.agentId) ?? str(response.agent_id)
        if (child && child !== agentId) {
          return [
            activity,
            {
              ...e,
              id: id + '-task',
              kind: 'assigned',
              durationMs: elapsed(response.totalDurationMs),
              agentId: child,
              childSessionId:
                str(response.child_session_id ?? response.childSessionId) ??
                (toolName === 'spawn_agent' ? child : undefined),
              turnId: undefined,
              parentId: agentId,
              instructions: text(args.prompt) ?? text(args.message) ?? text(response.prompt),
              name: str(args.subagent_type) ?? str(args.agent_type),
              model: str(response.resolvedModel) ?? str(args.model),
              message: capture ? str(args.description) : undefined,
            },
          ]
        }
      }
      return [activity]
    }
    default:
      return []
  }
}
