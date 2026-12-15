import { useEffect, useState } from 'react'
import {
  Check,
  ChevronRight,
  Download,
  Laptop,
  Play,
  RefreshCw,
  Plug,
  ShieldCheck,
  ArrowRight,
  Terminal,
} from 'lucide-react'
import { CopyButton, Dialog } from './details'
import { example, type ProviderInfo, type ToolState, type Inventory } from './integrations'
import type { AgentEvent } from './events'
import { Sprite, ToolIcon } from './visuals'

const endpoint = '/api/v1/integrations'
const platforms = ['macOS', 'Windows', 'Linux']
function Network() {
  return (
    <div className="agent-network" aria-hidden="true">
      <svg viewBox="0 0 440 180" fill="none">
        <path
          d="M36 90 H390 M102 90 Q124 90 124 68 V55 Q124 35 144 35 H392 M102 90 Q124 90 124 112 V125 Q124 145 144 145 H392"
          stroke="#408572"
          strokeDasharray="4 5"
        />
        {[
          [88, 90],
          [265, 35],
          [344, 90],
          [178, 145],
        ].map(([cx, cy]) => (
          <circle key={cx} cx={cx} cy={cy} r="3" fill="#62dcaf" />
        ))}
      </svg>
      {['#5de5b6', '#bc94ff', '#61bfff', '#ffc265', '#ff8da0', '#71dbc7'].map((color, i) => {
        const [x, y] = [
          [36, 90],
          [194, 35],
          [263, 90],
          [232, 145],
          [363, 35],
          [376, 145],
        ][i]
        return (
          <span key={i} style={{ left: (x / 440) * 100 + '%', top: (y / 180) * 100 + '%', color }}>
            <Sprite look={{ color, face: i }} />
          </span>
        )
      })}
    </div>
  )
}

function SetupGuide({ inventory }: { inventory: Inventory }) {
  return (
    <div className="local-start">
      <p>One Relay installation can monitor several tools on the same computer.</p>
      {!inventory.local && (
        <>
          <h3>Start Relay locally</h3>
          <p>
            Install{' '}
            <a href="https://nodejs.org/en/download" target="_blank" rel="noreferrer">
              Node.js 24 or newer
            </a>
            . Unzip Relay into a permanent folder and keep it there.
          </p>
          {inventory.download && (
            <a className="primary" href="/relay-local.zip" download>
              <Download size={16} />
              Download Relay
            </a>
          )}
          <ul>
            <li>
              On macOS, open <code>Start Relay.command</code>.
            </li>
            <li>
              On Windows, open <code>Start Relay.cmd</code>.
            </li>
            <li>
              On any system, you can run <code>node server/main.ts</code> in the extracted folder.
            </li>
          </ul>
          <p>
            Keep the terminal open and visit <code>http://127.0.0.1:3000</code>.
          </p>
        </>
      )}
      <h3>Connect your tools</h3>
      <ol>
        <li>
          Open <b>Integrations</b> and select <b>Connect</b> beside a tool.
        </li>
        <li>
          Review the settings path. Enable text capture if you want to see assignments and replies.
          They can contain sensitive data.
        </li>
        <li>
          Select <b>Install hooks</b>. These commands let the tool report activity to Relay. Repeat
          for each tool you use.
        </li>
      </ol>
      <h3>Confirm activity</h3>
      <p>
        Approve the hooks inside each tool and start a new session. <b>Configured</b> means the
        settings were saved. <b>Last event</b> shows when Relay received activity.
      </p>
      <p>
        Use <b>Manage</b> to change text capture or disconnect a tool.
      </p>
    </div>
  )
}

