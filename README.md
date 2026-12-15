# Relay

See which AI agents are running, what they were asked to do, and where a task stalled. Relay brings Claude Code, Codex, Hermes Agent, Cursor, VS Code with Copilot and custom event sources into one local dashboard.

![Relay showing concurrent tasks and agent activity in demo mode](docs/monitor.png)

## Run locally

Install [Node.js 24 or newer](https://nodejs.org/en/download). The hosted preview has no access to your computer or its settings.

**Prebuilt download** — Extract the entire Relay folder into a permanent location such as `~/Dev/Relay` on macOS. Open `Start Relay.command` on macOS or `Start Relay.cmd` on Windows. On Linux or any other platform with Node.js, open a terminal in the extracted folder and run `node server/main.ts`. Keep the terminal open while monitoring. The launchers use the default browser. If macOS prevents opening the unsigned launcher, review the source and use the terminal command directly.

**Source checkout** — Keep the checkout at `Dev/relay` under your workspace root. From that directory, build once, then use `npm start` whenever you want to run the monitor.

```sh
npm ci
npm run build
npm start
```

Open [Relay](http://127.0.0.1:3000). Relay opens on your captured sessions or the setup page. **Explore demo** shows simulated activity until you turn it off or reload. Sample data never enters SQLite.

- **Monitor** aligns parallel tasks in time. Stripes show running tasks. Checkmarks and crosses show the last reported outcome. Select a row or an activity to inspect the instructions, full ID, current step, progress, and history.
- **List view** puts assignments and recent actions together. Search by name, ID, status, assignment or recent message. Use the tool and time filters to narrow the view.
- **Sessions** keeps older flows accessible. Open a session and follow a parent or a subagent to see the handoff. Agent identity is scoped by tool, session ID and agent ID.

![Agent instructions, progress, and recent actions](docs/task.png)

## Connect multiple tools

Install Relay once. The **Setup guide** covers all tools. Each connection shows its own settings path and any approval steps.

1. Open **Integrations**. Relay checks common executable locations, desktop apps, known editor extension directories and user settings on the computer running the server. A **Detected** label means Relay found evidence such as a CLI or settings file. Choose **Connect** even if a nonstandard installation was missed.
2. Check the displayed file path and choose whether to capture text. **Enable text capture to see instructions** when the tool supplies them. Leave it off to limit collection to metadata. Select **Install hooks**. Repeat for any combination of tools.
3. Review approvals inside each tool. For Hermes, run `hermes chat` in a terminal to review its first-use prompts. Start a new session. **Configured** means the expected commands were saved. **Last event** confirms activity reached Relay. If no events arrive, check the tool's hook support, approvals, active profile and execution host.
4. Use **Manage** to change capture preferences or disconnect. Restart active sessions after changes. **Scan again** rechecks installation paths, hook commands and settings.

**Privacy** — The default is metadata only. Text capture can store instructions, paths, command arguments and replies in plain text. Hook installation applies across projects that load that user configuration. Keep the Relay folder private. These hooks execute the local bridge with your account permissions. Relay preserves unrelated handlers and creates a private backup beside each existing file before replacement. Backups ending in `.bak` may contain secrets. Disconnect removes Relay entries and keeps history and unrelated settings. Review backups before restoring over later changes.

Installation is available only when Relay listens on loopback. Containers, remote workspaces and cloud runners need Relay in the environment that runs the agent. For separate machines use separate local instances. The preview does not aggregate remote devices. Where applicable Relay honors absolute `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `HERMES_HOME` and `COPILOT_HOME` paths in its environment. Restart Relay with the same environment as your tools. If you move Relay or Node, or change the port, select **Review** and then **Repair hooks** to refresh saved commands.

For manual setup, `npm run --silent hooks -- hermes` prints the native settings without editing files. Substitute `claude`, `codex`, `cursor` or `copilot` as needed. Append `--capture-text` to opt in. Merge individual handlers, preserving existing arrays, and use only one installation method per tool.

| Source | Configuration | What to expect |
| --- | --- | --- |
| [Claude Code hooks](https://code.claude.com/docs/en/hooks) | `~/.claude/settings.json` or trusted project settings | Tracks lifecycle and tool calls by agent ID. With text capture enabled, Relay looks for the child task during tool calls and uses the Agent result to link the dispatch by ID. Foreground dispatch details may arrive at completion. |
| [Codex hooks](https://developers.openai.com/codex/hooks/) | `~/.codex/hooks.json` or trusted project `.codex/hooks.json` | Tracks lifecycle and tool calls exposed by that version. Tool actions without a child ID stay on the main agent. |
| [Codex CLI JSON](https://developers.openai.com/codex/noninteractive/) | Pipe a JSONL run into the bridge | Records child prompts when collaboration calls supply them, observed child states, plan progress and aggregate turn tokens. |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/hooks.md) | `~/.hermes/config.yaml` | Shell hooks report child sessions, roles, tools and results. Goal and summary capture is optional. Requires a version exposing `subagent_start` and `subagent_stop`. |
| [Cursor](https://cursor.com/docs/hooks) | `~/.cursor/hooks.json` | Local Cursor Agent hooks. A stop event without a child ID is recorded as unlinked activity on the main session. |
| [VS Code with Copilot](https://code.visualstudio.com/docs/copilot/customization/hooks) | `~/.copilot/hooks/relay.json` | Uses the Copilot harness and its user hook folder. Some built-in agents omit lifecycle events or identifiers. VS Code alone does not guarantee Copilot support. For Claude Code or Codex in an editor, use that provider's integration. |
| Other tools | [Event API](docs/events.md) | Send explicit assignments, parent links, actions, percentages, token increments and outcomes. The Gemini CLI session in demo mode illustrates a custom integration. |

Use one Codex integration per session to avoid duplicate records. To replay an existing CLI stream from the Relay directory, run the command below. For a new run, pipe the output of `codex exec --json` into the same bridge. New model runs may incur provider charges.

```sh
node server/bridge.ts codex-json --capture-text < run.jsonl
```

The CLI bridge timestamps events as they arrive. Replaying a stream again creates new events. A parent stream can only show the child updates it receives. Use the hook integration for tool-level events when available.

## Data and limitations

- The server defaults to `127.0.0.1:3000` and has no account system. Keep it on a trusted machine. Anyone who can reach the server can read captured text and submit events. Do not expose it to the public internet.
- Captures are stored in plain text in `.data/relay.sqlite` until you rotate the database. The UI reads the entire history in pages. This version is intended for individual workstations. Use `RELAY_DB` to select a new file or `:memory:` to discard history on exit. Change `PORT` on the server before installing hooks. Use `RELAY_PORT` for manually invoked bridges.
- The Claude Code and Codex hook bridge reads at most the first MiB of a linked child JSONL transcript when text capture is enabled. It takes the first recognized user message as a fallback. Transcript formats vary, and inherited context may affect this fallback. Captured text fields are clipped to 32,000 characters. Inspect the original tool for the authoritative record.
- Hooks depend on host version, permissions and event availability. Hooks without an explicit parent default to the main agent until a dispatch link arrives. Relay cannot discover uninstrumented tasks. During outages the hook bridge logs a warning and lets the host continue. Missed events are not queued. An agent without a terminal event remains marked running.
- The time range selects agents that overlap the window. Counters describe those agents and their reported tokens. The feed shows their latest 100 events. The clock uses browser local time. Completed agents show 100%. Other progress values come from a reported percentage or a Codex checklist. Sample charts are illustrative.

## Contribute

The [event contract and architecture](docs/events.md) describe how to add an adapter. Keep translation logic separate from I/O and add anonymized fixtures for new event shapes. Never include real transcripts, database files or credentials in bug reports.

```sh
npm run check
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

Set `CHROMIUM_PATH` to use an existing Chromium executable. Browser tests start an isolated server on port 3107 with an in-memory database. Use `npm run format` to reformat the TypeScript and CSS. After building, run `python3 scripts/package.py` to create the portable and source archives in `release/`.

[MIT license](LICENSE). Relay uses [Lucide](https://lucide.dev), [Lobe Icons](https://github.com/lobehub/lobe-icons) and [Geist](https://vercel.com/font). Brand marks belong to their respective owners.
