import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Copy, X } from 'lucide-react'
import { currentRunUsage, flow, windowUsage, type Agent, type Session } from './events'
import { CaptureSettings } from './capture'
import { action, UnidentifiedActivity, type Context } from './monitor'
import { agentDuration, Sprite, StatusIcon, time, tint, ToolIcon } from './visuals'

export function Dialog({
  close,
  children,
  title,
}: {
  close: () => void
  children: ReactNode
  title: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet">
        <div className="panel-title">
          <h2>{title}</h2>
          <button title="Close" className="icon push" onClick={close}>
            <X />
          </button>
        </div>
        <div className="sheet-body scroll">{children}</div>
      </div>
    </dialog>
  )
}
export function CopyButton({ value }: { value: string }) {
  const [label, set] = useState('Copy')
  return (
    <button
      className="secondary small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set('Copied')
        } catch {
          set('Select text to copy')
        }
        setTimeout(() => set('Copy'), 2000)
      }}
    >
      {label === 'Copied' ? <Check size={14} /> : <Copy size={14} />}
      {label}
    </button>
  )
}
export function AgentDetails({
  demo,
  a,
  s,
  ctx,
  inspect,
}: {
  demo: boolean
  a: Agent
  s: Session
  ctx: Context
  inspect: () => void
}) {
  const parent = s.agents.find((b) => b.id === a.parentId)
  const usage = windowUsage(a, ctx.now, ctx.span)
  const children = s.agents.filter((b) => b.parentId === a.id)
  const latest = a.events.findLast((e) => e.kind !== 'assigned') ?? a.events.at(-1)!
  const link = (agent: Agent) => (
    <button key={agent.id} className="relation" onClick={() => ctx.select(agent)}>
      <Sprite look={ctx.look(agent)} />
      {agent.name}
      {ctx.duplicate(agent) && <code>{agent.id.slice(-6)}</code>}
      <ChevronRight size={14} />
    </button>
  )
  return (
    <div style={tint(ctx.look(a).color)}>
      <button className="crumb" onClick={inspect}>
        <ToolIcon tool={s.tool} />
        {s.tool} / {s.project || s.id}
        <ChevronRight size={15} />
      </button>
      <div className="agent-heading">
        <Sprite look={ctx.look(a)} />
        <h2>{a.name}</h2>
        <span className={'badge ' + a.status}>
          <StatusIcon status={a.status} />
          {a.status}
        </span>
      </div>
      <div className="identifier">
        <code>{a.id}</code>
        <CopyButton value={a.id} />
      </div>
      {a.status === 'unknown' && (
        <p className="block">
          No events for five minutes. The agent may still be working. Duration ends at the last
          observed event.
        </p>
      )}
      <div className="properties">
        <span>
          Turn duration<b>{agentDuration(a, ctx.now)}</b>
        </span>
        <span>
          This run · tokens<b>{currentRunUsage(a, ctx.now)?.toLocaleString() ?? 'Unreported'}</b>
        </span>
        <span>
          Tokens · {ctx.span / 60000} min
          <b>{usage.total?.toLocaleString() ?? 'Unreported'}</b>
        </span>
        <span>
          Model<b>{a.model || '—'}</b>
        </span>
      </div>
      {!a.timed && <p className="block">No start time or duration was reported for this agent.</p>}
      {a.events.some((e) => e.tokenTotal !== undefined) && (
        <p className="session-usage">
          Session total for this agent <b>{a.tokens.toLocaleString()} tokens</b>
        </p>
      )}
      <h3>Instructions{a.instructions && <CopyButton value={a.instructions} />}</h3>
      {a.instructions && <div className="block">{a.instructions}</div>}
      {demo ? (
        !a.instructions && <p className="block">No sample instructions.</p>
      ) : (
        <CaptureSettings agent={a} toolName={s.tool} />
      )}
      <h3>
        Progress{' '}
        <span className="push">
          {a.progress === undefined ? 'No percentage reported' : a.progress + '%'}
        </span>
      </h3>
      {a.progress !== undefined && (
        <div className="meter">
          <i style={{ width: a.progress + '%' }} />
        </div>
      )}
      <p className="current">{action(latest)}</p>
      {a.parentId && (
        <>
          <h3>Parent agent</h3>
          {parent ? link(parent) : <code>{a.parentId}</code>}
        </>
      )}
      {!!children.length && (
        <>
          <h3>Subagents</h3>
          {children.map(link)}
        </>
      )}
      <h3>Activity history</h3>
      {a.events.toReversed().map((e) => (
        <div key={e.id} className="event">
          <time title={new Date(e.at).toLocaleString()}>{time(e.at, true)}</time>
          <div>
            <b className={e.kind}>{e.action || e.kind}</b>
            <p>{action(e)}</p>
            {e.progress !== undefined && <small>{e.progress}%</small>}
            {e.instructions && e.instructions !== a.instructions && <p>{e.instructions}</p>}
          </div>
        </div>
      ))}
    </div>
  )
}
export function SessionDetails({ s, ctx }: { s: Session; ctx: Context }) {
  return (
    <>
      <h2 className="crumb">
        <ToolIcon tool={s.tool} />
        {s.tool} / {s.project || s.id}
      </h2>
      <div className="identifier">
        <code>{s.id}</code>
        <CopyButton value={s.id} />
      </div>
      <p>First event {new Date(s.start).toLocaleString()}</p>
      <UnidentifiedActivity sessions={[s]} />
      {s.agents.length > 0 && <h3>Agent flow</h3>}
      {flow(s.agents).map(({ agent: a, depth }) => (
        <button
          key={a.key}
          className="session-agent"
          style={{ marginLeft: Math.min(depth, 3) * 16 }}
          onClick={() => ctx.select(a)}
        >
          <Sprite look={ctx.look(a)} />
          <span>
            <strong>
              {a.name}
              {ctx.duplicate(a) ? ' · ' + a.id.slice(-6) : ''}
            </strong>
            <small>{a.instructions || action(a.events.at(-1)!)}</small>
          </span>
          <b className={'push ' + a.status}>
            <StatusIcon status={a.status} />
          </b>
          <ChevronRight size={15} />
        </button>
      ))}
    </>
  )
}