function Manage({
  provider,
  tool,
  apply,
  close,
}: {
  provider: ProviderInfo
  tool: ToolState
  apply: (next: Inventory) => void
  close: () => void
}) {
  const [capture, setCapture] = useState(tool.capture)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  async function submit(action: 'connect' | 'disconnect') {
    setWorking(true)
    setNotice('')
    try {
      const params = new URLSearchParams({ tool: tool.id, action, capture: String(capture) })
      const response = await fetch(endpoint + '?' + params, {
        method: 'POST',
        headers: { 'X-Relay-Setup': 'confirm' },
      })
      const next = await response.json()
      if (!response.ok) {
        setNotice(next.error)
        return
      }
      apply(next)
      setNotice(
        action === 'disconnect'
          ? 'Relay hooks removed. Restart existing sessions to stop reporting.'
          : 'Hooks saved. ' + provider.next,
      )
      setConfirm(false)
    } catch {
      setNotice('Relay is unavailable. Check the server and scan again.')
    } finally {
      setWorking(false)
    }
  }
  return (
    <>
      <div className="setup-name">
        <ToolIcon tool={provider.name} />
        <h2>{provider.name}</h2>
      </div>
      <p>{provider.description}</p>
      {provider.monitoring && <p className="setup-note">{provider.monitoring}</p>}
      <h3>Settings on this computer</h3>
      <div className="block">
        <code>{tool.file}</code>
      </div>
      {tool.error ? (
        <p className="red">{tool.error}</p>
      ) : (
        <>
          <p className="setup-note">
            {!tool.found.length &&
              'No local installation found. You can still configure this location. '}
            Relay adds commands that report events to this computer. It backs up existing settings
            beside the original file and keeps other hooks.
          </p>
          <label className="capture">
            <input
              type="checkbox"
              checked={capture}
              disabled={working}
              onChange={(event) => setCapture(event.target.checked)}
            />
            Capture instructions, command details and replies
          </label>
          <p>
            {capture
              ? 'Text can contain secrets. Relay stores it in plain text on this computer.'
              : 'Relay stores agent IDs, labels, tool names, lifecycle metadata and reported token counts.'}
          </p>
          <div className="manage-actions">
            {!confirm && (
              <button
                className="primary"
                disabled={working || (tool.configured && capture === tool.capture)}
                onClick={() => submit('connect')}
              >
                <Check size={16} />
                {tool.configured ? 'Save changes' : tool.partial ? 'Repair hooks' : 'Install hooks'}
              </button>
            )}
            {(tool.configured || tool.partial) && (
              <button
                className="secondary"
                disabled={working}
                onClick={() => (confirm ? submit('disconnect') : setConfirm(true))}
              >
                {confirm ? 'Confirm removal' : 'Disconnect'}
              </button>
            )}
            {confirm && (
              <button disabled={working} onClick={() => setConfirm(false)}>
                Cancel
              </button>
            )}
          </div>
          {confirm && <p>Remove Relay’s hooks? Captured history will stay in Relay.</p>}
          {notice ? (
            <p role="status" className="block">
              {notice}
            </p>
          ) : (
            <p>{provider.next}</p>
          )}
        </>
      )}
      {provider.stream && (
        <details>
          <summary>Use a {provider.name} CLI stream instead</summary>
          <p>
            From the Relay folder, pipe the output of a {provider.name} JSON run to{' '}
            <code>node server/bridge.ts {provider.stream}</code>. Add <code>--capture-text</code>{' '}
            for assignments. Use only one input per session.
          </p>
        </details>
      )}
      {tool.configured && (
        <a className="monitor-link" href="#Monitor" onClick={close}>
          View monitor <ArrowRight size={15} />
        </a>
      )}
    </>
  )
}

