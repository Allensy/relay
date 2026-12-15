# Relay implementation plan

1. Define a versioned event format for runs, parent links, status, activity and incremental token usage. Accept local HTTP submissions, persist them in SQLite and stream updates.
2. Translate Claude Code lifecycle hooks and Codex JSONL into that format. Document a minimal sender for other tools.
3. Build a responsive monitor with a time-aligned agent view, filters, activity, agent details and session history. Keep simulated events separate from captured data.
4. Package setup, privacy guidance, extension examples and automated checks with the source.

Acceptance requires a new event to appear without a refresh, duplicates to count once, concurrent agents and failures to be distinguishable, and history to survive restart. Verify with unit and integration fixtures, type checking, a production build and headless browser checks against the running app on desktop and mobile.

## Cross-platform setup

1. Detect tool executables, desktop apps and existing configuration on the Relay host. Distinguish software presence, saved hooks and observed traffic. Start on captured data with an explicit demo option.
2. Offer independent setup for Claude Code, Codex, Cursor, VS Code with Copilot and Hermes Agent. Require a local confirmation for each change, preserve other settings, and provide a way to remove Relay hooks. Keep the hosted preview read-only for setup.
3. Normalize native events through the existing bridge. Document platform and event limitations. Ship a prebuilt local package and source.

Acceptance requires multiple tools to coexist, opt-in text capture, no disclosure of configuration contents, preservation of unrelated hooks and no edits from a remote preview. Verify with platform fixtures, temporary user homes, native-format events, an end-to-end browser flow, a release smoke test and repository checks.

## Adapter architecture and setup guide

1. Move the project to Dev under the workspace root, preserving the database, source and launchers.
2. Put each provider's discovery rules, configuration schema and native event translation behind a typed adapter. Route dashboard, HTTP, configuration CLI and bridge operations through a registry-backed integration service. Keep file protection and transport shared.
3. Use one installation guide. Show only the approval or activation details that vary by provider. Document the adapter contract and refresh both archives.

Acceptance requires all five providers to retain existing commands and opt-in capture, safe settings round trips and scoped identities. A test-only provider must work without edits to service logic. Run the existing suites, adapter and UI regression tests, package checks and a fresh archive smoke test through the local server.

## Codex hook token usage

1. Read a bounded tail of the Codex transcript on completion or interruption. Use the child transcript for a subagent and carry only the reported token total into the event stream, even with text capture disabled.
2. Store cumulative snapshots alongside the existing incremental event contract. During session reconstruction, count only growth in the reported total per agent. Preserve existing history and CLI streams.
3. Document component boundaries, data flow, and token attribution in a standalone guide linked from the README.

Verify the installed hook command through the loopback API and browser. Cover parent and child attribution, repeated and increasing totals, and an unavailable transcript. Run repository checks and verify the architecture guide ships in the portable archive.

## Codex turns with missing hooks

1. Let the Codex adapter check local thread metadata and bounded transcript tails for recent agents Relay has already seen. Run recovery only on loopback and keep text capture optional.
2. Append a cumulative token snapshot when usage becomes available. End a running turn only on a matching completion or interruption. A new prompt must resume tracking.

Acceptance requires the dashboard to recover a missed stop, show available tokens once per agent, and leave an active turn running. Verify with temporary Codex homes, the installed bridge and browser, a Codex CLI run against a local test provider, and the repository checks.

## Usage and turn state across providers

1. Share the rules for matching observed agents, applying usage snapshots and recording confirmed outcomes. Keep native records and hooks in each adapter.
2. Read Claude Code transcripts, Hermes session records, Cursor conversations and Copilot CLI or VS Code histories on loopback. Use only reported counts, keep parent and child usage separate and avoid storing prompts or paths during recovery.
3. Explain partial measurements and flag quiet agents with unconfirmed status. A new prompt must reopen a completed turn. Silence must never create a completion.

Acceptance requires every built-in adapter to handle reported usage, missed terminal events, failures and follow-up prompts where matching evidence exists. Verify native fixtures, repeat polling, missing data, text privacy, the hook bridge and browser dashboard, then run repository checks and archive smoke tests.

## Agent hierarchy, elapsed time and windowed usage

1. Resolve missing parent links for built-in sessions after grouping events. Preserve explicit nested relationships and independent custom roots.
2. Use native durations or observed intervals consistently across views. Distinguish missing starts from measured subsecond runs.
3. Separate lifetime counters from usage within the selected range. Establish a baseline from provider records when possible and disclose gaps.

Acceptance requires a stop-only child to appear under its observed root, a short run to show a measured interval or unknown duration, and a resumed session to exclude earlier usage. Verify each integration with fixtures, replay mixed sessions through the browser and run repository and packaging checks.

## Cross-session delegation

1. Capture the split Copilot timeline as a regression before changing projection. Exercise the five built-in adapters, Codex streams and the custom event API.
2. Resolve explicit agent and session links before replay. Recover an unlinked worker only with unambiguous evidence. Keep independent roots and conflicting identities separate. Use the same projection in recovery and the browser.
3. Preserve nested ownership, terminal outcomes and usage through delayed events, replay and restarts. Keep the raw event log intact.

Acceptance requires the five-row example to become one root with two children, one failed and one completed, with no running rows. Verify with negative cases for ID reuse, missing links and cycles, a browser test through the bridge, local CLI fixtures where available, and repository and CI checks.

## Instruction capture in agent details

1. Share integration reads and confirmed settings updates between setup and the agent dialog. Use the server catalog to locate the selected tool.
2. Show recorded instructions, distinguish current capture settings from missing historical text, and offer explicit opt-in with the tool scope and plain-text storage warning. Keep demo, hosted, custom and CLI stream views independent of local hook changes.
3. Label turn duration and session usage separately from windowed tokens.

Acceptance requires switching on capture for one integration without closing the dialog, preserving existing history and all other tools, and showing instructions from a subsequent hook. Check each built-in integration through an isolated server, include save failures and read-only views, and run the repository and packaging checks.

## Confirmed agents and unidentified activity

1. Resolve cross-session identities first. Require a start or assignment for each distinct tool, resolved session and agent ID. Separate child hooks that omit an ID from the caller.
2. Keep unmatched events inspectable in Monitor and Sessions. Exclude them from agent counts, timelines, status and token metrics, confirmed histories and the normal feed. Rebuild from the original events when new evidence arrives.
3. Reproduce one root, one worker and two unmatched stops with all five adapters. Verify two counted agents and two separate events, late evidence, missing IDs, linked sessions, filters and persistence. Cover custom senders and Codex streams. Run the Node, Chromium, build, format and package checks.

This supersedes the earlier requirement to display every stop as a child.

## Run token usage in agent details

Use each agent’s normalized usage events to show measured tokens for its latest run independently of the monitor window. Explain the dashboard calculation in a tooltip accessible by pointer, keyboard and touch. Verify resumed sessions, repeated start signals, late reports, missing and zero usage, and filter changes through the monitor.

## Gemini CLI

Register Gemini with shared detection, setup and capture controls. Translate native turn and tool hooks. Use session-matched JSONL recordings for usage and require explicit subagent metadata for child identity. Verify setup through the dashboard and bridge, replay updated records, and check that disabled capture, unrelated recordings and ordinary tools produce no extra text or agents.
