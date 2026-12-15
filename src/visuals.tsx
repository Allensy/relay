import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import {
  Bot,
  Check,
  CircleCheck,
  CircleHelp,
  CircleX,
  Coins,
  Info,
  LoaderCircle,
  Radio,
  X,
} from 'lucide-react'
import cursor from '@lobehub/icons-static-svg/icons/cursor.svg'
import copilot from '@lobehub/icons-static-svg/icons/githubcopilot.svg'
import hermes from '@lobehub/icons-static-svg/icons/hermesagent.svg'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import { windowUsage, type Agent, type Status } from './events'

export function ToolIcon({ tool }: { tool: string }) {
  const icons = new Map([
    ['Claude Code', claude],
    ['Codex', openai],
    ['Gemini CLI', gemini],
    ['Hermes Agent', hermes],
    ['Cursor', cursor],
    ['VS Code · Copilot', copilot],
  ])
  const src = icons.get(tool)
  return src ? (
    <img
      className={'provider ' + (src === claude || src === gemini ? '' : 'invert')}
      src={src}
      alt=""
    />
  ) : (
    <Bot size={19} />
  )
}

const colors = [
  '#55e2b1',
  '#b092ff',
  '#66b2ff',
  '#ffc36b',
  '#ff7886',
  '#65c1ff',
  '#e599ff',
  '#57e1c5',
  '#a2a6ff',
  '#ffc470',
  '#6dd5f8',
  '#e99ad8',
]
const faces = [
  [
    '..#.....#..',
    '...#...#...',
    '..#######..',
    '.#########.',
    '###..#..###',
    '###..#..###',
    '#.#######.#',
    '#.#.....#.#',
    '...##.##...',
  ],
  [
    '.....#.....',
    '..#######..',
    '.#########.',
    '###..#..###',
    '###..#..###',
    '###########',
    '.#.#####.#.',
    '.#.#...#.#.',
    '#..#...#..#',
  ],
  [
    '...#####...',
    '..#######..',
    '.#########.',
    '.##..#..##.',
    '###..#..###',
    '###########',
    '.#.#####.#.',
    '...#...#...',
    '..##...##..',
  ],
  [
    '.#.......#.',
    '.##.....##.',
    '.#########.',
    '###########',
    '##..###..##',
    '##..###..##',
    '.#########.',
    '..#.....#..',
    '.##.....##.',
  ],
  [
    '...#...#...',
    '..#######..',
    '.#########.',
    '###..#..###',
    '###..#..###',
    '.#########.',
    '...#####...',
    '..##...##..',
    '.##.....##.',
  ],
  [
    '..#.....#..',
    '..#######..',
    '.#########.',
    '##.##.##.##',
    '##..###..##',
    '###########',
    '#..#####..#',
    '..#.....#..',
    '.#.......#.',
  ],
]
export function tint(color: string) {
  return { '--tone': color } as CSSProperties
}
export function appearance(agent: Agent, index: number) {
  return {
    color: agent.status === 'failed' ? '#ff7783' : colors[index % colors.length],
    face: index % faces.length,
  }
}
export type Look = ReturnType<typeof appearance>
export function Sprite({ look }: { look: Look }) {
  return (
    <svg className="sprite" viewBox="0 0 11 9" shapeRendering="crispEdges" aria-hidden="true">
      <path
        fill={look.color}
        d={faces[look.face]
          .map((row, y) => [...row].map((p, x) => (p === '#' ? `M${x} ${y}h1v1h-1Z` : '')).join(''))
          .join('')}
      />
    </svg>
  )
}
export function StatusIcon({ status }: { status: Status }) {
  if (status === 'unknown') return <CircleHelp size={14} />
  return status === 'running' ? (
    <LoaderCircle className="spin" size={13} />
  ) : status === 'failed' ? (
    <X size={14} />
  ) : (
    <Check size={14} />
  )
}
export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return seconds + 's'
  if (seconds >= 3600)
    return Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm'
  return Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's'
}
export function agentDuration(agent: Agent, now: number) {
  if (!agent.timed) return 'Unknown'
  const elapsed = (agent.end ?? now) - agent.start
  return elapsed < 1000 ? '<1s' : duration(elapsed)
}

export function compact(n: number) {
  return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n)
}
export function time(at: number, seconds = false) {
  return new Date(at).toTimeString().slice(0, seconds ? 8 : 5)
}

