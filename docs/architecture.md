# Relay architecture

Relay runs on the agent's machine. The Node.js server serves a React dashboard, accepts events on loopback, and stores them in SQLite. Each tool adapter translates its native events into the [Relay event format](events.md).

```mermaid
flowchart LR
  Tool[Agent tool] -->|Hook JSON or CLI JSONL| Bridge[Bridge CLI]
  Bridge -->|Native input| Adapters[Provider adapters]
  Records[(Local transcripts and databases)] -->|Read matching records| Adapters
  Gemini[Gemini CLI worker recording] -->|Session ID and explicit parent link| Adapters
  Adapters -->|Normalized events| Bridge
  Bridge -->|POST events| API[Local HTTP server]
  Custom[Custom sender] -->|POST events| API
  API <-->|Append and read| Store[(SQLite event log)]
  API -->|Fetch events by cursor| Links[Resolve worker and session IDs]
  Setup -->|Recent provider events| Links
  Links --> Evidence{Start or assignment for this identity?}
  Evidence -->|Yes| Projection[Replay confirmed agent history]
  Evidence -->|No or missing child ID| Unmatched[Unidentified activity]
  Unmatched -->|Separate event list| UI
  Projection -->|One candidate per worker| Recovery
  Projection -->|Resolve parents and elapsed time| UI[React monitor]
  Projection -->|Latest run usage| UI
  Projection -->|Usage increments| Window[Selected time range]
  Window -->|Card, trend and agent counts| UI
  UI -->|Open agent details or Integrations| Inventory[Shared integration settings]
  Inventory -->|Read current hook settings| API
  Inventory -->|Save an explicit choice for one tool| API
  API -->|Setup or local recovery| Setup[Integration service]
  Adapters -->|Reported usage and turn markers| Recovery[Shared recovery rules]
  Recovery -->|Validated updates| API
  Setup <-->|Discovery, settings and recent agents| Adapters
  Setup <-->|Inspect, back up, and update| Settings[(Tool settings)]
```

Agent details displays recorded instructions independently of current settings. The dialog and Integrations share [the settings client](../src/useInventory.ts). Enabling capture updates hooks for one tool and checks the returned configuration before showing success. It leaves earlier events unchanged. Demo data, CLI streams, custom senders and hosted views have no hook controls in the dialog.

## Components

| Component | Responsibility |
| --- | --- |
| [`server/main.ts`](../server/main.ts) and [`server/app.ts`](../server/app.ts) | Start the local HTTP server, serve the frontend, validate normalized events, and persist them to SQLite. |
| [`server/bridge.ts`](../server/bridge.ts) | Read a native hook payload or a JSONL stream from stdin, call the registered adapter, and submit normalized events. |
| [`server/registry.ts`](../server/registry.ts) and [`server/integrations.ts`](../server/integrations.ts) | Route setup and event ingestion to a tool adapter. Inspect proposed edits before saving them. |
| [`server/adapters/`](../server/adapters) | Define detection rules and hook formats, translate tool-specific payloads, and attach optional transcript metadata. |
| [`server/recovery.ts`](../server/recovery.ts) | Select recently observed agents, match turn evidence and produce idempotent updates. |
| [`server/platform.ts`](../server/platform.ts) and [`server/settings.ts`](../server/settings.ts) | Resolve paths for the server host and preserve unrelated settings during hook installation, updates, and removal. |
| [`src/identity.ts`](../src/identity.ts) | Resolve session ownership and translate each child session's local root into its worker ID. The monitor and recovery share this logic. |
| [`src/useStream.ts`](../src/useStream.ts) and [`src/events.ts`](../src/events.ts) | Fetch new events by cursor, group events into sessions and agents, and reconstruct state before rendering. |

## From hook to timeline

Relay installs a command in the tool's user settings on explicit confirmation from the local dashboard. The tool calls this command with its native event. The bridge selects an adapter by provider ID and posts the resulting records to Relay. Each event is stored once per tool, session, and event ID.

After an insert, the server notifies connected browsers. The browser fetches pages after its last cursor and polls every ten seconds to recover missed notifications. It orders events by timestamp, resolves parent and child links, and renders each agent's state and history. Session and agent identities are scoped by tool. Demo events stay in the browser.

### Confirming agents

Relay checks for a `started` or `assigned` event for each tool, resolved session and full agent ID before replaying history. This applies to roots, workers, CLI streams and custom senders. A role, progress report, duration, token count, failure or stop alone cannot establish an agent. Child hooks that omit the child ID carry an `unlinked` flag so they stay separate even when the caller has a start.

**Unidentified activity** counts individual events. The monitor filters them by tool and event time. Session details show the full history. These records stay out of the timeline, agent flow, regular feed, status counts and token totals. When a matching start or assignment arrives, Relay replays the original events in time order. No database migration or guessed worker identity is needed.

### Hierarchy and timing

Relay resolves child sessions before ordering events. A nested dispatch takes precedence over a default link to the main agent. For built-in integrations, a child without a parent link appears under the observed root of the same session. Hermes uses its session ID as the root. The other adapters use `main`. A missing root never creates a synthetic agent. Custom senders can have multiple independent roots. Search and time filters preserve the depth of each matching row.

For example, Copilot CLI can report a worker's delegation in session A, then send its prompt under session B with worker ID B and parent ID A. Relay resolves B under A and translates A to the main agent. In tools where B has its own local `main`, Relay maps that local root to the delegated worker. A nested worker in B keeps the delegated worker as its parent.

