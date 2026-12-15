export const kinds = ['started', 'activity', 'assigned', 'completed', 'failed'] as const
export type EventKind = (typeof kinds)[number]
export interface AgentEvent {
  id: string
  tool: string
  sessionId: string
  agentId: string
  kind: EventKind
  at: number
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
  tokens: number
  status: Status
}
export interface Session {
  key: string
  tool: string
  id: string
  project: string
  agents: Agent[]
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
  return event
}

export function projectEvents(events: AgentEvent[]): Session[] {
  const sessions = new Map<string, Session>()
  const agents = new Map<string, Agent>()
  const increments = new Map<string, number>()
  // Some tools give delegated agents independent sessions. Resolve links
  // before ordering events so a late dispatch can join earlier tool calls.
  const parents = new Map<string, Map<string, string>>()
  for (const e of events) {
    if (!e.childSessionId || e.childSessionId === e.sessionId) continue
    if (!parents.has(e.tool)) parents.set(e.tool, new Map())
    parents.get(e.tool)!.set(e.childSessionId, e.sessionId)
  }
  for (const record of events.toSorted((a, b) => a.at - b.at)) {
    const links = parents.get(record.tool)
    let e = record
    if (links?.has(record.sessionId)) {
      let root = record.sessionId
      const seen = new Set<string>()
      while (links.has(root) && !seen.has(root)) {
        seen.add(root)
        root = links.get(root)!
      }
      if (!seen.has(root)) e = { ...record, sessionId: root }
    }
    const sessionKey = JSON.stringify([e.tool, e.sessionId])
    const key = JSON.stringify([e.tool, e.sessionId, e.agentId])
    let session = sessions.get(sessionKey)
    if (!session) {
      session = {
        key: sessionKey,
        tool: e.tool,
        id: e.sessionId,
        project: '',
        agents: [],
        start: e.at,
        latest: e.at,
      }
      sessions.set(sessionKey, session)
    }
    if (e.project) session.project = e.project
    session.latest = e.at
    let agent = agents.get(key)
    if (!agent) {
      agent = {
        key,
        sessionKey,
        id: e.agentId,
        name: e.agentId,
        start: e.at,
        events: [],
        tokens: 0,
        status: 'running',
      }
      agents.set(key, agent)
      session.agents.push(agent)
    }
    // An idle notification or a delayed session close is only a fallback.
    // Preserve an existing outcome and never apply it to another prompt.
    if (e.fallback) {
      const activeTurn = agent.events.findLast((event) => event.kind === 'started')?.turnId
      if (activeTurn && e.turnId && activeTurn !== e.turnId) continue
      if (agent.end !== undefined) {
        if (e.tokenTotal === undefined || e.tokenTotal <= agent.tokens) continue
        e = { ...e, kind: 'activity', message: 'Token usage updated' }
      }
    }
    // Local snapshots and per-request observations can cover the same calls.
    // Count only growth in the larger of the two independently observed totals.
    if (e.tokens !== undefined) increments.set(key, (increments.get(key) ?? 0) + e.tokens)
    const observed = e.tokenTotal ?? increments.get(key)
    if (observed !== undefined && (e.tokens !== undefined || e.tokenTotal !== undefined))
      e = { ...e, tokens: Math.max(0, observed - agent.tokens) }
    agent.events.push(e)
    for (const prop of ['name', 'model', 'parentId', 'instructions'] as const) {
      if (e[prop]) agent[prop] = e[prop]
    }
    agent.tokens += e.tokens ?? 0
    if (e.kind === 'started') {
      if (agent.end !== undefined) {
        agent.start = e.at
        agent.instructions = e.instructions
      }
      agent.end = undefined
      agent.status = 'running'
      agent.progress = undefined
    }
    if (e.progress !== undefined) agent.progress = e.progress
    if (e.kind === 'completed' || e.kind === 'failed') {
      agent.status = e.kind
      agent.end = e.at
      if (e.kind === 'completed') agent.progress = 100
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
