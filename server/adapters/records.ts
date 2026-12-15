import { constants } from 'node:fs'
import { open, readdir, lstat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import type { Host } from '../platform.ts'
import type { Snapshot } from '../recovery.ts'
import type { Input } from './types.ts'
import { object, str } from './lifecycle.ts'

export function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function usage(value: unknown, includeCache = false) {
  const data = object(value)
  const total = count(data.total_tokens ?? data.totalTokens)
  if (total !== undefined) return total
  const input = count(
    data.input_tokens ?? data.inputTokens ?? data.prompt_tokens ?? data.promptTokens,
  )
  const output = count(
    data.output_tokens ?? data.outputTokens ?? data.completion_tokens ?? data.completionTokens,
  )
  if (input === undefined || output === undefined) return
  const read = count(data.cache_read_input_tokens ?? data.cache_read_tokens) ?? 0
  const write = count(data.cache_creation_input_tokens ?? data.cache_write_tokens) ?? 0
  return count(input + output + (includeCache ? read + write : 0))
}

export function time(value: unknown) {
  return count(value) ?? Date.parse(str(value) ?? '')
}

export type Measurement = { tokens: number; at: number }

// Undated requests contribute to the session total only. Readers retain
// the numeric summary in the cache, never the individual request records.
export function summarize(records: Iterable<Measurement>, since?: number): Snapshot {
  let total: number | undefined
  let recent: number | undefined
  let measuredAt: number | undefined
  for (const row of records) {
    total = (total ?? 0) + row.tokens
    if (since !== undefined && row.at >= since) {
      recent = (recent ?? 0) + row.tokens
      measuredAt = Math.max(measuredAt ?? 0, row.at)
    }
  }
  if (total === undefined || !Number.isSafeInteger(total)) return {}
  return { total, measuredAt, baseline: recent === undefined ? undefined : total - recent }
}

export function safeId(id: string) {
  return /^[\w-]{1,200}$/.test(id)
}

export function editorHome(host: Host, app: string) {
  const { platform, env, home } = host
  const root =
    platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? env.APPDATA || join(home, 'AppData', 'Roaming')
        : env.XDG_CONFIG_HOME || join(home, '.config')
  return join(root, app, 'User')
}

export function readDatabase<T>(file: string, read: (db: DatabaseSync) => T) {
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
    return read(db)
  } catch {
    // Missing files, locked databases and older schemas are normal.
  } finally {
    db?.close()
  }
}

// Only match a provider-owned filename for an observed ID. Never recurse into a project.
export async function folders(root: string) {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  return entries.filter((e) => e.isDirectory()).map((e) => join(root, e.name))
}

export async function locateRecord(roots: string[], ...parts: string[]) {
  for (const root of roots) {
    const file = join(root, ...parts)
    if ((await lstat(file).catch(() => undefined))?.isFile()) return file
  }
}

export interface Reader {
  add: (line: Input) => void
  finish: (modified: number) => Snapshot
}

const cache = new Map<string, { stamp: string; snapshot: Snapshot }>()

// Stream the file to avoid loading entire conversations. Cache only the extracted
// counts and lifecycle metadata, never message contents or raw records.
export async function readRecords(path: string | undefined, scope: string, reader: () => Reader) {
  if (!path || !isAbsolute(path) || !path.endsWith('.jsonl')) return
  const key = JSON.stringify([path, scope])
  let file
  try {
    file = await open(
      path,
      constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0),
    )
    const stat = await file.stat()
    if (!stat.isFile() || !stat.size || stat.size > 128 * 1024 * 1024) return
    const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
    const previous = cache.get(key)
    if (previous?.stamp === stamp) return previous.snapshot
    const scan = reader()
    const stream = file.createReadStream({ end: stat.size - 1, autoClose: false })
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (line.trim()) scan.add(object(line))
    }
    const snapshot = scan.finish(Math.floor(stat.mtimeMs))
    if (cache.size >= 96) cache.delete(cache.keys().next().value!)
    cache.set(key, { stamp, snapshot })
    return snapshot
  } catch {
    // A session can be temporary or its transcript can disappear between polls.
  } finally {
    await file?.close()
  }
}
