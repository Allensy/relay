# <img src="public/mark.svg" alt="" width="32"> Subagent Radar

**See what your AI subagents are doing in one local timeline.** Follow an assignment from the parent agent to the worker, inspect its latest tool call, and see which tasks finished or failed.

[![Checks](https://github.com/Allensy/subagent-radar/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Allensy/subagent-radar/actions/workflows/checks.yml) [![Node.js 24 or newer](https://img.shields.io/badge/Node.js-24%2B-317559)](https://nodejs.org/en/download) [![MIT license](https://img.shields.io/badge/license-MIT-42649a)](LICENSE)

[Quick start](#quick-start) · [Connect your tools](docs/setup.md) · [Architecture](docs/architecture.md) · [Event API](docs/events.md) · [Contribute](CONTRIBUTING.md)

The dashboard works with **Claude Code, Codex, Hermes Agent, Gemini CLI, Cursor, and GitHub Copilot in VS Code**. Other tools can send events over HTTP. Each provider controls which events, identifiers, and task details are available.

![Demo timeline with parallel subagents, a failed security review, and a live activity feed](docs/monitor.png)

*The screenshot shows demo data.*

## Quick start

Use [Node.js 24 or newer](https://nodejs.org/en/download) on macOS, Windows, or Linux. From your development directory, such as `~/Dev`, run the following once.

```sh
git clone https://github.com/Allensy/subagent-radar.git
cd subagent-radar
npm ci
npm run build
npm start
```

Open [127.0.0.1:3000](http://127.0.0.1:3000) and keep the terminal open. On subsequent runs, use `npm start` from the same folder.

**Try it without connecting a tool** by selecting **Explore demo**. Select **Auth refactor** to see its instructions, progress, and parent. Reload to return to your own sessions. Demo events stay out of the database.

## Watch a real task

1. Start the dashboard on the machine where the agent runs. Under **Integrations**, choose **Connect** beside your tool.
2. Review the settings path. Enable text capture if you want to see assignments, then select **Install hooks**.
3. Approve the hooks in your tool and start a new session. Ask the agent to delegate a small task, such as reviewing a README.
4. Check **Last event** to confirm that the dashboard received activity. Open **Monitor** to compare overlapping tasks, or **Sessions** to revisit an earlier run.

The monitor counts agents with a recorded start or assignment. Expand **Unidentified activity** to inspect unmatched events separately. When a matching start or assignment arrives, the counts update automatically.

**Configured** means the hooks were saved. If the timeline stays empty, [check approvals, profiles, and tool support](docs/setup.md#if-the-monitor-stays-empty). For a cloud agent, run the monitor where its hooks can reach it.

<details>
<summary>See the instructions and activity history for one subagent</summary>

![An example worker showing its assignment, parent agent, and recent steps](docs/task.png)

</details>

## Privacy

The server listens on loopback and stores history in `.data/relay.sqlite`. Built-in hooks collect metadata by default. The monitor checks [local provider records](docs/architecture.md#recovering-missed-hooks) for reported usage and missed stops. Token availability varies by tool and version. Optional text capture can save prompts, commands, paths, and replies in plain text. Keep the database and settings backups private. The server has no sign-in, so keep it off the public internet.

[Security and reporting](SECURITY.md) · [Settings and storage](docs/setup.md#data-and-limitations)

## Add an integration

Send a [parent and child example](docs/events.md#record-a-parent-and-child) to the local API, or [build an adapter](docs/events.md#add-a-tool) for automatic discovery and hook installation. The [contribution guide](CONTRIBUTING.md) covers local tests and packaging.

Released under the [MIT license](LICENSE). The dashboard uses [Lucide](https://lucide.dev), [Lobe Icons](https://github.com/lobehub/lobe-icons), and [Geist](https://vercel.com/font). Brand marks belong to their respective owners.
