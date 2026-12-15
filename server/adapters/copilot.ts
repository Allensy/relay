import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { recoverCopilot, copilotSnapshot } from './copilot-records.ts'
import { lifecycle } from './lifecycle.ts'
import { providers } from '../../src/integrations.ts'
const name = providers.copilot
const events: Record<string, string> = {
  userPromptSubmitted: 'UserPromptSubmit',
  subagentStart: 'SubagentStart',
  preToolUse: 'PreToolUse',
  postToolUse: 'PostToolUse',
  subagentStop: 'SubagentStop',
  agentStop: 'Stop',
  sessionEnd: 'SessionEnd',
}
export const copilot: Adapter = {
  info: {
    id: 'copilot',
    name,
    description: 'Copilot agent sessions in VS Code or the Copilot CLI.',
    monitoring:
      'Relay reads CLI session events or VS Code chat records. Child counts require a matching agent ID.',
    next: 'Check Agent Customizations → Hooks under Copilot in VS Code and start a new chat.',
  },
  detection: {
    path: '.copilot/hooks/relay.json',
    home: 'COPILOT_HOME',
    commands: { code: 'VS Code', copilot: 'Copilot CLI' },
    app: {
      mac: 'Visual Studio Code',
      windows: 'Microsoft VS Code',
      exe: 'Code.exe',
      label: 'VS Code',
    },
    extension: 'github.copilot-chat-',
  },
  configure: hookSettings({
    format: 'json-v1',
    handler: 'typed',
    windows: 'powershell',
    passEvent: true,
    events: Object.keys(events),
  }),
  recover: recoverCopilot,
  snapshot: copilotSnapshot,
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
        status: raw.status ?? raw.reason ?? raw.stopReason ?? raw.stop_reason,
        session_id: raw.sessionId ?? raw.session_id,
        parent_session_id: raw.parentSessionId ?? raw.parent_session_id,
        child_session_id: raw.childSessionId ?? raw.child_session_id,
        agent_id: raw.agentId ?? raw.agent_id,
        agent_type: raw.agentName ?? raw.agentType ?? raw.agent_type,
        parent_agent_id: raw.parentAgentId ?? raw.parent_agent_id ?? 'main',
        tool_input: raw.toolArgs ?? raw.tool_input,
        tool_name: raw.toolName ?? raw.tool_name,
        last_assistant_message: raw.response,
      },
      capture,
    )
  },
}
