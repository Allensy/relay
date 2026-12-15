import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChartNoAxesGantt,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  FilePenLine,
  FileText,
  GitBranch,
  List,
  Pause,
  Play,
  Search,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import { type flow, windowUsage, type Agent, type AgentEvent, type Session } from './events'
import {
  agentDuration,
  compact,
  duration,
  Sprite,
  StatusIcon,
  time,
  tint,
  ToolIcon,
  type Look,
} from './visuals'

export interface Context {
  now: number
  span: number
  look: (a: Agent) => Look
  duplicate: (a: Agent) => boolean
  select: (a: Agent) => void
}
export function action(e: AgentEvent) {
  return (
    e.message ??
    {
      started: 'Started task',
      completed: 'Completed task',
      assigned: 'Received instructions',
      failed: 'Task failed',
      activity: e.action ?? 'Reported progress',
    }[e.kind]
  )
}
function ActionIcon({ e }: { e: AgentEvent }) {
  if (e.kind === 'completed') return <CircleCheck className="green" />
  if (e.kind === 'failed') return <CircleX className="red" />
  if (e.kind === 'started' || e.kind === 'assigned' || /spawn|assign/i.test(action(e)))
    return <GitBranch />
  if (/edit|writ|updat|creat/i.test(action(e))) return <FilePenLine />
  if (/read|file|review/i.test(action(e))) return <FileText />
  if (/running|bash|command|test/i.test(action(e))) return <Terminal />
  return <Zap />
}

