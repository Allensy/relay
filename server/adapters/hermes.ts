import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { AgentEvent } from '../../src/events.ts'
import type { Input } from './types.ts'
import { elapsed, object, str } from './lifecycle.ts'
import { recoverHermes } from './hermes-records.ts'
import { usage } from './records.ts'
import { providers } from '../../src/integrations.ts'
const name = providers.hermes
export const hermes: Adapter = {
  info: {
    id: 'hermes',
    name,
    description: 'Delegated goals, child agents, tool calls and outcomes.',
    monitoring:
      'Relay uses model request hooks and the local session database for usage and turn outcomes.',
    next: 'Run hermes chat in a terminal and approve the Relay hooks when prompted.',
  },
  detection: {
    path: '.hermes/config.yaml',
    home: 'HERMES_HOME',
    commands: { hermes: 'CLI' },
    app: { mac: 'Hermes', windows: 'Hermes', exe: 'Hermes.exe' },
  },
  configure: hookSettings({
    format: 'yaml',
    handler: 'command',
    events: [
      'on_session_start',
      'pre_llm_call',
      'post_api_request',
      'post_llm_call',
      'subagent_start',
      'on_tool_start',
      'post_tool_call',
      'subagent_stop',
      'on_session_end',
    ],
  }),
  normalize: hermesEvents,
  recover: recoverHermes,
  // Older databases store the same child session key in agentId only.
  restore: (e) => (e.parentId && !e.childSessionId ? { ...e, childSessionId: e.agentId } : e),
}
function hermesEvents(raw: Input, capture: boolean): AgentEvent[] {
  const extra = object(raw.extra)
  const caller = str(extra.parent_session_id ?? raw.parent_session_id)
  const session = str(raw.session_id) ?? caller
  if (!session) return []
  const child = str(extra.child_session_id) ?? str(extra.child_subagent_id)
  const event = raw.hook_event_name
  const e: AgentEvent = {
    id: randomUUID(),
    tool: name,
    at: Date.now(),
    sessionId: str(extra.conversation_id) ?? session,
    agentId: child ?? session,
    model: str(extra.model),
    project: str(basename(str(raw.cwd, 4000) ?? '')),
    kind: 'activity',
    turnId: str(extra.turn_id),
  }
  if (event === 'subagent_start' || event === 'subagent_stop') {
    if (!child) return [{ ...e, unlinked: true, message: 'Unlinked subagent event · ' + event }]
    e.childSessionId = child
    e.parentId = caller ?? session
    if (!str(extra.conversation_id)) e.sessionId = e.parentId
    e.name = str(extra.child_role)
    if (event === 'subagent_start')
      return [
        { ...e, kind: 'started', instructions: capture ? str(extra.child_goal, 32000) : undefined },
      ]
    return [
      {
        ...e,
        durationMs: elapsed(extra.duration_ms ?? raw.duration_ms),
        kind: extra.child_status === 'completed' ? 'completed' : 'failed',
        message: (capture ? str(extra.child_summary, 32000) : undefined) ?? str(extra.child_status),
      },
    ]
  }
  if (caller && caller !== session) {
    e.parentId = caller
    e.childSessionId = session
    e.sessionId = str(extra.conversation_id) ?? caller
  }
  if (event === 'post_api_request') {
    const tokens = usage(extra.usage)
    const request = str(extra.api_request_id)
    if (!request || tokens === undefined || tokens > 1e10) return []
    const id = createHash('sha256')
      .update(JSON.stringify([session, request]))
      .digest('hex')
    return [{ ...e, id, tokens, message: 'Model usage reported' }]
  }
  if (event === 'on_session_start' || event === 'pre_llm_call')
    return [
      { ...e, kind: 'started', instructions: capture ? str(extra.user_message, 32000) : undefined },
    ]
  if (event === 'post_llm_call')
    return [{ ...e, kind: 'completed', durationMs: elapsed(extra.duration_ms ?? raw.duration_ms) }]
  if (event === 'on_session_end') {
    if (!extra.completed && !extra.interrupted && !extra.failed) return []
    return [
      {
        ...e,
        kind: extra.failed || extra.interrupted ? 'failed' : 'completed',
        fallback: extra.completed === true && !extra.failed && !extra.interrupted,
      },
    ]
  }
  if (event !== 'on_tool_start' && event !== 'post_tool_call') return []
  const args = object(raw.tool_input)
  e.action = str(raw.tool_name)
  e.message = [
    event === 'on_tool_start' ? 'Started' : (str(extra.status) ?? 'Finished'),
    e.action,
    capture ? str(args.command ?? args.path, 32000) : undefined,
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 32000)
  return [e]
}
