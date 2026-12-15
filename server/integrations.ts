import { dirname } from 'node:path'
import { existsSync, createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseEvent, type AgentEvent } from '../src/events.ts'
import { candidates } from './recovery.ts'
import type { ToolState } from '../src/integrations.ts'
import type { Adapter, Input } from './adapters/types.ts'
import { locate as detect, settingsPath, type Host } from './platform.ts'
import { readSettings, saveSettings } from './settings.ts'

async function firstTask(file: string, task: (line: string) => string | undefined) {
  if (!file.endsWith('.jsonl')) return
  const stream = createReadStream(file, { end: 1024 * 1024 - 1 })
  try {
    for await (const line of createInterface({ input: stream })) {
      const prompt = task(line)
      if (prompt) return prompt
    }
  } catch {
    /* Ephemeral sessions can have no transcript. */
  } finally {
    stream.destroy()
  }
}

// Only trusted code registers adapters. Neither HTTP parameters nor CLI arguments
// are used as module paths, settings paths or executable names.
export function createIntegrations(adapters: readonly Adapter[]) {
  const byId = new Map<string, Adapter>()
  const byName = new Map<string, Adapter>()
  const streams = new Map<string, NonNullable<Adapter['stream']>>()
  const identifiers = new Set(['custom', 'start'])
  for (const adapter of adapters) {
    const { id, name, stream } = adapter.info
    if (!name.trim() || byName.has(name) || Boolean(stream) !== Boolean(adapter.stream))
      throw Error('Invalid adapter metadata for ' + id)
    for (const key of stream ? [id, stream] : [id]) {
      if (!/^[a-z][a-z0-9-]*$/.test(key) || identifiers.has(key))
        throw Error('Invalid or duplicate integration ID: ' + key)
      identifiers.add(key)
    }
    byId.set(id, adapter)
    byName.set(name, adapter)
    if (stream && adapter.stream) streams.set(stream, adapter.stream)
  }
  function get(id: string) {
    const adapter = byId.get(id)
    if (!adapter) throw Error('Unknown provider')
    return adapter
  }
  function locate(id: string, host: Host, exists = existsSync) {
    return detect(get(id).detection, host, exists)
  }
  function scan(host: Host, port: number): ToolState[] {
    return adapters.map(({ info: { id }, configure }) => {
      const { file, found } = locate(id, host)
      try {
        const { configured, partial, capture } = configure({
          source: readSettings(file),
          id,
          port,
          mode: 'inspect',
          capture: false,
        })
        return { id, file, found, configured, partial, capture }
      } catch {
        return {
          id,
          file,
          found,
          configured: false,
          partial: false,
          capture: false,
          error:
            'Relay could not safely read this file. Check its format and permissions. No changes made.',
        }
      }
    })
  }
  function change(
    host: Host,
    port: number,
    id: string,
    mode: 'connect' | 'disconnect',
    capture: boolean,
  ) {
    const adapter = get(id)
    const { file } = locate(id, host)
    const source = readSettings(file)
    const result = adapter.configure({ id, port, mode, capture, source })
    if (
      (mode === 'disconnect' && !result.configured && !result.partial) ||
      source === result.content
    )
      return
    const check = adapter.configure({
      id,
      port,
      mode: 'inspect',
      source: result.content,
      capture: false,
    })
    if (
      check.partial ||
      check.configured !== (mode === 'connect') ||
      (check.configured && check.capture !== capture)
    )
      throw Error('Hook verification failed')
    saveSettings(file, source, result.content)
  }
  function snippet(id: string, capture: boolean, port = 3000) {
    return get(id).configure({ id, port, capture, mode: 'connect' }).content
  }
  function fromHook(id: string, input: Input, capture = false, task?: string) {
    return get(id).normalize(input, capture, capture ? task : undefined)
  }
  async function ingest(id: string, input: Input, capture: boolean) {
    const { transcript, snapshot, recordingEvents } = get(id)
    const file = capture && transcript?.path(input)
    const prompt = file && transcript ? await firstTask(file, transcript.task) : undefined
    const events = fromHook(id, input, capture, prompt)
    const event = events[0]
    if (event && snapshot && event.tokens === undefined && event.tokenTotal === undefined) {
      const record = await snapshot(input)
      if (
        record &&
        (!event.turnId ||
          !record.turn?.id ||
          event.turnId === record.turn.id ||
          event.kind === 'started')
      ) {
        event.tokenTotal = record.total
        if (event.kind !== 'started') {
          event.tokenBaseline = record.baseline
          if (record.durationMs !== undefined && record.durationMs <= event.at)
            event.durationMs ??= record.durationMs
        }
      }
    }
    if (event && recordingEvents) return recordingEvents(input, event, capture)
    return events
  }
  async function recover(host: Host, recent: (tool: string) => AgentEvent[]) {
    const updates: AgentEvent[] = []
    for (const adapter of adapters) {
      if (!adapter.recover) continue
      try {
        const events = recent(adapter.info.name)
          .filter((e) => e.tool === adapter.info.name)
          .map(restore)
        const agents = candidates(events)
        if (!agents.length) continue
        const file = settingsPath(adapter.detection, host)
        const results = await adapter.recover(dirname(file), host, agents)
        updates.push(...results.map(parseEvent))
      } catch {
        // A missing or incompatible provider must not interrupt other adapters.
      }
    }
    return updates
  }
  function restore(event: AgentEvent) {
    return byName.get(event.tool)?.restore?.(event) ?? event
  }
  return {
    catalog: adapters.map((adapter) => adapter.info),
    ids: [...byId.keys()],
    has: (id: string | null): id is string => id !== null && byId.has(id),
    stream: (key: string, capture: boolean, project: string) =>
      streams.get(key)?.(capture, project),
    locate,
    scan,
    change,
    snippet,
    fromHook,
    ingest,
    recover,
    restore,
  }
}
