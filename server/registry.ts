import { codex } from './adapters/codex.ts'
import { claude } from './adapters/claude.ts'
import { gemini } from './adapters/gemini.ts'
import { hermes } from './adapters/hermes.ts'
import { cursor } from './adapters/cursor.ts'
import { copilot } from './adapters/copilot.ts'
import { createIntegrations } from './integrations.ts'

export const integrations = createIntegrations([codex, claude, hermes, cursor, copilot, gemini])
