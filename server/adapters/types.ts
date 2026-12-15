import type { Snapshot } from '../recovery.ts'
import type { AgentEvent, Agent } from '../../src/events.ts'
import type { ProviderInfo, ToolState } from '../../src/integrations.ts'
import type { Detection, Host } from '../platform.ts'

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
  recordingEvents?: (input: Input, event: AgentEvent, capture: boolean) => Promise<AgentEvent[]>
  recover?: (home: string, host: Host, agents: Agent[]) => Promise<AgentEvent[]>
  snapshot?: (input: Input) => Promise<Snapshot | undefined>
  transcript?: {
    path: (input: Input) => string | undefined
    task: (line: string) => string | undefined
  }
  stream?: (capture: boolean, project: string) => (line: Input) => AgentEvent[]
  restore?: (stored: AgentEvent) => AgentEvent
}
