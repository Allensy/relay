# Relay architecture

Relay runs on the agent's machine. The Node.js server serves a React dashboard, accepts events on loopback, and stores them in SQLite. Each tool adapter translates its native events into the [Relay event format](events.md).

```mermaid
flowchart LR
  Tool[Agent tool] -->|Hook JSON or CLI JSONL| Bridge[Bridge CLI]
  Bridge -->|Native input| Adapters[Provider adapters]
  Records[(Local transcripts and databases)] -->|Read matching records| Adapters
  Adapters -->|Normalized events| Bridge
  Bridge -->|POST events| API[Local HTTP server]
  Custom[Custom sender] -->|POST events| API
  API <-->|Append and read| Store[(SQLite event log)]
  API -->|Notify and fetch by cursor| UI[React monitor]
  UI -->|Discover or configure tools| API
  API -->|Setup or local recovery| Setup[Integration service]
  Adapters -->|Reported usage and turn markers| Recovery[Shared recovery rules]
  Recovery -->|Validated updates| API
  Setup <-->|Discovery, settings and recent agents| Adapters
  Setup <-->|Inspect, back up, and update| Settings[(Tool settings)]
```

## Components

| Component | Responsibility |
| --- | --- |
| [`server/main.ts`](../server/main.ts) and [`server/app.ts`](../server/app.ts) | Start the local HTTP server, serve the frontend, validate normalized events, and persist them to SQLite. |
| [`server/bridge.ts`](../server/bridge.ts) | Read a native hook payload or a JSONL stream from stdin, call the registered adapter, and submit normalized events. |
| [`server/registry.ts`](../server/registry.ts) and [`server/integrations.ts`](../server/integrations.ts) | Route setup and event ingestion to a tool adapter. Inspect proposed edits before saving them. |
| [`server/adapters/`](../server/adapters) | Define detection rules and hook formats, translate tool-specific payloads, and attach optional transcript metadata. |
| [`server/recovery.ts`](../server/recovery.ts) | Select recently observed agents, match turn evidence and produce idempotent updates. |
| [`server/platform.ts`](../server/platform.ts) and [`server/settings.ts`](../server/settings.ts) | Resolve paths for the server host and preserve unrelated settings during hook installation, updates, and removal. |
| [`src/useStream.ts`](../src/useStream.ts) and [`src/events.ts`](../src/events.ts) | Fetch new events by cursor, group events into sessions and agents, and reconstruct state before rendering. |

## From hook to timeline

Relay installs a command in the tool's user settings on explicit confirmation from the local dashboard. The tool calls this command with its native event. The bridge selects an adapter by provider ID and posts the resulting records to Relay. Each event is stored once per tool, session, and event ID.

After an insert, the server notifies connected browsers. The browser fetches pages after its last cursor and polls every ten seconds to recover missed notifications. It orders events by timestamp, resolves parent and child links, and renders each agent's state and history. Session and agent identities are scoped by tool. Demo events stay in the browser.

## Recovering missed hooks

A session can span many prompts. A confirmed end stops the timer. The next prompt reopens the agent. After five minutes without an event, the browser displays **Unknown** for an open agent and freezes its duration at the last observation. Long tools can be quiet. This display state never writes a completion or failure, and a new observation restores tracking.

On a loopback server, event fetches trigger a check at most once every three seconds. Relay groups the last 1,000 records per provider and checks up to 24 recent agents per provider. A missing, locked or incompatible source can leave gaps. Each adapter looks up observed identifiers only. Hosted mode skips local recovery.

The shared recovery rules require a completion or interruption marker at least as recent as the latest event. When both sources supply a turn ID, they must agree. An earlier outcome takes precedence over a late idle notification. Updates use deterministic IDs and the regular validation, storage and browser notification path. The local event log survives restarts.

| Adapter | Local evidence for usage and missed stops |
| --- | --- |
| [Claude Code](../server/adapters/claude-records.ts) | Reads project and subagent JSONL separately. Counts each model request once, including cache reads and writes. An assistant end reason or idle notification can confirm completion. A tool call alone leaves the turn open. |
| [Codex](../server/adapters/codex-recovery.ts) | Looks up the thread UUID in the latest versioned state database or matches the rollout filename by date. Uses the latest turn marker and the thread's cumulative total. |
| [Hermes](../server/adapters/hermes-records.ts) | Uses per-request hooks and the matching session in `state.db`. Reads input, output and separate cache counters. Checks the latest assistant finish reason or an explicit session outcome. |
| [Cursor](../server/adapters/cursor-records.ts) | Reads positive assistant message counts from `cursorDiskKV` in the local editor database. A final `turn_ended` record can confirm the result. When the marker lacks a timestamp, the transcript modification time is the upper bound. Context size and placeholder zeros do not establish usage. |
| [Copilot](../server/adapters/copilot-records.ts) | Reads CLI `session-state/<id>/events.jsonl` by agent ID. Prefers usage records over assistant usage or attributable shutdown metrics. Checks idle, final response and child outcomes. VS Code chat snapshots and edits can supply main-agent counts and completion times. |

## Token accounting

- **Codex hooks** read up to the last 1 MiB of the transcript on `Stop`, `SubagentStop`, or `Interrupt`. A child requires its own transcript. Local recovery also checks running agents and finished agents missing usage. It reads up to the last 1 MiB per transcript and falls back to a positive `threads.tokens_used` value if the transcript has no total. A usage update alone never ends a turn.
- **Codex JSONL mode** records input plus output for each completed parent turn. The stream provides no reliable child usage breakdown. Use one Codex capture mode per session.
- **Overlapping sources** can describe the same calls. Relay tracks the sum of request increments and the largest cumulative snapshot for each agent. It counts growth in the larger value once. If both sources are incomplete, this can undercount.
- **Custom senders** can send incremental `tokens` or cumulative `tokenTotal`. The browser keeps the highest cumulative value per agent and counts increases once. A repeated or smaller snapshot adds zero. Use a new agent ID when starting an independent counter.
- The **Tokens used** card adds reported usage for the selected agents. “No usage reported” means Relay has no measurement for the selection. “Partial” means only some agents reported usage. A single agent’s measurements can also be incomplete. The first cumulative snapshot may include earlier usage from the same transcript.

## Storage and capture boundary

The server binds to loopback by default and uses `.data/relay.sqlite` unless `RELAY_DB` overrides it. Local setup requires a loopback server and confirmation from its own origin. The hosted preview omits local detection and settings changes. The event API expects local clients and the server has no sign-in.

Built-in hooks capture text only when enabled. Token collection uses numeric metadata. The JSONL reader for Claude Code, Copilot and Cursor streams files up to 128 MiB and caches up to 96 summaries in memory by path and file metadata. Codex reads a bounded tail. Recovery opens provider databases read-only. It never writes transcript paths or message content to the Relay database. See [Security](../SECURITY.md) for handling local data and [the setup guide](setup.md) for tool coverage.

To extend Relay, implement the [adapter contract](events.md#add-a-tool) or send normalized events directly to the API.