const metrics = [
  { title: 'Running', icon: Radio, color: '#5be6b5', key: 'running' },
  { title: 'Completed', icon: CircleCheck, color: '#73afff', key: 'completed' },
  { title: 'Failed', icon: CircleX, color: '#ff7884', key: 'failed' },
  { title: 'Tokens used', icon: Coins, color: '#b095ff', key: 'tokens' },
] as const
const sampleTrends = [
  [3, 3, 5, 4, 4, 7, 6, 6, 4, 5, 5, 8, 9, 7, 7, 8, 7, 6, 8, 9, 12, 10, 10, 8, 9, 9, 11, 12, 11, 13],
  [1, 1, 2, 3, 2, 2, 4, 6, 5, 5, 4, 6, 7, 7, 5, 4, 5, 6, 9, 8, 8, 7, 9, 10, 11, 10, 10, 12, 12, 13],
  [2, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, 11, 2, 2, 2, 2, 2, 2, 4, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  [2, 3, 3, 2, 4, 6, 5, 5, 7, 6, 4, 6, 7, 6, 5, 7, 9, 8, 6, 8, 9, 12, 11, 9, 9, 10, 12, 11, 13, 14],
]
function Sparkline({ data, id }: { data: number[]; id: string }) {
  const max = Math.max(...data, 1)
  const points = data.map((v, i) => [(i * 145) / (data.length - 1), 44 - (v / max) * 37])
  let d = 'M0 ' + points[0][1]
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) continue
    const [px, py] = points[i - 1]
    d += ` C${px + 2} ${py},${x - 2} ${y},${x} ${y}`
  }
  return (
    <svg aria-hidden="true" className="spark" viewBox="0 0 150 52" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".28" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' L145 52 L0 52Z'} fill={'url(#' + id + ')'} />
      <path
        d={d}
        stroke="currentColor"
        strokeWidth="1.8"
        vectorEffect="non-scaling-stroke"
        fill="none"
      />
      <circle cx="145" cy={points.at(-1)![1]} r="2.7" fill="currentColor" />
    </svg>
  )
}

function TokenUsageHelp() {
  const id = useId()
  const help = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !help.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <span
      ref={help}
      className="token-help"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setOpen(true)
      }}
      onPointerLeave={() => {
        if (!help.current?.contains(document.activeElement)) setOpen(false)
      }}
    >
      <button
        type="button"
        aria-label="How tokens are counted"
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <Info size={15} />
      </button>
      {open && (
        <span id={id} role="tooltip">
          Sums measured token usage across model requests for the agents and time range in this
          view. Usage includes input and output. Repeated context counts on each request. Claude
          Code includes cache reads and writes.
        </span>
      )}
    </span>
  )
}

export function Metrics({
  agents,
  now,
  span,
  sample,
}: {
  agents: Agent[]
  now: number
  span: number
  sample: boolean
}) {
  const usage = agents.map((a) => windowUsage(a, now, span))
  const events = usage.flatMap((u) => u.samples)
  const reported = usage.filter((u) => u.total !== undefined).length
  const baselineOnly =
    !reported && agents.some((a) => a.events.some((e) => e.tokenTotal !== undefined))
  const unknown = agents.filter((a) => a.status === 'unknown').length
  return (
    <section className="metrics" aria-label="Metrics">
      {metrics.map(({ key, title, icon: Icon, color }, i) => {
        const tokens = key === 'tokens'
        const missingUsage = tokens && !reported
        const value = tokens
          ? events.reduce((sum, e) => sum + (e.tokens ?? 0), 0)
          : agents.filter((a) => a.status === key).length
        const data = sample
          ? sampleTrends[i]
          : Array.from({ length: 30 }, (_, j) => {
              const at = now - (span * (29 - j)) / 30
              if (tokens)
                return events.reduce(
                  (sum, e) => sum + (e.at <= at && e.at > at - span / 30 ? (e.tokens ?? 0) : 0),
                  0,
                )
              return agents.filter((a) =>
                key === 'running'
                  ? a.start <= at && (!a.end || a.end > at)
                  : a.status === key && a.end! <= at && a.end! > at - span / 30,
              ).length
            })
        return (
          <div className="metric panel" style={tint(color)} key={key}>
            <div>
              <Icon size={17} />
              {title}
              {tokens && <TokenUsageHelp />}
              {tokens && reported > 0 && reported < agents.length && (
                <small title={reported + ' of ' + agents.length + ' agents reported usage'}>
                  Partial
                </small>
              )}
              {key === 'running' && unknown > 0 && (
                <small title="No recent events for these agents">{unknown} unknown</small>
              )}
            </div>
            {missingUsage ? (
              <strong
                className="no-usage"
                title={
                  baselineOnly
                    ? 'Only a session counter is available. No increase was measured in this range.'
                    : 'No token counts were reported in this range.'
                }
              >
                {baselineOnly ? 'Session total only' : 'No usage reported'}
              </strong>
            ) : (
              <>
                <strong title={value.toLocaleString()}>{compact(value)}</strong>
                <Sparkline data={data} id={key} />
              </>
            )}
          </div>
        )
      })}
    </section>
  )
}
