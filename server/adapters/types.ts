import type { AgentEvent } from '../../src/events.ts'
import type { ProviderInfo, ToolState } from '../../src/integrations.ts'
import type { Detection } from '../platform.ts'

export type Input = Record<string, unknown>
export type SettingsRequest = {
  source?: string
  id: string
  port: number
  mode: 'inspect' | 'connect' | 'disconnect'
  capture: boolean
}
export type SettingsResult = Pick<ToolState, 'configured' | 'partial' | 'capture'> & {
  content: string
}
export type Configure = (request: SettingsRequest) => SettingsResult

export interface Adapter {
  info: ProviderInfo
  detection: Detection
  configure: Configure
  normalize: (input: Input, capture: boolean, prompt?: string) => AgentEvent[]
  recover?: (home: string, env: NodeJS.ProcessEnv, events: AgentEvent[]) => Promise<AgentEvent[]>
  tokenTotal?: (input: Input) => Promise<number | undefined>
  transcript?: {
    path: (input: Input) => string | undefined
    task: (line: string) => string | undefined
  }
  stream?: (capture: boolean, project: string) => (line: Input) => AgentEvent[]
  restore?: (stored: AgentEvent) => AgentEvent
}
