import type { AgentEvent } from './events.ts'
import { providers } from './integrations.ts'

const nativeTools = new Set(Object.values(providers))

export function nativeRoot(tool: string, sessionId: string) {
  if (!nativeTools.has(tool)) return
  return tool === providers.hermes ? sessionId : 'main'
}

interface Owner {
  sessionId: string
  agentId: string
}

// An ambiguous claim stays ambiguous, independent of page and event order.
function claim(index: Map<string, Owner | null>, key: string, owner: Owner) {
  const old = index.get(key)
  if (old === undefined) index.set(key, owner)
  else if (old?.sessionId !== owner.sessionId || old.agentId !== owner.agentId) index.set(key, null)
}

function linksForTool(tool: string, records: AgentEvent[]) {
  const members = new Map<string, Set<string>>()
  const links = new Map<string, Owner | null>()
  for (const e of records) {
    if (!members.has(e.sessionId)) members.set(e.sessionId, new Set())
    members.get(e.sessionId)!.add(e.agentId)
    if (e.childSessionId && e.childSessionId !== e.sessionId) claim(links, e.childSessionId, e)
  }

  // Older hooks may only give the worker's full ID and the caller's ID.
  // Index callers with their own root, never a name, project or ID suffix.
  if (nativeTools.has(tool)) {
    const callers = new Map<string, Owner | null>()
    for (const e of records) {
      const root = nativeRoot(tool, e.sessionId)!
      if (e.parentId && e.agentId !== root && members.get(e.sessionId)!.has(root)) {
        claim(callers, JSON.stringify([e.agentId, e.parentId]), e)
        claim(callers, JSON.stringify([e.agentId]), e)
      }
    }
    const inferred = new Map<string, Owner | null>()
    for (const e of records) {
      if (links.has(e.sessionId)) continue
      const root = nativeRoot(tool, e.sessionId)!
      const ids = members.get(e.sessionId)!
      if (ids.has(root)) continue
      // Copilot sends subagentStart/Stop on the caller, but the worker's
      // prompt and tool calls have sessionId = agentId and parentAgentId
      // equal to the caller session. This also works for nested workers.
      const callerId = e.parentId === 'main' ? undefined : e.parentId
      const self = e.agentId === e.sessionId
      if (self && callerId && members.has(callerId)) {
        claim(inferred, e.sessionId, { sessionId: callerId, agentId: e.agentId })
      } else if (ids.size === 1 && (self || callerId)) {
        const key = callerId ? [e.agentId, callerId] : [e.agentId]
        const caller = callers.get(JSON.stringify(key))
        if (caller) claim(inferred, e.sessionId, caller)
      }
    }
    for (const [id, owner] of inferred) links.set(id, owner)
  }

  // Resolve chains once. Cycles, conflicting owners and paths leading into
  // them remain in their original sessions.
  const roots = new Map<string, string | null>()
  for (const id of links.keys()) {
    const path = new Set<string>()
    let current = id
    while (links.get(current) && !roots.has(current) && !path.has(current)) {
      path.add(current)
      current = links.get(current)!.sessionId
    }
    const root = roots.has(current) ? roots.get(current)! : links.has(current) ? null : current
    for (const item of path) roots.set(item, root)
  }
  const resolved = new Map<string, Owner>()
  for (const [id, sessionId] of roots) {
    if (sessionId) resolved.set(id, { sessionId, agentId: links.get(id)!.agentId })
  }
  return resolved
}

// Resolve the local root to its actual worker before replay. Merely moving
// a child session's "main" into its caller would complete the caller.
export function identities(events: AgentEvent[]) {
  const byTool = new Map<string, AgentEvent[]>()
  for (const e of events) {
    if (e.unlinked) continue
    if (!byTool.has(e.tool)) byTool.set(e.tool, [])
    byTool.get(e.tool)!.push(e)
  }
  const index = new Map<string, Map<string, Owner>>()
  for (const [tool, records] of byTool) index.set(tool, linksForTool(tool, records))
  return (e: AgentEvent) => {
    const owner = index.get(e.tool)?.get(e.sessionId)
    const root = nativeRoot(e.tool, e.sessionId)
    const sessionId = owner?.sessionId ?? e.sessionId
    const local = owner?.agentId ?? root
    const agentId =
      owner && (e.agentId === (root ?? 'main') || e.agentId === e.sessionId)
        ? owner.agentId
        : e.agentId
    let parentId = e.parentId
    if (owner && (parentId === 'main' || parentId === e.sessionId || !parentId)) parentId = local
    if (root && parentId === sessionId) parentId = nativeRoot(e.tool, sessionId)
    if (parentId === agentId) parentId = undefined
    if (!owner && parentId === e.parentId) return { event: e, secondary: false }
    const secondary = agentId === owner?.agentId
    const event = { ...e, sessionId, agentId, parentId }
    if (owner) event.id = e.id + '@' + JSON.stringify(e.sessionId)
    if (secondary && event.name === 'Main agent') event.name = undefined
    return { event, secondary }
  }
}
