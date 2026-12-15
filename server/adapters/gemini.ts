import { providers } from '../../src/integrations.ts'
import { hookSettings } from './configuration.ts'
import { geminiRecordingEvents } from './gemini-records.ts'
import { lifecycle, object, str } from './lifecycle.ts'
import type { Adapter } from './types.ts'

const events = {
  BeforeAgent: 'UserPromptSubmit',
  AfterAgent: 'Stop',
  BeforeTool: 'PreToolUse',
  AfterTool: 'PostToolUse',
  SessionEnd: 'SessionEnd',
} as const

export const gemini: Adapter = {
  info: {
    id: 'gemini',
    name: providers.gemini,
    description: 'Gemini CLI sessions with command hooks enabled.',
    monitoring:
      'Turn and tool hooks report activity. Local JSONL recordings identify subagents and supply measured tokens.',
    next: 'Start a new Gemini CLI session and check /hooks for Relay.',
  },
  detection: {
    path: '.gemini/settings.json',
    userHome: 'GEMINI_CLI_HOME',
    commands: { gemini: 'CLI' },
  },
  configure: hookSettings({
    format: 'json',
    handler: 'grouped',
    windows: 'powershell',
    events: Object.keys(events),
  }),
  recordingEvents: geminiRecordingEvents,
  normalize(input, capture) {
    const name = str(input.hook_event_name)
    if (!name || !Object.hasOwn(events, name)) return []
    const kind = events[name as keyof typeof events]
    // Gemini's hook identifies the session. Only its recording identifies a delegate.
    const result = lifecycle(
      providers.gemini,
      {
        session_id: input.session_id,
        cwd: input.cwd,
        hook_event_name:
          name === 'AfterTool' && object(input.tool_response).error ? 'PostToolUseFailure' : kind,
        tool_name: input.tool_name,
        tool_input: input.tool_input,
        prompt: input.prompt,
        last_assistant_message: input.prompt_response,
      },
      capture,
    )
    const at = Date.parse(str(input.timestamp) ?? '')
    if (Number.isFinite(at) && at > 0) result[0].at = at
    return result
  },
}