export function Setup({
  events,
  overview,
  online,
  explore,
}: {
  events: AgentEvent[]
  overview: boolean
  online: boolean
  explore: () => void
}) {
  const [inventory, setInventory] = useState<Inventory>()
  const [selection, select] = useState<string>()
  const [loading, load] = useState(true)
  const [failed, fail] = useState(false)
  async function refresh() {
    load(true)
    try {
      const res = await fetch(endpoint)
      if (!res.ok) throw Error()
      setInventory(await res.json())
      fail(false)
    } catch {
      fail(true)
    } finally {
      load(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    select(undefined)
  }, [overview])
  const local = inventory?.local
  const active = inventory?.tools.filter((tool) => tool.configured).length ?? 0
  const selected = inventory?.tools.find((tool) => tool.id === selection)
  const selectedInfo = inventory?.catalog.find((info) => info.id === selection)
  const last = new Map<string, number>()
  for (const e of events) last.set(e.tool, Math.max(last.get(e.tool) ?? 0, e.at))
  return (
    <div className="setup">
      <div className="heading">
        <h1>{overview ? 'Agent monitor' : 'Integrations'}</h1>
        <span className="host-label">
          <Laptop size={14} />
          {!online
            ? 'Offline'
            : !inventory
              ? 'Checking host'
              : local
                ? inventory.platform + ' · Local'
                : 'Hosted preview'}
        </span>
        {overview && (
          <button className="secondary push" onClick={explore}>
            <Play size={14} />
            Explore demo
          </button>
        )}
      </div>
      {failed || !online ? (
        <div className="panel unavailable">
          <p>Can’t reach Relay. Check the server and try again.</p>
          <button className="secondary" onClick={refresh}>
            <RefreshCw size={15} />
            Retry
          </button>
        </div>
      ) : !inventory ? (
        <p>Checking available integrations…</p>
      ) : (
        <>
          <section className="panel welcome">
            <div className="welcome-copy">
              <h2>
                {!local
                  ? 'Monitor agents on your computer'
                  : active
                    ? overview
                      ? 'Waiting for agent activity'
                      : 'Manage your tools'
                    : 'Connect your tools'}
              </h2>
              <p>
                {!local
                  ? 'This preview can’t detect apps on your computer. Run Relay locally to find your tools and follow their subagents in one place.'
                  : active
                    ? active +
                      ' ' +
                      (active === 1 ? 'tool has' : 'tools have') +
                      ' Relay hooks. Review any approvals in each app, then start a new session to see activity here.'
                    : 'Relay checked common app locations and settings on this computer. Choose any combination below. You’ll review each change before Relay saves it.'}
              </p>
              <div className="download-actions">
                {!local && inventory.download && (
                  <a className="primary" href="/relay-local.zip" download>
                    <Download size={16} />
                    Download Relay
                  </a>
                )}
                <button className="secondary" onClick={() => select('start')}>
                  <Terminal size={16} />
                  Setup guide
                </button>
                {local && (
                  <span className="safety">
                    <ShieldCheck size={16} />
                    Text capture is optional.
                  </span>
                )}
              </div>
              {!local && <small>{platforms.join('  ·  ')} &nbsp; / &nbsp; Node.js 24+</small>}
            </div>
            <Network />
          </section>
          <section className={local ? 'panel tool-list' : 'panel tool-list supported'} id="tools">
            <div className="panel-title">
              <h2>{local ? 'Tools on this computer' : 'Supported tools'}</h2>
              {!local && <span className="activation-heading">After connecting</span>}
              {local && (
                <button className="secondary push" onClick={refresh} disabled={loading}>
                  <RefreshCw size={15} className={loading ? 'spin' : ''} />
                  Scan again
                </button>
              )}
            </div>
            {inventory.catalog.map((provider) => {
              const { id } = provider
              const tool = inventory.tools.find((t) => t.id === id)
              const seen = last.get(provider.name)
              const status = tool?.error
                ? 'Check settings'
                : tool?.partial
                  ? 'Needs update'
                  : tool?.configured
                    ? 'Configured'
                    : tool?.found.length
                      ? 'Detected'
                      : 'Not detected'
              return (
                <div className="tool-row" key={id}>
                  <div className={'tool-mark ' + id}>
                    <ToolIcon tool={provider.name} />
                  </div>
                  <div className="tool-copy">
                    <b>{provider.name}</b>
                    <p>{provider.description}</p>
                  </div>
                  {local && tool ? (
                    <>
                      <div className="tool-state">
                        <span className={tool.configured ? 'green' : ''}>{status}</span>
                        <small>
                          {seen
                            ? 'Last event ' + new Date(seen).toLocaleString()
                            : tool.configured
                              ? 'No events yet'
                              : tool.found.join(' · ')}
                        </small>
                      </div>
                      <button
                        className="secondary"
                        aria-label={(tool.configured ? 'Manage ' : 'Connect ') + provider.name}
                        onClick={() => select(id)}
                      >
                        {tool.configured ? 'Manage' : tool.partial ? 'Review' : 'Connect'}
                        <ChevronRight size={14} />
                      </button>
                    </>
                  ) : (
                    <p className="activation">{provider.next}</p>
                  )}
                </div>
              )
            })}
            <div className="tool-row">
              <div className="tool-mark">
                <Plug size={20} />
              </div>
              <div className="tool-copy">
                <b>Custom API</b>
                <p>Send events from another tool or a custom agent.</p>
              </div>
              <button className="secondary push" onClick={() => select('custom')}>
                View API
                <ChevronRight size={14} />
              </button>
            </div>
          </section>
        </>
      )}
      {selection && inventory && (
        <Dialog
          title={
            selection === 'custom' ? 'Custom API' : selected ? 'Connection settings' : 'Setup guide'
          }
          close={() => select(undefined)}
        >
          {selection === 'custom' ? (
            <>
              <h2>Send a local event</h2>
              <p>
                Run this on the same computer as Relay. Give every event a unique ID and keep
                session and agent IDs stable.
              </p>
              <div className="snippet">
                <CopyButton value={example} />
                <pre>{example}</pre>
              </div>
              <p>
                Use <code>parentId</code> to link children. Send <code>activity</code> with a
                message and progress from 0 to 100, then <code>completed</code> or{' '}
                <code>failed</code>.
              </p>
            </>
          ) : selected && selectedInfo ? (
            <Manage
              provider={selectedInfo}
              tool={selected}
              apply={setInventory}
              close={() => select(undefined)}
            />
          ) : (
            <SetupGuide inventory={inventory} />
          )}
        </Dialog>
      )}
    </div>
  )
}
