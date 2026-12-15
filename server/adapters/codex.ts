import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { lifecycle, lifecycleEvents, object, str } from './lifecycle.ts'
import { codexStream } from './codex-stream.ts'
import { codexSnapshot } from './codex-usage.ts'
import { recoverCodex } from './codex-recovery.ts'

import { providers } from '../../src/integrations.ts'
const name = providers.codex
export const codex: Adapter = {
  info: {
    id: 'codex',
    name,
    description: 'Desktop, CLI and editor sessions that support Codex hooks.',
    monitoring: 'Relay checks the local thread index and transcripts for usage and missed stops.',
    next: 'Open /hooks in Codex to review Relay, then start a new session. Desktop support varies by version.',
    stream: 'codex-json',
  },
  detection: {
    path: '.codex/hooks.json',
    home: 'CODEX_HOME',
    commands: { codex: 'CLI' },
    app: { mac: 'Codex', windows: 'Codex', exe: 'Codex.exe' },
    settingsHint: 'config.toml',
    extension: 'openai.chatgpt-',
  },
  configure: hookSettings({
    format: 'json',
    handler: 'grouped',
    events: [...lifecycleEvents, 'Interrupt'],
  }),
  transcript: {
    path: (input) => (input.agent_id ? str(input.agent_transcript_path, 4000) : undefined),
    task(line) {
      const record = object(line)
      const message = object(record.payload)
      if (record.type === 'event_msg' && message.type === 'user_message')
        return str(message.message, 32000)
    },
  },
  normalize(input, capture, transcript) {
    // The Codex worker ID is its thread ID.
    if (input.hook_event_name === 'SubagentStart' || input.hook_event_name === 'SubagentStop')
      input = { ...input, child_session_id: input.child_session_id ?? input.agent_id }
    return lifecycle(name, input, capture, transcript)
  },
  recover: recoverCodex,
  snapshot: codexSnapshot,
  stream: codexStream,
}
