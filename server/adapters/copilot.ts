import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { lifecycle } from './lifecycle.ts'
const name = 'VS Code · Copilot'
const events: Record<string, string> = {
  userPromptSubmitted: 'UserPromptSubmit',
  subagentStart: 'SubagentStart',
  preToolUse: 'PreToolUse',
  postToolUse: 'PostToolUse',
  subagentStop: 'SubagentStop',
  agentStop: 'Stop',
}
export const copilot: Adapter = {
  info: {
    id: 'copilot',
    name,
    description: 'Copilot agent sessions in VS Code or the Copilot CLI.',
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
  normalize(raw, capture) {
    return lifecycle(
      name,
      {
        ...raw,
        hook_event_name: events[String(raw.hook_event_name)] ?? raw.hook_event_name,
        session_id: raw.sessionId ?? raw.session_id,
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
