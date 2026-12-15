import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { lifecycle, lifecycleEvents, object, str } from './lifecycle.ts'
import { codexStream } from './codex-stream.ts'
import { codexTokenTotal } from './codex-usage.ts'
import { recoverCodex, waitingForPrompt } from './codex-recovery.ts'

const name = 'Codex'
export const codex: Adapter = {
  info: {
    id: 'codex',
    name,
    description: 'Desktop, CLI and editor sessions that support Codex hooks.',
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
    const events = lifecycle(name, input, capture, transcript)
    const turnId = str(input.turn_id)
    for (const event of events) {
      if (event.agentId !== 'main') continue
      if (turnId) event.turnId = turnId
      if (event.kind === 'completed') event.message ??= waitingForPrompt
    }
    return events
  },
  recover: recoverCodex,
  tokenTotal: codexTokenTotal,
  stream: codexStream,
}
