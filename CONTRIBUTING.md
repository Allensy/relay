# Contributing to Subagent Radar

Start with the [quick start](README.md#quick-start) and the [code of conduct](CODE_OF_CONDUCT.md). Reproduce any issue with a temporary project or synthetic events. Never post a real transcript, settings file, database, or backup. For a potential vulnerability, follow [SECURITY.md](SECURITY.md).

## Choose where to make a change

The [architecture guide](docs/architecture.md) traces how events reach the dashboard.

| Area | Start here |
| --- | --- |
| Tool discovery, hook configuration, native event translation | `server/adapters/` and `server/registry.ts` |
| Integration service, platform detection, safe settings writes | `server/integrations.ts`, `server/platform.ts`, `server/settings.ts` |
| HTTP and SQLite | `server/app.ts` |
| Event validation and session reconstruction | `src/events.ts` |
| Dashboard and setup | `src/monitor.tsx` and `src/setup.tsx` |

For a new tool, include a link to its hook documentation and a small synthetic payload. The [adapter guide](docs/events.md#add-a-tool) explains how to register it. Cover opt-in text capture, missing child IDs, repeat installation, and removal without disturbing unrelated hooks.

## Verify a source checkout

Use Node.js 24 or newer. With mise, run `mise use node@24` in the checkout to select a project version. Install dependencies with `npm ci`, then run the checks below.

```sh
npm run check
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

Use `npm run format` to apply Prettier. If Chromium is already installed, set `CHROMIUM_PATH` to its executable and skip the browser download. Playwright starts an isolated server on port 3107 with a temporary home and an in-memory database.

Open a pull request against `main`. Describe the behavior before and after, list the checks you ran, and flag any platform or tool version you couldn't verify. For interface changes, use screenshots from **Explore demo**. Include a regression test for a bug fix when possible.

## Build local packages

After `npm run build`, run `python3 scripts/package.py`. The source archive includes tests and build inputs. The portable archive includes the built interface, server, launchers, and runtime dependencies. Both appear in `release/`.

Extract the portable archive to a stable directory and follow [START.txt](START.txt). GitHub's automatic source ZIP requires the normal build steps.
