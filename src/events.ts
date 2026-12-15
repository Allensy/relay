import { identities, nativeRoot } from './identity.ts'

export const kinds = ['started', 'activity', 'assigned', 'completed', 'failed'] as const
export type EventKind = (typeof kinds)[number]
export interface AgentEvent {
  id: string
  tool: string
  sessionId: string
  agentId: string
  kind: EventKind
  at: number
  unlinked?: boolean
  fallback?: boolean
  turnId?: string
  childSessionId?: string
  parentId?: string
  name?: string
  project?: string
  model?: string
  instructions?: string
  message?: string
  action?: string
  progress?: number
  tokens?: number
  tokenTotal?: number
  tokenBaseline?: number
  durationMs?: number
}
export type Status = 'running' | 'completed' | 'failed' | 'unknown'
export interface Agent {
  key: string
  sessionKey: string
  id: string
  name: string
  model?: string
  instructions?: string
  parentId?: string
  progress?: number
  events: AgentEvent[]
  start: number
  end?: number
  timed: boolean
  tokens: number
  status: Status
}
export interface Session {
  key: string
  tool: string
  id: string
  project: string
  agents: Agent[]
  unidentified: AgentEvent[]
  start: number
  latest: number
}

export function parseEvent(value: unknown): AgentEvent {
  if (!value || typeof value !== 'object') throw Error('Expected an event object')
  const v = value as Record<string, unknown>
  function field(key: string, limit = 200) {
    const s = v[key]
    if (typeof s !== 'string' || !s.trim() || s.length > limit || s.includes('\0'))
      throw Error('Invalid ' + key)
    return s
  }
  const kind = field('kind') as EventKind
  if (!kinds.includes(kind)) throw Error('Invalid kind')
  const at = v.at ?? Date.now()
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || at > Date.now() + 60000)
    throw Error('Expected at in Unix milliseconds')
  const event: AgentEvent = {
    id: field('id'),
    tool: field('tool'),
    sessionId: field('sessionId'),
    agentId: field('agentId'),
    at,
    kind,
  }
  for (const key of [
    'turnId',
    'childSessionId',
    'parentId',
    'name',
    'project',
    'model',
    'instructions',
    'message',
    'action',
  ] as const) {
    if (v[key] !== undefined)
      event[key] = field(key, key === 'message' || key === 'instructions' ? 32000 : 200)
  }
  if (kind === 'activity' && v.unlinked === true) event.unlinked = true
  if (v.fallback === true && (kind === 'completed' || kind === 'failed')) event.fallback = true
  if (event.parentId === event.agentId) throw Error('Agent cannot be its own parent')
  for (const key of ['tokens', 'progress'] as const) {
    const n = v[key]
    if (n === undefined) continue
    if (
      typeof n !== 'number' ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      n > (key === 'progress' ? 100 : 1e10)
    )
      throw Error('Invalid ' + key)
    event[key] = n
  }
  if (v.tokenTotal !== undefined) {
    const n = v.tokenTotal
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || event.tokens !== undefined)
      throw Error('Invalid tokenTotal')
    event.tokenTotal = n
  }
  for (const key of ['tokenBaseline', 'durationMs'] as const) {
    const n = v[key]
    if (n === undefined) continue
    const limit = key === 'durationMs' ? at : event.tokenTotal
    if (
      typeof n !== 'number' ||
      !Number.isSafeInteger(n) ||
      n < 0 ||
      limit === undefined ||
      n > limit
    )
      throw Error('Invalid ' + key)
    event[key] = n
  }
  return event
}

interface Counter {
  total?: number
  requests: number
  growth: number
}