- An explicit `childSessionId` identifies the worker's session. The resolver follows chains within one tool. Conflicting declarations and cycles stay separate.
- For built-in tools, Relay can also recognize a worker session by a full session ID matching the worker ID and a known caller. A session containing only one worker can join a unique caller by matching both the worker and parent IDs. A project name, role or displayed ID suffix never establishes ownership.
- The dashboard rebuilds the links as event pages arrive. The stored events remain intact. When the caller records an outcome, delayed worker activity cannot reopen it or overwrite the result. A new dispatch by the caller can restart the worker. Missing outcome evidence still follows the inactivity rule below.

A native duration or a matched pair of start and end times establishes elapsed time. A measured interval under one second displays as **<1s**. A worker confirmed by assignment may have a stop but no timing evidence. Its timeline then shows **Unknown**. Agent details explain missing timing. A later prompt starts a new interval.

## Recovering missed hooks

A session can span many prompts. A confirmed end stops the timer. The next prompt reopens the agent. After five minutes without an event, the browser displays **Unknown** for an open agent and freezes its duration at the last observation. Long tools can be quiet. This display state never writes a completion or failure, and a new observation restores tracking.

On a loopback server, event fetches trigger a check at most once every three seconds. Relay groups the last 1,000 records per provider and checks up to 24 agents confirmed within those records. A missing, locked or incompatible source can leave gaps. Each adapter looks up observed identifiers only. Hosted mode skips local recovery.

The shared recovery rules require a completion or interruption marker at least as recent as the latest event. When both sources supply a turn ID, they must agree. An earlier outcome takes precedence over a late idle notification. Updates use deterministic IDs and the regular validation, storage and browser notification path. The local event log survives restarts.

| Adapter | Local evidence for usage and missed stops |
| --- | --- |
| [Claude Code](../server/adapters/claude-records.ts) | Reads project and subagent JSONL separately. Counts each model request once, including cache reads and writes. An assistant end reason or idle notification can confirm completion. A tool call alone leaves the turn open. |
| [Codex](../server/adapters/codex-recovery.ts) | Looks up the thread UUID in the latest versioned state database or matches the rollout filename by date. Uses the latest turn marker and the thread's cumulative total. |
| [Gemini CLI](../server/adapters/gemini-records.ts) | At hook time, sums reported message totals once per message ID in the matching JSONL recording. Child records must identify the parent session and worker. Relay reads child objectives only when capture is enabled. |
| [Hermes](../server/adapters/hermes-records.ts) | Uses per-request hooks and the matching session in `state.db`. Reads input, output and separate cache counters. Checks the latest assistant finish reason or an explicit session outcome. |
| [Cursor](../server/adapters/cursor-records.ts) | Reads positive assistant message counts from `cursorDiskKV` in the local editor database. A final `turn_ended` record can confirm the result. When the marker lacks a timestamp, the transcript modification time is the upper bound. Context size and placeholder zeros do not establish usage. |
| [Copilot](../server/adapters/copilot-records.ts) | Reads CLI `session-state/<id>/events.jsonl` by agent ID. Prefers usage records over assistant usage or attributable shutdown metrics. Checks idle, final response and child outcomes. VS Code chat snapshots and edits can supply main-agent counts and completion times. |

## Token accounting

- **Codex hooks** read up to the last 1 MiB of the transcript on `UserPromptSubmit`, `Stop`, `SubagentStop`, or `Interrupt`. A child requires its own transcript. Local recovery also checks running agents and finished agents missing usage. It reads up to the last 1 MiB per transcript and falls back to a positive `threads.tokens_used` value if the transcript has no total. A usage update alone never ends a turn.
- **Codex JSONL mode** records input plus output for each completed parent turn. The stream provides no reliable child usage breakdown. Use one Codex capture mode per session.
- **This run** in agent details sums measured increments for the latest run, including activity outside the selected time range. A start after completion or failure, or a start with a different explicit turn ID, begins a new run. Repeated start signals during the same open turn preserve its usage. Missing measurements display as **Unreported**.
- **Session counters** can include earlier prompts. Relay uses a prompt-time reading, a reported turn count, or dated requests to separate prior usage. Without that evidence, a built-in integration's first cumulative value establishes a baseline. Later increases count once. A repeat or lower reading adds nothing.
- **Overlapping sources** can describe the same calls. Relay tracks per-request increments and measured counter growth separately and counts increases in the larger value. Incomplete sources can undercount. Cache reads and writes can contribute to provider totals. These figures measure reported token usage and do not estimate cost.
- **Custom senders** can send incremental `tokens` or cumulative `tokenTotal`. The browser keeps the highest cumulative value per agent and counts increases once. A repeated or smaller snapshot adds zero. Use a new agent ID when starting an independent counter.
- **Tokens used** sums increments recorded inside the selected window for the selected agents. The chart, list and agent details use the same samples. A batch reported at completion belongs to the time it was reported. Relay cannot split it across a time boundary without finer observations. Details show the cumulative session counter separately when available.

For example, a prompt begins at 7,800,000 tokens and ends at 7,800,046. The monitor counts 46. Selecting a wider window also includes any earlier measured increments in that window. A single unqualified lifetime reading appears as **Session total only**.

## Storage and capture boundary

The server binds to loopback by default and uses `.data/relay.sqlite` unless `RELAY_DB` overrides it. Local setup requires a loopback server and confirmation from its own origin. The hosted preview omits local detection and settings changes. The event API expects local clients and the server has no sign-in.

Built-in hooks capture text only when enabled. Token collection uses numeric metadata. The JSONL reader for Claude Code, Copilot and Cursor streams files up to 128 MiB and caches up to 96 summaries in memory by path and file metadata. Codex reads a bounded tail. Recovery opens provider databases read-only. It never writes transcript paths or message content to the Relay database. See [Security](../SECURITY.md) for handling local data and [the setup guide](setup.md) for tool coverage.

To extend Relay, implement the [adapter contract](events.md#add-a-tool) or send normalized events directly to the API.
