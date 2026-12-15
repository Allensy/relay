# Relay architecture

Relay runs on the agent's machine. The Node.js server serves a React dashboard, accepts events on loopback, and stores them in SQLite. Each tool adapter translates its native events into the [Relay event format](events.md).

```mermaid
flowchart LR
  Tool[Agent tool] -->|Hook JSON or CLI JSONL| Bridge[Bridge CLI]
  Bridge -->|Native input| Adapters[Provider adapters]
  Transcript[(Codex transcript)] -->|Usage and turn markers| Adapters
  Threads[(Local Codex thread index)] -->|Read only by thread ID| Adapters
  Adapters -->|Normalized events| Bridge
  Bridge -->|POST events| API[Local HTTP server]
  Custom[Custom sender] -->|POST events| API
  API <-->|Append and read| Store[(SQLite event log)]
  API -->|Notify and fetch by cursor| UI[React monitor]
  UI -->|Discover or configure tools| API
  API -->|Setup or local recovery| Setup[Integration service]
  Setup -->|Recovered events| API
  Setup <-->|Detection and config rules| Adapters
  Setup <-->|Inspect, back up, and update| Settings[(Tool settings)]
```

## Components

| Component | Responsibility |
| --- | --- |
| [`server/main.ts`](../server/main.ts) and [`server/app.ts`](../server/app.ts) | Start the local HTTP server, serve the frontend, validate normalized events, and persist them to SQLite. |
| [`server/bridge.ts`](../server/bridge.ts) | Read a native hook payload or a JSONL stream from stdin, call the registered adapter, and submit normalized events. |
| [`server/registry.ts`](../server/registry.ts) and [`server/integrations.ts`](../server/integrations.ts) | Route setup and event ingestion to a tool adapter. Inspect proposed edits before saving them. |
| [`server/adapters/`](../server/adapters) | Define detection rules and hook formats, translate tool-specific payloads, and attach optional transcript metadata. |
| [`server/platform.ts`](../server/platform.ts) and [`server/settings.ts`](../server/settings.ts) | Resolve paths for the server host and preserve unrelated settings during hook installation, updates, and removal. |
| [`src/useStream.ts`](../src/useStream.ts) and [`src/events.ts`](../src/events.ts) | Fetch new events by cursor, group events into sessions and agents, and reconstruct state before rendering. |

## From hook to timeline

Relay installs a command in the tool's user settings on explicit confirmation from the local dashboard. The tool calls this command with its native event. The bridge selects an adapter by provider ID and posts the resulting records to Relay. Each event is stored once per tool, session, and event ID.

After an insert, the server notifies connected browsers. The browser fetches pages after its last cursor and polls every ten seconds to recover missed notifications. It orders events by timestamp, resolves parent and child links, and renders each agent's state and history. Session and agent identities are scoped by tool. Demo events stay in the browser.

## Recovering a missed Codex hook

A Codex session can span many prompts. Relay counts a finished turn as completed while the conversation waits for input. The next prompt starts the timer again. A quiet tool call can still be running, so elapsed time alone never ends a turn.

When the dashboard fetches events from a loopback server, the integration service passes recent event metadata to adapters that support recovery. Checks run at most once every three seconds. The [Codex adapter](../server/adapters/codex-recovery.ts) checks up to 24 recent candidates from the last 1,000 Codex events. It uses the session UUID for the main thread and the individual agent UUID for a child. It never imports unrelated threads.

The adapter opens the latest versioned Codex thread index read-only and looks up each UUID. If the index is unavailable, it looks for a matching rollout filename in the session's date directory. The latest turn marker must indicate completion or interruption and be at least as recent as the last observed event. When both sides supply a turn ID, they must match. A newer start prevents an older completion from closing the turn.

Recovered events go through the same validation, deduplication, storage and browser notification path as hook events. Recovery works after restarting Relay. A server bound to a non-loopback address skips this check.

## Token accounting

- **Codex hooks** read up to the last 1 MiB of the transcript on `Stop`, `SubagentStop`, or `Interrupt`. A child requires its own transcript. Local recovery also checks running agents and finished agents missing usage. It reads up to the last 1 MiB per transcript and falls back to a positive `threads.tokens_used` value if the transcript has no total. A usage update alone never ends a turn.
- **Codex JSONL mode** records input plus output for each completed parent turn. The stream provides no reliable child usage breakdown. Use one Codex capture mode per session.
- **Custom senders** can send incremental `tokens` or cumulative `tokenTotal`. The browser keeps the highest cumulative value per agent and counts increases once. A repeated or smaller snapshot adds zero. Use a new agent ID when starting an independent counter.
- The **Tokens used** card adds reported usage for the selected agents. “No usage reported” means Relay has no measurement for the selection. Totals may be partial when some agents lack measurements, and the first cumulative snapshot can include earlier usage in the same transcript.

## Storage and capture boundary

The server binds to loopback by default and uses `.data/relay.sqlite` unless `RELAY_DB` overrides it. Local setup requires a loopback server and confirmation from its own origin. The hosted preview omits local detection and settings changes. The event API expects local clients and the server has no sign-in.

Built-in hooks capture text only when enabled. Token collection uses numeric metadata. Relay retains neither the transcript path nor its contents for token accounting. See [Security](../SECURITY.md) for handling local data and [the setup guide](setup.md) for tool coverage.

To extend Relay, implement the [adapter contract](events.md#add-a-tool) or send normalized events directly to the API.
