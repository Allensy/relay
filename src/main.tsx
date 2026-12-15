import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity as ActivityIcon,
  ChevronDown,
  ChevronRight,
  Clock3,
  History,
  Layers,
  Plug,
  Plus,
} from 'lucide-react'
import { flow, withActivityStatus, projectEvents, type Session, type Agent } from './events'
import { useStream } from './useStream'
import { demoEvents } from './demo'
import { appearance, Metrics, ToolIcon } from './visuals'
import { Activity, Timeline, Empty, UnidentifiedActivity } from './monitor'
import { AgentDetails, SessionDetails, Dialog } from './details'
import { Setup } from './setup'
import './style.css'
import './setup.css'

const pages = [
  ['Monitor', ActivityIcon],
  ['Sessions', History],
  ['Integrations', Plug],
] as const
const ranges = [5, 15, 30, 60, 360, 1440]
type Panel = { type: 'Agent details' | 'Session details'; id: string }

function App() {
  const { events, connection } = useStream()
  const [clock, setClock] = useState(Date.now)
  // An incoming event can be newer than the last one-second timer tick.
  const now = useMemo(() => Date.now(), [clock, events])
  const [page, setPage] = useState(location.hash.slice(1) || 'Monitor')
  const [demo, setDemo] = useState(false)
  const [range, setRange] = useState(15)
  const [tool, setTool] = useState('')
  const [panel, setPanel] = useState<Panel>()

  useEffect(() => {
    setTool('')
    setPanel(undefined)
  }, [demo])
  useEffect(() => {
    const update = () => {
      setPage(location.hash.slice(1) || 'Monitor')
      if (location.hash === '#Integrations') setDemo(false)
      setPanel(undefined)
    }
    window.addEventListener('hashchange', update)
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => {
      clearInterval(timer)
      window.removeEventListener('hashchange', update)
    }
  }, [])
  const tick = Math.floor(now / 6000)
  const history = useMemo(
    () => projectEvents(demo ? demoEvents(Date.now()) : events),
    [demo, events, demo ? tick : 0],
  )
  const sessions = useMemo(
    () => (demo ? history : withActivityStatus(history, now)),
    [history, demo, tick],
  )
  const tools = [...new Set(sessions.map((s) => s.tool))]
  const agents = useMemo(() => sessions.flatMap((s) => s.agents), [sessions])
  const names = new Map<string, number>()
  for (const a of agents) names.set(a.name, (names.get(a.name) ?? 0) + 1)
  const looks = new Map(agents.map((a, i) => [a.key, appearance(a, i)]))
  const span = range * 60000
  const second = Math.floor(now / 1000)
  const shown = useMemo(
    () =>
      sessions
        .filter((s) => !tool || s.tool === tool)
        .map((s) => ({
          ...s,
          tree: flow(s.agents),
          unidentified: s.unidentified.filter((e) => e.at <= now && e.at >= now - span),
          agents: s.agents.filter((a) => a.start <= now && (!a.end || a.end >= now - span)),
        }))
        .filter((s) => s.agents.length || s.unidentified.length),
    [tool, sessions, span, second],
  )
  const visible = useMemo(() => shown.flatMap((s) => s.agents), [shown])
  const select = (a: Agent) => setPanel({ type: 'Agent details', id: a.key })
  const inspect = (s: Session) => setPanel({ type: 'Session details', id: s.key })

  const ctx = {
    now,
    span,
    select,
    duplicate: (a: Agent) => (names.get(a.name) ?? 0) > 1,
    look: (a: Agent) => looks.get(a.key) ?? appearance(a, 0),
  }
  const agent = agents.find((a) => a.key === panel?.id)
  const session = sessions.find((s) => s.key === (agent?.sessionKey ?? panel?.id))
  const status = demo
    ? 'Demo'
    : connection === 'live'
      ? 'Live'
      : connection === 'connecting'
        ? 'Connecting'
        : 'Offline'
  return (
    <>
      <header>
        <div className="wrap top">
          <a className="brand" href="#Monitor">
            <img src="/mark.svg" alt="" />
            Relay
          </a>
          <nav>
            {pages.map(([name, Icon]) => (
              <a key={name} className={page === name ? 'active' : ''} href={'#' + name}>
                <Icon size={17} />
                {name}
              </a>
            ))}
          </nav>
          <div className="actions push">
            <button
              className="mode"
              role="switch"
              aria-label="Demo data"
              aria-checked={demo}
              onClick={() => {
                setDemo(!demo)
                if (!demo) location.hash = 'Monitor'
                setTool('')
              }}
            >
              <span>Demo data</span>
              <i />
            </button>
            <div className="divider" />
            <button
              className="primary"
              onClick={() => {
                location.hash = 'Integrations'
                document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' })
              }}
            >
              <Plus size={17} />
              <span>Connect tool</span>
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {page === 'Sessions' ? (
          <>
            <div className="heading">
              <h1>Sessions</h1>
              {demo && <span className="live Demo">Demo</span>}
            </div>
            {sessions.length ? (
              <section className="panel">
                {sessions
                  .toSorted((a, b) => b.latest - a.latest)
                  .map((s) => (
                    <button key={s.key} className="session-row" onClick={() => inspect(s)}>
                      <ToolIcon tool={s.tool} />
                      <span>
                        <b>
                          {s.tool} / {s.project || s.id}
                        </b>
                        <code>{s.id}</code>
                        {s.unidentified.length > 0 && (
                          <small>
                            {s.unidentified.length} unidentified{' '}
                            {s.unidentified.length === 1 ? 'event' : 'events'}
                          </small>
                        )}
                      </span>
                      <span>
                        {s.agents.length} {s.agents.length === 1 ? 'agent' : 'agents'}
                      </span>
                      <span className="green">
                        {s.agents.filter((a) => a.status === 'running').length} running
                      </span>
                      <time>{new Date(s.latest).toLocaleString()}</time>
                      <ChevronRight size={16} />
                    </button>
                  ))}
              </section>
            ) : (
              <Empty>No sessions recorded yet.</Empty>
            )}
          </>
        ) : page === 'Integrations' || (!demo && !sessions.length) ? (
          <Setup
            events={events}
            overview={page !== 'Integrations'}
            online={connection !== 'offline'}
            explore={() => {
              setDemo(true)
              location.hash = 'Monitor'
            }}
          />
        ) : (
          <>
            {demo && events.length > 0 && (
              <button
                className="switch-back"
                onClick={() => {
                  setDemo(false)
                  setTool('')
                }}
              >
                View captured sessions <ChevronRight size={15} />
              </button>
            )}
            <div className="heading">
              <h1>Agent monitor</h1>
              <span className={'live ' + status}>
                <i className="pulse" />
                {status}
              </span>
              <div className="filters push">
                <label className="secondary">
                  <Layers />
                  <span>{tool || 'All tools'}</span>
                  <ChevronDown />
                  <select
                    aria-label="Filter tools"
                    value={tool}
                    onChange={(e) => setTool(e.target.value)}
                  >
                    <option value="">All tools</option>
                    {tools.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label className="secondary">
                  <Clock3 />
                  Last {range < 60 ? range + ' min' : range / 60 + ' hr'}
                  <ChevronDown />
                  <select
                    aria-label="Time range"
                    value={range}
                    onChange={(e) => setRange(Number(e.target.value))}
                  >
                    {ranges.map((n) => (
                      <option key={n} value={n}>
                        Last {n < 60 ? n + ' min' : n / 60 + ' hr'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            <Metrics
              agents={visible}
              now={now}
              span={span}
              sample={demo && !tool && range === 15}
            />
            <UnidentifiedActivity sessions={shown} />
            <div className="dashboard">
              <Timeline sessions={shown} ctx={ctx} span={span} inspect={inspect} />
              <Activity key={[tool, range, demo].join()} agents={visible} ctx={ctx} />
            </div>
          </>
        )}
      </main>
      {panel && (
        <Dialog title={panel.type} close={() => setPanel(undefined)} key={panel.id}>
          {agent && session ? (
            <AgentDetails
              demo={demo}
              a={agent}
              s={session}
              ctx={ctx}
              inspect={() => inspect(session)}
            />
          ) : session ? (
            <SessionDetails s={session} ctx={ctx} />
          ) : (
            <p>This session is no longer in view.</p>
          )}
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
