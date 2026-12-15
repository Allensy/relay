# Connecting tools to Relay

[Quick start](../README.md#quick-start) · [Event API](events.md) · [Security](../SECURITY.md)

Run Relay in the environment where the agent's hooks execute. A local browser can display a cloud session without the hooks ever running on your computer. For a remote workspace, container or second computer, run a separate instance there. Keep each instance on loopback.

## Connect a tool

1. Open **Integrations**. Relay looks for executables, desktop apps, editor extensions and settings files on the server host. **Detected** means Relay found evidence of an installation. A tool in a custom location may still work if you select **Connect**.
2. Check the settings path. Leave text capture off for metadata only. Enable it to see instructions and replies when the tool supplies them. **Install hooks** adds local commands and backs up the existing file. Repeat for each tool.
3. Approve the commands inside the tool and start a fresh session. In supported versions of Claude Code or Codex, check `/hooks`. In Hermes, run `hermes chat`. Cursor lists hooks in Settings. In VS Code, check **Agent Customizations → Hooks** for Copilot.
4. Run a task. **Configured** means the commands were saved. **Last event** shows when a message reached Relay. Select the agent in **Monitor** to inspect it.

## If the monitor stays empty

| Symptom | What to check |
| --- | --- |
| Configured, no events yet | Keep the Relay terminal open. Confirm the active profile, hook approvals and execution host, then start a new agent session. |
| Unidentified activity | Expand this section to see events without a matching start or assignment. Check that the tool sends both the worker ID and its start or assignment. Later matches move into the worker history automatically. |
| Main agent only | Confirm that the tool actually delegated work and emitted child identifiers. A tool call alone may have no child ID. |
| Tokens used shows “No usage reported” | The selected agents have no recorded usage. Run Relay as the same user and in the same environment as the agent. Check the home overrides below. For Codex, also check `CODEX_SQLITE_HOME` if set. Keep the monitor open for a polling cycle (about ten seconds). Text capture can stay off. [See how tokens are counted](architecture.md#token-accounting). |
| Tokens used shows “Session total only” | The tool supplied a cumulative counter without a measured increase in this window. Agent details show the session total. A later prompt can establish an increase. |
| A completed agent shows “Unknown” for duration | Relay received a stop without a matching start or elapsed time. A measured run shorter than one second shows “<1s”. |
| Tokens used shows “Partial” | Some selected agents have no recorded count. Select a tool or open agent details to see which ones reported usage. |
| An agent shows Running while waiting for a prompt | Check stop hooks and approvals. Relay can [recover recent turns](architecture.md#recovering-missed-hooks) from matching local records. Without evidence of a stop, the agent becomes **Unknown** after five minutes of silence. Fresh activity restores tracking. |
| No instructions | Open **Agent details → Instructions → Enable capture** for that tool. Review the hooks and start a new session. This saves future instructions, command details and replies locally in plain text. It cannot recover earlier prompts. Some tools send assignments only at completion or omit them. |
| Needs update | After moving Relay, switching Node installations or changing the port, choose **Scan again → Review → Repair hooks**. |
| `ERR_UNKNOWN_FILE_EXTENSION` for `.ts` | Check `node -v` in the terminal running Relay. Use Node.js 24 or newer and rebuild from source if needed. |

Relay honors absolute `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `HERMES_HOME` and `COPILOT_HOME` overrides. Start Relay with the same environment as the tool. Changes apply to projects that load the selected user settings.

Use **Manage** to change text capture or disconnect, then restart affected sessions. Disconnecting removes Relay's commands and preserves unrelated settings, backups and history. Check for later edits before restoring a backup.

## Updating existing connections

After updating Relay, open **Integrations → Scan again**. For each connection marked **Needs update**, choose **Review → Repair hooks** and approve changes in the tool. Start a fresh session. Claude Code, Hermes, Cursor and Copilot use additional hooks for turn boundaries or request accounting. Text capture can stay off.

## Tool support

| Source | Configuration | What to expect |
| --- | --- | --- |
| [Claude Code hooks](https://code.claude.com/docs/en/hooks) | `~/.claude/settings.json` or trusted project settings | Tracks lifecycle and tool calls by agent ID. With text capture enabled, Relay looks for the child task during tool calls and uses the Agent result to link the dispatch by ID. Foreground dispatch details may arrive at completion. |
| [Codex hooks](https://developers.openai.com/codex/hooks/) | `~/.codex/hooks.json` or trusted project `.codex/hooks.json` | Tracks lifecycle and tool calls exposed by that version. Tool actions without a child ID stay on the main agent. |
| [Codex CLI JSON](https://developers.openai.com/codex/noninteractive/) | Pipe a JSONL run into the bridge | Records child prompts when collaboration calls supply them, observed child states, plan progress and aggregate turn tokens. |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/hooks.md) | `~/.hermes/config.yaml` | Shell hooks report child sessions, roles, tools and results. Goal and summary capture is optional. Requires a version exposing `subagent_start` and `subagent_stop`. |
| [Cursor](https://cursor.com/docs/hooks) | `~/.cursor/hooks.json` | Local Cursor Agent hooks. A stop event without a child ID is recorded as unlinked activity on the main session. |
| [VS Code with Copilot](https://code.visualstudio.com/docs/copilot/customization/hooks) | `~/.copilot/hooks/relay.json` | Uses the Copilot harness and its user hook folder. Some built-in agents omit lifecycle events or identifiers. VS Code alone does not guarantee Copilot support. For Claude Code or Codex in an editor, use that provider's integration. |
| [Gemini CLI](https://geminicli.com/docs/hooks/reference/) | `~/.gemini/settings.json` (honors `GEMINI_CLI_HOME`) | Start a new session and check `/hooks`. Turn and tool hooks work without a recording. Local JSONL recordings supply token usage and identify delegated agents. Workers appear once a hook can match their recording. On CLI 0.73 this can be at delegation completion. Remote workers without a matching recording appear as tool activity. |
| Other tools | [Event API](events.md) | Send explicit assignments, parent links, actions, percentages, token increments and outcomes. |

Token counts depend on local records and provider versions. Claude Code uses transcripts, Hermes uses request hooks and session data, and Copilot uses CLI or VS Code history. Cursor often omits local counts. Child totals require a matching identity. See the [provider evidence table](architecture.md#recovering-missed-hooks) for details.

## Codex JSONL

Use one Codex integration per session to avoid duplicate records. To replay an existing CLI stream from the Relay directory, run the command below. For a new run, pipe the output of `codex exec --json` into the same bridge. New model runs may incur provider charges.

```sh
node server/bridge.ts codex-json --capture-text < run.jsonl
```

The CLI bridge timestamps events as they arrive. Replaying a stream again creates new events. A parent stream can only show the child updates it receives. Use the hook integration for tool-level events when available.

## Manual installation

For manual setup, `npm run --silent hooks -- hermes` prints the native settings without editing files. Substitute `claude`, `codex`, `cursor` or `copilot` as needed. Append `--capture-text` to opt in. Merge individual handlers, preserving existing arrays, and use only one installation method per tool.

## Data and limitations

- The server defaults to `127.0.0.1:3000` and has no account system. Keep it on a trusted machine. Anyone who can reach the server can read captured text and submit events. Do not expose it to the public internet.
- Captures are stored in plain text in `.data/relay.sqlite` until you rotate the database. The UI reads the entire history in pages. This version is intended for individual workstations. Use `RELAY_DB` to select a new file or `:memory:` to discard history on exit. Change `PORT` on the server before installing hooks. Use `RELAY_PORT` for manually invoked bridges.
- The Claude Code and Codex hook bridge reads at most the first MiB of a linked child JSONL transcript when text capture is enabled. It takes the first recognized user message as a fallback. Transcript formats vary, and inherited context may affect this fallback. Captured text fields are clipped to 32,000 characters. Inspect the original tool for the authoritative record.
- Hooks depend on host version, permissions and event availability. Hooks without an explicit parent default to the main agent until a dispatch link arrives. Relay cannot discover uninstrumented tasks. During outages the hook bridge logs a warning and lets the host continue. Missed events are not queued. Only a terminal hook, stream event or matching local turn marker confirms an outcome.
- The time range selects agents that overlap the window. Status counts describe those agents. Token counts include only usage increments recorded inside the window. The feed shows their latest 100 events. The clock uses browser local time. Completed agents show 100%. Other progress values come from a reported percentage or a Codex checklist. Sample charts are illustrative.
