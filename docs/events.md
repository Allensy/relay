# Relay event API v1

Relay accepts a single JSON object per HTTP request from local processes. Tools can integrate through a command hook, a wrapper or an SDK callback. No Relay SDK is required.

See the [architecture guide](architecture.md) for component boundaries and event flow.

## Add a tool

If a tool can send the events below directly, use the HTTP API. For automatic discovery, hook installation and native event translation, implement an adapter in the source checkout.

1. Create a module in `server/adapters/` implementing `Adapter` from `types.ts`. Provide a unique lowercase ID, stable display name, description, short activation note and detection rules. Keep paths and environment overrides in the adapter.
2. Implement `configure` as a transformation of settings text. Reuse `hookSettings` in `configuration.ts` for supported JSON and YAML layouts. For another format, return the original installation status and the proposed content for `inspect`, `connect` and `disconnect`. Preserve unrelated settings and reject unsafe input. Inspection leaves the source unchanged.
3. Map native payloads to `AgentEvent[]` in `normalize`. Use the display name as `tool`, keep stable IDs, and omit prompts, commands and replies unless capture is enabled. Optional methods support transcript lookup, cumulative token usage, local recovery of missed events, stateful streams and compatibility with older stored events.
4. Register the adapter once in `server/registry.ts`. Add tests for native fixtures, capture preferences, repeated setup, repair and removal. See `tests/adapters.test.ts` for an independent configuration format.

`server/integrations.ts` routes requests to registered adapters and inspects proposed edits before saving. The platform and settings modules handle discovery, file access and backups. The dashboard reads public provider metadata from `GET /api/v1/integrations`. Only a loopback server exposes local detection results and accepts confirmed edits. The browser never receives settings file contents.

## Record a parent and child

With Relay running locally, execute this in a POSIX shell. The first request creates the coordinator. The next three create a subagent, report a step and finish it. Change the session ID to record another run.

```sh
send_relay_event() {
  curl --fail-with-body -sS http://127.0.0.1:3000/api/v1/events \
    -H 'Content-Type: application/json' -d "$1"
  printf '\n'
}

send_relay_event '{"id":"1","tool":"Worker","sessionId":"build-31","agentId":"lead","kind":"started","name":"Coordinator","project":"store","instructions":"Verify checkout"}'
send_relay_event '{"id":"2","tool":"Worker","sessionId":"build-31","agentId":"test","parentId":"lead","name":"Test runner","kind":"started","instructions":"Check refunds and failed payments"}'
send_relay_event '{"id":"3","tool":"Worker","sessionId":"build-31","agentId":"test","kind":"activity","progress":50,"action":"test","message":"Refund cases passed","tokens":470}'
send_relay_event '{"id":"4","tool":"Worker","sessionId":"build-31","agentId":"test","kind":"completed","message":"All payment cases passed","tokens":320}'
send_relay_event '{"id":"5","tool":"Worker","sessionId":"build-31","agentId":"lead","kind":"completed","message":"Checkout verified"}'
```

## Fields

| Field | Meaning |
| --- | --- |
| `id` | Required event ID. Unique within a tool and session across all agents. Reuse it when retrying the same event. |
| `tool`, `sessionId`, `agentId` | Required source, flow and worker IDs. Use stable opaque strings even when two workers have the same display name. |
| `kind` | Required. One of `started`, `assigned`, `activity`, `completed`, `failed`. |
| `at` | Optional Unix milliseconds. Defaults to receipt time. Up to 60 seconds of future clock skew allowed. |
| `turnId` | Optional provider identifier for a single turn. Relay uses it to match the current prompt to a local completion record. |
| `unlinked` | Optional boolean for `activity` only. Set it when a child hook lacks an ID and the event uses its caller’s ID for routing. Relay keeps it out of the caller’s history. |
| `fallback` | Optional boolean for a secondary completion or failure signal. Set it to true to preserve an existing outcome or ignore a mismatched turn ID. |
| `parentId` | Calling agent ID in the same session. Omit for a root. |
| `childSessionId` | Optional session ID used by a delegated agent for subsequent events. Relay joins those events to this flow within the same tool. |
| `project`, `model`, `name` | Optional labels. Omitted fields preserve earlier values. |
| `instructions` | Assignment text. Use an `assigned` event to attach late instructions without changing the outcome. |
| `action`, `message` | Short action name and a human-readable progress, result or failure message. |
| `progress` | Integer percentage from 0 to 100. Omit if unknown. |
| `tokens` | Incremental nonnegative integer, up to 10 billion per event. Use for a usage increment. |
| `durationMs` | Optional elapsed time in whole milliseconds on completion or failure. Supply this when the start event is unavailable. |
| `tokenBaseline` | Optional counter value before this turn. Requires `tokenTotal` and must be between zero and that total. Use this to exclude earlier work on a resumed session. |
| `tokenTotal` | Optional cumulative token count for this agent. Use a nonnegative safe integer and omit `tokens` on the same event. For a single agent, consistently send either increments or cumulative totals. |

When a worker runs in its own session, send `childSessionId` on the **worker's** event in the caller session. For example, a worker with `agentId: "test"` and `parentId: "lead"` in `build-31` can declare `childSessionId: "check-42"`. Its events in `check-42` can use `test` or the local root `main`. A nested worker there with `parentId: "main"` appears under `test`. Each child session should have a single owner within its tool. Custom tools need explicit links to join sessions.

Send `started` or `assigned` for each agent, including the root. Relay keeps unmatched events under **Unidentified activity** until a start or assignment identifies the same worker. If a result arrived first, send an assignment or a start with the original start timestamp. Relay can then include the result and its measured usage exactly once.

Use a new agent ID per independently tracked task. A new `started` event for a finished agent reopens the same row. Previous messages remain in its history. An `activity` event cannot reopen a completed task. Events are applied by timestamp with receive order breaking ties.

Text fields are nonempty strings up to 200 characters, except `instructions` and `message` which accept up to 32,000 each. The maximum body size is 256 KiB. Unknown fields are discarded. Custom senders must omit or redact any sensitive content themselves.

## Responses and subscriptions

- `POST /api/v1/events` returns HTTP 201 with `{"accepted":true}` after storage. A replay of the same event ID returns HTTP 200 with `{"accepted":false}`. Invalid JSON or field values return 400. Requests with a browser Origin header return 403. Oversize bodies return 413 and unsupported content types return 415.
- `GET /api/v1/events?after=0` returns `events`, `cursor` and `more` in insertion order. Pass the cursor as the next `after` value. Each page holds up to 250 events.
- `GET /api/v1/stream` sends a server-sent event on connection and each accepted insert. Fetch new records after the last cursor on each notification, including reconnects. The browser also polls every ten seconds to recover when a proxy buffers the stream.
