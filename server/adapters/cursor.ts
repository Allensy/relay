import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { recoverCursor, cursorSnapshot } from './cursor-records.ts'
import { lifecycle } from './lifecycle.ts'
import { providers } from '../../src/integrations.ts'
const name = providers.cursor
const events: Record<string, string> = {
  beforeSubmitPrompt: 'UserPromptSubmit',
  subagentStart: 'SubagentStart',
  preToolUse: 'PreToolUse',
  postToolUse: 'PostToolUse',
  subagentStop: 'SubagentStop',
  stop: 'Stop',
  sessionEnd: 'SessionEnd',
}
export const cursor: Adapter = {
  info: {
    id: 'cursor',
    name,
    description: 'Local Cursor Agent sessions and subagent tasks.',
    monitoring:
      'Relay checks local transcripts for turn endings. Tokens are available only when Cursor saves usage for that conversation.',
    next: 'Check Cursor Settings → Hooks, then start a new local Agent chat.',
  },
  detection: {
    path: '.cursor/hooks.json',
    commands: { cursor: 'CLI', 'cursor-agent': 'Cursor Agent' },
    app: { mac: 'Cursor', windows: 'Cursor', exe: 'Cursor.exe' },
  },
  configure: hookSettings({
    format: 'json-v1',
    handler: 'command',
    windows: 'powershell',
    events: Object.keys(events),
  }),
  recover: recoverCursor,
  snapshot: cursorSnapshot,
  normalize(raw, capture) {
    if (
      events[String(raw.hook_event_name)] === 'SessionEnd' &&
      !['complete', 'completed', 'error', 'abort', 'aborted', 'timeout'].includes(
        String(raw.reason),
      )
    )
      return []
    return lifecycle(
      name,
      {
        ...raw,
        hook_event_name: events[String(raw.hook_event_name)] ?? raw.hook_event_name,
        status: raw.status ?? raw.reason,
        session_id: raw.conversation_id ?? raw.session_id ?? raw.parent_conversation_id,
        parent_session_id: raw.parent_conversation_id ?? raw.parent_session_id,
        child_session_id: raw.child_conversation_id ?? raw.child_session_id,
        agent_id: raw.subagent_id ?? raw.agent_id,
        turn_id: raw.generation_id,
        agent_type: raw.subagent_type ?? raw.agent_type,
        prompt: raw.prompt ?? raw.task,
        model: raw.subagent_model ?? raw.model,
        last_assistant_message: raw.summary,
        cwd: raw.cwd ?? (Array.isArray(raw.workspace_roots) ? raw.workspace_roots[0] : undefined),
      },
      capture,
    )
  },
}
