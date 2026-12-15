import { readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentEvent, Agent } from '../../src/events.ts'
import type { Host } from '../platform.ts'
import { reconcile } from '../recovery.ts'
import { readRollout } from './codex-usage.ts'

const threadId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

async function directory(path: string) {
  return readdir(path).catch(() => [])
}

// A versioned index is optional. Never open the user's state database for writing.
async function threads(root: string, ids: string[]) {
  const result = new Map<string, { path?: string; total?: number }>()
  const files = (await directory(root)).filter((name) => /^state_\d+\.sqlite$/.test(name))
  const file = files.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]
  if (!file) return result
  let db
  try {
    db = new DatabaseSync(join(root, file), { readOnly: true })
    const lookup = db.prepare('SELECT rollout_path, tokens_used FROM threads WHERE id = ?')
    for (const id of ids) {
      const row = lookup.get(id)
      if (!row) continue
      const total = row.tokens_used
      result.set(id, {
        path: typeof row.rollout_path === 'string' ? row.rollout_path : undefined,
        // Zero is also the schema default when Codex has no measurement.
        total:
          typeof total === 'number' && Number.isSafeInteger(total) && total > 0 ? total : undefined,
      })
    }
  } catch {
    // Older schemas and busy databases can still have readable rollouts.
  } finally {
    db?.close()
  }
  return result
}

async function findRollout(home: string, id: string, at: number, path?: string) {
  const suffix = '-' + id + '.jsonl'
  if (
    path &&
    isAbsolute(path) &&
    path.endsWith(suffix) &&
    ['sessions', 'archived_sessions'].includes(relative(home, path).split(sep)[0])
  )
    return path

  // UUIDv7 embeds the creation time. A resumed thread may predate this hook by days.
  const created = id[14] === '7' ? parseInt(id.replaceAll('-', '').slice(0, 12), 16) : at
  const date = new Date(created)
  const dir = join(
    home,
    'sessions',
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  )
  const name = (await directory(dir)).find((f) => f.startsWith('rollout-') && f.endsWith(suffix))
  if (name) return join(dir, name)
}

export async function recoverCodex(home: string, { env }: Host, agents: Agent[]) {
  const candidates = agents.flatMap((agent) => {
    const last = agent.events.at(-1)!
    const id = agent.id === 'main' ? last.sessionId : agent.id
    if (
      !threadId.test(id) ||
      agent.events.some(
        (e) =>
          e.id.startsWith('codex-json-') || (e.tokens !== undefined && e.tokenTotal === undefined),
      )
    )
      return []
    if (agent.end !== undefined && last.tokenTotal !== undefined) return []
    return [{ agent, last, id }]
  })
  if (!candidates.length) return []
  const root = env.CODEX_SQLITE_HOME
  const index = await threads(
    root && isAbsolute(root) ? root : home,
    candidates.map((c) => c.id),
  )
  const updates: AgentEvent[] = []
  for (const { agent, last, id } of candidates) {
    const row = index.get(id)
    const path = await findRollout(home, id, last.at, row?.path)
    const record = path ? await readRollout(path) : undefined
    updates.push(...reconcile(agent, { turn: record?.turn, total: record?.total ?? row?.total }))
  }
  return updates
}
