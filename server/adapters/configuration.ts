import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { isMap, isSeq, parseDocument } from 'yaml'
import type { Configure, Input } from './types.ts'

interface HookSchema {
  events: readonly string[]
  format: 'json' | 'json-v1' | 'yaml'
  handler: 'grouped' | 'command' | 'typed'
  windows?: 'powershell' | 'explicit-powershell'
  passEvent?: boolean
}
function map(value: unknown): value is Input {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function bridgeCommand(schema: HookSchema) {
  const files = [process.execPath, fileURLToPath(new URL('../bridge.ts', import.meta.url))]
  if (process.platform !== 'win32')
    return files.map((file) => "'" + file.replaceAll("'", "'\\''") + "'").join(' ')
  if (schema.windows)
    return '& ' + files.map((file) => "'" + file.replaceAll("'", "''") + "'").join(' ')
  if (files.some((file) => /[%!"\r\n]/.test(file))) throw Error('Unsupported Windows path')
  return files.map((file) => '"' + file + '"').join(' ')
}

function handler(schema: HookSchema, command: string) {
  if (schema.handler === 'command') return { command }
  if (schema.handler === 'typed') return { type: 'command', command }
  const shell =
    process.platform === 'win32' && schema.windows === 'explicit-powershell'
      ? { shell: 'powershell' }
      : {}
  return { hooks: [{ type: 'command', command, ...shell }] }
}

function commandOf(item: unknown, schema: HookSchema) {
  if (!map(item)) return
  const entry =
    schema.handler === 'grouped'
      ? Array.isArray(item.hooks) && item.hooks.length === 1
        ? item.hooks[0]
        : null
      : item
  return map(entry) && typeof entry.command === 'string' ? entry.command : undefined
}

// Hook formats share ownership and reconciliation rules. Formats with other
// structures can supply their own Configure implementation.
export function hookSettings(schema: HookSchema): Configure {
  return ({ source, id, mode, capture, port }) => {
    const yaml = schema.format === 'yaml' ? parseDocument(source || '{}') : undefined
    if (yaml && (yaml.errors.length || yaml.warnings.length)) throw Error('Invalid YAML')
    if (yaml && yaml.contents && !isMap(yaml.contents)) throw Error('Invalid YAML mapping')
    if (yaml && isMap(yaml.contents)) yaml.contents.flow = false
    const data: unknown = yaml
      ? (yaml.toJS({ maxAliasCount: 0 }) ?? {})
      : JSON.parse(source ?? '{}')
    if (!map(data)) throw Error('Invalid document')
    if (schema.format === 'json-v1' && data.version !== undefined && data.version !== 1)
      throw Error('Unsupported hook version')
    const hooks = data.hooks === undefined ? {} : data.hooks
    if (!map(hooks)) throw Error('Invalid hook map')
    const bridge = bridgeCommand(schema) + ' ' + id
    const owned = (command: string) =>
      command.includes('bridge.ts') &&
      (command.includes(' ' + id + ' --relay-monitor ') ||
        command === bridge ||
        command === bridge + ' --capture-text')
    let installed = false,
      complete = true,
      withText = false,
      withoutText = false
    // Include hooks from older configurations even when the event is retired.
    const events = new Set(schema.events)
    for (const event of new Set([...events, ...Object.keys(hooks)])) {
      const current = events.has(event)
      const items = Object.hasOwn(hooks, event) ? hooks[event] : []
      if (!Array.isArray(items)) {
        if (current) throw Error('Expected a list of hooks')
        continue
      }
      const command =
        bridge + ' --relay-monitor --port=' + port + (schema.passEvent ? ' --event=' + event : '')
      const desired = (text: boolean) => handler(schema, command + (text ? ' --capture-text' : ''))
      const managed: number[] = []
      items.forEach((item, index) => {
        const cmd = commandOf(item, schema)
        if (!cmd || !owned(cmd)) return
        managed.push(index)
        installed = true
        const text = cmd.endsWith(' --capture-text')
        withText ||= text
        withoutText ||= !text
        if (!current || !isDeepStrictEqual(item, desired(text))) complete = false
      })
      if (current && managed.length !== 1) complete = false
      if (mode === 'inspect') continue
      const add = mode === 'connect' && current
      if (!managed.length && !add) continue
      // Edit YAML nodes in place to keep comments and unrelated metadata.
      const seq = yaml?.getIn(['hooks', event], true)
      if (seq && !isSeq(seq)) throw Error('Invalid YAML hook sequence')
      for (const index of managed.reverse()) {
        items.splice(index, 1)
        if (isSeq(seq)) seq.delete(index)
      }
      if (add) {
        const next = desired(capture)
        items.push(next)
        if (isSeq(seq)) seq.add(yaml!.createNode(next))
        else yaml?.setIn(['hooks', event], [next])
      }
      if (items.length) hooks[event] = items
      else {
        delete hooks[event]
        yaml?.deleteIn(['hooks', event])
      }
    }
    if (mode === 'connect') {
      data.hooks = hooks
      if (schema.format === 'json-v1') data.version = 1
    }
    if (mode === 'disconnect' && !Object.keys(hooks).length) {
      delete data.hooks
      yaml?.delete('hooks')
    }
    const configured = installed && complete && !(withText && withoutText)
    const content =
      mode === 'inspect'
        ? (source ?? '')
        : yaml
          ? yaml.toString({ lineWidth: 0 })
          : JSON.stringify(data, null, 2) + '\n'
    return { content, configured, partial: installed && !configured, capture: withText }
  }
}