export function UnidentifiedActivity({ sessions }: { sessions: Session[] }) {
  const count = sessions.reduce((n, s) => n + s.unidentified.length, 0)
  const [open, setOpen] = useState(false)
  if (!count) return null
  return (
    <details className="panel unidentified" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={16} />
        Unidentified activity
        <span className="count">
          {count} {count === 1 ? 'event' : 'events'}
        </span>
      </summary>
      {open && (
        <>
          <p>
            Relay couldn’t match these events to an agent start or assignment. They’re excluded from
            agent and token totals.
          </p>
          <div className="scroll">
            {sessions
              .flatMap((s) => s.unidentified)
              .sort((a, b) => b.at - a.at)
              .map((e) => (
                <div className="event" key={JSON.stringify([e.tool, e.sessionId, e.id])}>
                  <time title={new Date(e.at).toLocaleString()}>{time(e.at, true)}</time>
                  <div>
                    <strong>
                      {e.tool} · {e.kind}
                    </strong>
                    <code>
                      {e.sessionId} / {e.unlinked ? 'Missing agent ID' : e.agentId}
                    </code>
                    {e.name && !e.unlinked && <p>{e.name}</p>}
                    {e.instructions && <p>{e.instructions}</p>}
                    {(e.message || e.action) && <p>{e.message || e.action}</p>}
                    {e.durationMs !== undefined && (
                      <p>
                        Reported duration {e.durationMs < 1000 ? '<1s' : duration(e.durationMs)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </>
      )}
    </details>
  )
}

export function Activity({ agents, ctx }: { agents: Agent[]; ctx: Context }) {
  const entries = useMemo(
    () =>
      agents
        .flatMap((agent) => agent.events.map((e) => ({ agent, e })))
        .filter(
          ({ agent, e }) =>
            e.kind !== 'activity' || !agent.end || e.message !== agent.events.at(-1)?.message,
        )
        .sort((a, b) => b.e.at - a.e.at)
        .slice(0, 100),
    [agents],
  )
  const [frozen, setFrozen] = useState<typeof entries>()
  return (
    <aside className="panel activity-panel">
      <div className="panel-title">
        <h2>Activity feed</h2>
        <span className={'pulse ' + (frozen ? 'paused' : '')} />
        <button
          className="icon push"
          title={frozen ? 'Resume feed' : 'Pause feed'}
          onClick={() => setFrozen(frozen ? undefined : entries)}
        >
          {frozen ? <Play /> : <Pause />}
        </button>
      </div>
      <div className="feed scroll">
        {frozen && <div className="pause-note">Feed paused</div>}
        {(frozen ?? entries).map(({ agent, e }) => {
          const style = ctx.look(agent)
          return (
            <button
              className="feed-item"
              key={agent.key + e.id}
              onClick={() => ctx.select(agent)}
              style={tint(style.color)}
              title={action(e)}
            >
              <span className="dot" />
              <span className="feed-text">
                <span className="byline">
                  <b>
                    {agent.name}
                    {ctx.duplicate(agent) ? ' · ' + agent.id.slice(-6) : ''}
                  </b>
                  <time title={time(e.at, true)}>{duration(ctx.now - e.at)} ago</time>
                </span>
                <span className={'summary ' + (e.kind === 'failed' ? 'red' : '')}>
                  <ActionIcon e={e} />
                  <span>{action(e)}</span>
                </span>
              </span>
            </button>
          )
        })}
        {!entries.length && <p className="empty">No activity in this view.</p>}
      </div>
    </aside>
  )
}

function formatUsage(agent: Agent, ctx: Context) {
  const { total } = windowUsage(agent, ctx.now, ctx.span)
  return total === undefined ? '—' : compact(total)
}

function Lane({ agent, ctx, span }: { agent: Agent; ctx: Context; span: number }) {
  const { now } = ctx
  const windowStart = now - span
  const start = Math.max(0, Math.min(1, (agent.start - windowStart) / span))
  const end = Math.min(1, ((agent.end ?? now) - windowStart) / span)
  const width = Math.max(0, end - start)
  return (
    <span className="track">
      <span
        className={'bar ' + agent.status}
        title={agent.status + ' · ' + agentDuration(agent, now)}
        style={{ left: `min(${start * 100}%, calc(100% - 1px))`, width: width * 100 + '%' }}
      >
        <span className={'label ' + (width < 0.21 ? (start > 0.5 ? 'before' : 'after') : '')}>
          <StatusIcon status={agent.status} />
          <span>{agent.status === 'unknown' ? 'Unknown' : agentDuration(agent, now)}</span>
        </span>
      </span>
    </span>
  )
}

export function Timeline({
  sessions,
  ctx,
  span,
  inspect,
}: {
  sessions: (Session & { tree: ReturnType<typeof flow> })[]
  ctx: Context
  span: number
  inspect: (s: Session) => void
}) {
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [list, setList] = useState(false)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState(false)
  const match = (a: Agent) =>
    [a.name, a.id, a.instructions, a.status, a.events.at(-1)?.message]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  const count = sessions.flatMap((s) => s.agents).filter(match).length
  return (
    <section className={'panel timeline ' + (list ? 'list' : '')}>
      <div className="panel-title">
        {search ? (
          <div className="search">
            <Search size={16} />
            <input
              autoFocus
              placeholder="Find agent, ID, status or task…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery('')
                  setSearch(false)
                }
              }}
            />
          </div>
        ) : (
          <>
            <h2>Agent {list ? 'list' : 'timeline'}</h2>
            <span className="count">{count}</span>
          </>
        )}
        <button
          className="icon push"
          title={search ? 'Close search' : 'Search agents'}
          onClick={() => {
            setQuery('')
            setSearch(!search)
          }}
        >
          {search ? <X /> : <Search />}
        </button>
        <div className="segmented">
          <button title="Timeline view" aria-pressed={!list} onClick={() => setList(false)}>
            <ChartNoAxesGantt size={18} />
          </button>
          <button title="List view" aria-pressed={list} onClick={() => setList(true)}>
            <List size={17} />
          </button>
        </div>
      </div>
      <div className="axis row">
        <span>Agent</span>
        {list ? (
          <span className="list-info">
            <span>Status</span>
            <span>Progress</span>
            <span>Duration</span>
            <span>Tokens</span>
          </span>
        ) : (
          <div className="ruler">
            {[0, 1, 2, 3, 4].map((i) => (
              <time key={i} style={{ left: i * 20 + '%' }}>
                {time(ctx.now - span * (1 - i / 5), span < 300000)}
              </time>
            ))}
            <b>Now</b>
          </div>
        )}
      </div>
      <div className="chart">
        {!!count && !list && (
          <div className="grid-lines">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <i key={i} />
            ))}
          </div>
        )}
        {sessions.map((s) => {
          const closed = collapsed.includes(s.key)
          const agents = new Set(s.agents.filter(match))
          if (!agents.size) return null
          return (
            <div key={s.key}>
              <div className="group">
                <button
                  className="group-title"
                  aria-expanded={!closed}
                  onClick={() =>
                    setCollapsed(
                      closed ? collapsed.filter((k) => k !== s.key) : [...collapsed, s.key],
                    )
                  }
                >
                  {closed ? <ChevronRight /> : <ChevronDown />}
                  <ToolIcon tool={s.tool} />
                  <strong>{s.tool}</strong>
                  <span className="slash">/</span>
                  <span title={s.id}>{s.project || s.id}</span>
                </button>
                <button className="group-link" title="View session" onClick={() => inspect(s)}>
                  {agents.size} agent{agents.size > 1 ? 's' : ''}
                  <ArrowRight size={13} />
                </button>
              </div>
              {!closed &&
                s.tree
                  .filter(({ agent }) => agents.has(agent))
                  .map(({ agent: a, depth, last }) => (
                    <button
                      key={a.key}
                      className={'row agent ' + (depth ? 'child' : 'root')}
                      style={tint(ctx.look(a).color)}
                      onClick={() => ctx.select(a)}
                      title={
                        a.name + ' · ' + a.id + ' · ' + a.status + ' · ' + action(a.events.at(-1)!)
                      }
                    >
                      <span className="name" style={{ paddingLeft: Math.min(depth, 3) * 17 }}>
                        {depth > 0 && <i className={'branch ' + (last ? 'last' : '')} />}
                        <Sprite look={ctx.look(a)} />
                        <span>{a.name}</span>
                        {ctx.duplicate(a) && <small title={a.id}>{a.id.slice(-6)}</small>}
                      </span>
                      <span className={'mobile-status ' + a.status} aria-label={a.status}>
                        <StatusIcon status={a.status} />
                      </span>
                      {list ? (
                        <span className="list-info">
                          <span className={a.status}>
                            <StatusIcon status={a.status} />
                            {a.status}
                          </span>
                          <span>{a.progress !== undefined ? a.progress + '%' : '—'}</span>
                          <span>{agentDuration(a, ctx.now)}</span>
                          <span>{formatUsage(a, ctx)}</span>
                        </span>
                      ) : (
                        <Lane agent={a} ctx={ctx} span={span} />
                      )}
                      {list && (
                        <span className="task-preview">
                          <span>
                            <b>Task</b>
                            {a.instructions ?? 'No instructions captured'}
                          </span>
                          <span>
                            <b>Latest</b>
                            {action(
                              a.events.findLast((e) => e.kind !== 'assigned') ?? a.events.at(-1)!,
                            )}
                          </span>
                        </span>
                      )}
                    </button>
                  ))}
            </div>
          )
        })}
        {!count && <p className="empty">No agents match this view.</p>}
      </div>
      {!list && !!count && (
        <div className="legend">
          {['running', 'completed', 'failed'].map((status) => (
            <span key={status}>
              <i className={status} />
              {status}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty panel">{children}</div>
}
