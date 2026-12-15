import { basename } from 'node:path'
import { createInterface } from 'node:readline'
import type { AgentEvent } from '../src/events.ts'
import { integrations } from './registry.ts'

function flag(name: string) {
  return process.argv.find((arg) => arg.startsWith('--' + name + '='))?.slice(name.length + 3)
}
const port = Number(flag('port') || process.env.RELAY_PORT || 3000)
async function send(events: AgentEvent[]) {
  for (const event of events) {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(1500),
    })
    await response.body?.cancel()
    if (!response.ok) throw Error('Relay rejected event with HTTP ' + response.status)
  }
}

async function main() {
  const provider = process.argv[2]
  const capture = process.argv.includes('--capture-text')
  const convert = integrations.stream(provider, capture, basename(process.cwd()))
  if (convert) {
    for await (const line of createInterface({ input: process.stdin })) {
      if (!line.trim()) continue
      try {
        await send(convert(JSON.parse(line)))
      } catch {
        console.error('Relay could not record a stream event. Check the server and JSON input.')
      }
    }
    return
  }
  if (!integrations.has(provider)) throw Error('Unknown Relay provider')
  let data = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) data += chunk
  const input = JSON.parse(data)
  const event = flag('event')
  if (event) input.hook_event_name = event
  await send(await integrations.ingest(provider, input, capture))
}

// A monitor outage must never block the host agent or write to its context.
main().catch(() =>
  console.error(
    'Relay could not record this event. Check the local server and hook configuration.',
  ),
)
