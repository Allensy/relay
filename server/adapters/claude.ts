import type { Adapter } from './types.ts'
import { hookSettings } from './configuration.ts'
import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { lifecycle, lifecycleEvents, object, str } from './lifecycle.ts'
import { claudeSnapshot, recoverClaude } from './claude-records.ts'

import { providers } from '../../src/integrations.ts'
const name = providers.claude
export const claude: Adapter = {
  info: {
    id: 'claude',
    name,
    description: 'Claude Code in a terminal or supported editor extension.',
    monitoring:
      'Relay reads request counts and turn outcomes from local transcripts. Text capture can stay off.',
    next: 'Start a fresh Claude Code session and check /hooks for Relay.',
  },
  detection: {
    path: '.claude/settings.json',
    home: 'CLAUDE_CONFIG_DIR',
    commands: { claude: 'CLI' },
    extension: 'anthropic.claude-code-',
  },
  configure: hookSettings({
    format: 'json',
    handler: 'grouped',
    windows: 'explicit-powershell',
    events: [...lifecycleEvents, 'PostToolUseFailure', 'StopFailure', 'Interrupt', 'Notification'],
  }),
  recover: recoverClaude,
  snapshot: claudeSnapshot,
  transcript: {
    path(input) {
      const id = str(input.agent_id)
      if (!id) return
      // A child's first tool call can precede its stop event by minutes.
      if (
        input.hook_event_name === 'PreToolUse' &&
        typeof input.transcript_path === 'string' &&
        /^[\w-]+$/.test(id) &&
        typeof input.session_id === 'string' &&
        basename(input.transcript_path) === input.session_id + '.jsonl'
      ) {
        return join(
          dirname(input.transcript_path),
          input.session_id,
          'subagents',
          'agent-' + id + '.jsonl',
        )
      }
      return str(input.agent_transcript_path, 4000)
    },
    task(line) {
      const record = object(line)
      const message = object(record.message)
      if (record.type !== 'user' || message.role !== 'user') return
      const content = message.content
      if (Array.isArray(content))
        return str(
          content
            .filter((c) => c?.type === 'text')
            .map((c) => c.text)
            .join('\n'),
          32000,
        )
      return str(content, 32000)
    },
  },
  normalize(input, capture, transcript) {
    if (input.hook_event_name === 'Notification') {
      if (input.notification_type !== 'idle_prompt' || input.agent_id) return []
      input = { ...input, hook_event_name: 'Idle' }
    }
    const events = lifecycle(name, input, capture, transcript)
    const activity = events[0]
    if (!activity) return events
    if (input.hook_event_name === 'PreToolUse' && capture && transcript) {
      const taskId = createHash('sha256')
        .update(JSON.stringify([activity.agentId, transcript]))
        .digest('hex')
      return [
        {
          ...activity,
          action: undefined,
          message: undefined,
          id: taskId,
          kind: 'assigned',
          instructions: transcript,
        },
        activity,
      ]
    }

    return events
  },
}
