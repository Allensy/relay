// Shared HTTP types. Host-specific paths, settings and hook code stay on the server.
// Stable tool keys used in persisted events and the adapter catalog.
export const providers = {
  gemini: 'Gemini CLI',
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  copilot: 'VS Code · Copilot',
  hermes: 'Hermes Agent',
}

export interface ProviderInfo {
  id: string
  name: string
  description: string
  monitoring?: string
  next: string
  stream?: string
}
export interface ToolState {
  id: string
  found: string[]
  file: string
  configured: boolean
  partial: boolean
  capture: boolean
  error?: string
}
export interface Inventory {
  local: boolean
  download: boolean
  platform: string
  catalog: ProviderInfo[]
  tools: ToolState[]
}
export const example = `curl http://127.0.0.1:3000/api/v1/events \\
  -H 'Content-Type: application/json' \\
  -d '{
    "id": "evt-1",
    "tool": "My agent",
    "sessionId": "run-42",
    "agentId": "worker-1",
    "name": "Test runner",
    "kind": "started",
    "instructions": "Run the checkout tests",
    "progress": 0
  }'`