// Keep the provider's lifetime high water for recovery, but only attach
// attributable increments to the events that drive the monitor.
function account(agent: Agent, e: AgentEvent, counter: Counter) {
  const before = Math.max(counter.requests, counter.growth)
  const native = nativeRoot(e.tool, e.sessionId) !== undefined
  if (e.tokens !== undefined) counter.requests += e.tokens
  if (e.tokenTotal !== undefined) {
    const baseline = native && e.kind === 'started' ? e.tokenTotal : e.tokenBaseline
    const previous = Math.max(counter.total ?? 0, baseline ?? 0)
    const unmeasured = native && counter.total === undefined && baseline === undefined
    if (unmeasured) counter.growth = before
    else counter.growth += Math.max(0, e.tokenTotal - previous)
    counter.total = Math.max(previous, e.tokenTotal)
  }
  agent.tokens = Math.max(counter.requests, counter.total ?? 0)
  const delta = Math.max(counter.requests, counter.growth) - before
  return {
    ...e,
    tokens: delta || (e.tokens === 0 || (!native && e.tokenTotal !== undefined) ? 0 : undefined),
  }
}

export function windowUsage(agent: Agent, now: number, span: number) {
  const samples = agent.events.filter(
    (e) => e.tokens !== undefined && e.at > now - span && e.at <= now,
  )
  const total = samples.length ? samples.reduce((sum, e) => sum + e.tokens!, 0) : undefined
  return { samples, total }
}

// Replay the same measured increments as the dashboard, scoped to the latest run.
export function currentRunUsage(agent: Agent, now: number) {
  let total: number | undefined
  let turnId: string | undefined
  let ended = false
  for (const e of agent.events) {
    if (e.at > now) break
    if (e.kind === 'started') {
      if (ended || (turnId && e.turnId && e.turnId !== turnId)) {
        total = undefined
        turnId = undefined
      }
      turnId = e.turnId ?? turnId
      ended = false
    }
    if (turnId && e.turnId && e.turnId !== turnId) continue
    if (e.tokens !== undefined) total = (total ?? 0) + e.tokens
    if (e.kind === 'completed' || e.kind === 'failed') ended = true
  }
  return total
}

function agentKey(e: AgentEvent) {
  return JSON.stringify([e.tool, e.sessionId, e.agentId])
}

export function projectEvents(events: AgentEvent[]): Session[] {
  const sessions = new Map<string, Session>()
  const agents = new Map<string, Agent>()
  const counters = new Map<Agent, Counter>()
  const closedByCaller = new Set<Agent>()
  const resolve = identities(events)
  // A dispatch can arrive after its result, even on a later page or in another session.
  // Match the entire resolved identity before replay so earlier events keep their timestamps.
  const confirmed = new Set<string>()
  for (const record of events) {
    if (record.kind === 'started' || record.kind === 'assigned')
      confirmed.add(agentKey(resolve(record).event))
  }
  for (const record of events.toSorted((a, b) => a.at - b.at)) {
    const { event, secondary } = resolve(record)
    let e = event
    const sessionKey = JSON.stringify([e.tool, e.sessionId])
    const key = agentKey(e)
    let session = sessions.get(sessionKey)
    if (!session) {
      session = {
        key: sessionKey,
        tool: e.tool,
        id: e.sessionId,
        project: '',
        agents: [],
        unidentified: [],
        start: e.at,
        latest: e.at,
      }
      sessions.set(sessionKey, session)
    }
    if (e.project) session.project = e.project
    session.latest = e.at
    if (e.unlinked || !confirmed.has(key)) {
      session.unidentified.push(e)
      continue
    }
    let agent = agents.get(key)
    if (!agent) {
      agent = {
        key,
        sessionKey,
        id: e.agentId,
        name: e.agentId,
        start: e.at,
        timed: false,
        events: [],
        tokens: 0,
        status: 'running',
      }
      agents.set(key, agent)
      session.agents.push(agent)
    }
    // A late worker-local echo cannot reopen or replace the caller's
    // recorded outcome. A new dispatch from the caller still reopens it.
    if (secondary && closedByCaller.has(agent)) {
      if (e.kind === 'started')
        e = { ...e, kind: 'assigned', tokenTotal: undefined, tokenBaseline: undefined }
      if (e.kind === 'completed' || e.kind === 'failed') e = { ...e, fallback: true }
    }
    // An idle notification or a delayed session close is only a fallback.
    // Preserve an existing outcome and never apply it to another prompt.
    if (e.fallback) {
      const activeTurn = agent.events.findLast((event) => event.kind === 'started')?.turnId
      if (activeTurn && e.turnId && activeTurn !== e.turnId) continue
      if (agent.end !== undefined) {
        if (e.tokens === undefined && (e.tokenTotal === undefined || e.tokenTotal <= agent.tokens))
          continue
        e = { ...e, kind: 'activity', durationMs: undefined, message: 'Token usage updated' }
      }
    }
    if (e.tokens !== undefined || e.tokenTotal !== undefined) {
      let counter = counters.get(agent)
      if (!counter) {
        counter = { requests: 0, growth: 0 }
        counters.set(agent, counter)
      }
      e = account(agent, e, counter)
    }
    agent.events.push(e)
    for (const prop of ['name', 'model', 'instructions'] as const) {
      if (e[prop]) agent[prop] = e[prop]
    }
    // A default main link from a hook must not erase a nested dispatch.
    if (e.parentId && (!agent.parentId || e.parentId !== nativeRoot(e.tool, e.sessionId)))
      agent.parentId = e.parentId
    if (e.kind === 'started') {
      if (!agent.timed || agent.end !== undefined) agent.start = e.at
      agent.timed = true
      if (agent.end !== undefined) {
        agent.instructions = e.instructions
      }
      closedByCaller.delete(agent)
      agent.end = undefined
      agent.status = 'running'
      agent.progress = undefined
    }
    if (e.progress !== undefined) agent.progress = e.progress
    if (e.kind === 'completed' || e.kind === 'failed') {
      if (!secondary) closedByCaller.add(agent)
      agent.status = e.kind
      agent.end = e.at
      if (e.kind === 'completed') agent.progress = 100
      else if (agent.progress === 100) agent.progress = undefined
    }
    if (agent.end !== undefined && e.durationMs !== undefined && e.durationMs <= agent.end) {
      agent.start = agent.end - e.durationMs
      agent.timed = true
      session.start = Math.min(session.start, agent.start)
    }
  }
  // Resolve after replay so a late main event also repairs earlier child rows.
  for (const session of sessions.values()) {
    const root = nativeRoot(session.tool, session.id)
    if (!root) continue
    const ids = new Set(session.agents.map((a) => a.id))
    const hasRoot = ids.has(root)
    for (const agent of session.agents) {
      if (agent.id === root) continue
      if (hasRoot && (!agent.parentId || !ids.has(agent.parentId))) agent.parentId = root
      if (agent.parentId && agent.name === agent.id) agent.name = 'Subagent'
    }
  }
  return [...sessions.values()]
}

// Missing parents and cycles from custom senders must not hide unrelated agents.
export function flow(agents: Agent[]) {
  const children = new Map<string | undefined, Agent[]>()
  const ids = new Set(agents.map((a) => a.id))
  const seen = new Set<string>()
  const rows: { agent: Agent; depth: number; last: boolean }[] = []
  for (const agent of agents) {
    const parent = agent.parentId && ids.has(agent.parentId) ? agent.parentId : undefined
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(agent)
  }
  function visit(list: Agent[], depth: number) {
    list.forEach((agent, i) => {
      if (seen.has(agent.id)) return
      seen.add(agent.id)
      rows.push({ agent, depth, last: i === list.length - 1 })
      if (depth < 50) visit(children.get(agent.id) ?? [], depth + 1)
    })
  }
  visit(children.get(undefined) ?? [], 0)
  visit(agents, 0)
  return rows
}

// A display hint only. Never write a terminal event for a quiet or offline agent.
export function withActivityStatus(sessions: Session[], now: number): Session[] {
  return sessions.map((session) => ({
    ...session,
    agents: session.agents.map((agent) => {
      const latest = agent.events.at(-1)!.at
      return agent.status === 'running' && now - latest >= 5 * 60000
        ? { ...agent, status: 'unknown' as const, end: latest }
        : agent
    }),
  }))
}
