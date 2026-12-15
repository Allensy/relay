import type { AgentEvent, Status } from './events.ts'

const base = Date.now()
const fixtures: AgentEvent[] = []
const updates: AgentEvent[] = []
let index = 0
function group(tool: string, project: string, sessionId: string, model: string) {
  return (
    name: string,
    offset: number,
    end: number,
    status: Exclude<Status, 'unknown'>,
    instructions: string,
    steps: string[],
    progress: number,
    tokens: number,
  ) => {
    const i = index++
    const start = base - offset * 1000
    const agentId = 'agt-' + (0x49cab + i * 73519).toString(16)
    const parentId = fixtures.find((e) => e.sessionId === sessionId)?.agentId
    const info = { tool, sessionId, project, model, agentId, name, parentId }
    fixtures.push({ ...info, id: agentId, kind: 'started', at: start, instructions })
    const last = base - end * 1000
    steps.forEach((message, j) => {
      const at = start + Math.round(((last - start) * (j + 1)) / steps.length)
      fixtures.push({
        ...info,
        id: agentId + '-' + j,
        kind: 'activity',
        at,
        message,
        progress: Math.floor((progress * (j + 1)) / steps.length),
        tokens: Math.floor(tokens / steps.length) + (j ? 0 : tokens % steps.length),
      })
    })
    if (status !== 'running')
      fixtures.push({
        ...info,
        id: agentId + '-end',
        kind: status,
        at: last + 100,
        message: steps.at(-1),
      })
    else updates.push(fixtures.at(-1)!)
  }
}

const claude = group('Claude Code', 'auth-service', 'run-8c5a4f', 'Claude Sonnet 4.6')
claude(
  'Orchestrator',
  855,
  39,
  'running',
  'Coordinate the migration to session-based authentication. Delegate discovery, implementation, tests and review. Report any blockers before merging.',
  [
    'Inspected repository structure',
    'Spawned code explorer',
    'Reviewed API inventory',
    'Assigned auth migration',
    'Scheduled test generation',
    'Checking agent results',
  ],
  76,
  31842,
)
claude(
  'Code explorer',
  793,
  452,
  'completed',
  'Map the existing authentication endpoints and list callers that still depend on the old token format.',
  [
    'Read src/routes/index.ts',
    'Searched for verifyToken',
    'Traced 12 request handlers',
    'Mapped 8 auth endpoints',
  ],
  100,
  12402,
)
claude(
  'Auth refactor',
  661,
  3,
  'running',
  'Replace the legacy token middleware with session validation. Preserve existing API responses and update the login and logout handlers.',
  [
    'Read src/auth/session.ts',
    'Traced session lookups',
    'Edited src/auth/login.ts',
    'Updated logout handler',
    'Checked cookie options',
    'Editing src/auth/middleware.ts',
  ],
  68,
  28617,
)
claude(
  'Test writer',
  442,
  18,
  'running',
  'Write integration tests for session expiration, invalid cookies and logout. Use the existing test fixtures.',
  [
    'Read tests/helpers.ts',
    'Added expiration cases',
    'Created invalid cookie fixtures',
    'Running npm test -- auth',
  ],
  53,
  16218,
)
claude(
  'Security review',
  340,
  73,
  'failed',
  'Review the updated middleware for session fixation and unsafe cookie flags. Run the local audit suite.',
  ['Read security policy', 'Checked session rotation', 'Audit failed · missing test key'],
  62,
  9041,
)

const codex = group('Codex', 'web-dashboard', 'run-157b23', 'GPT-5.4')
codex(
  'Planner',
  731,
  27,
  'running',
  'Plan the dashboard refresh and coordinate the component library and accessibility checks.',
  [
    'Read CONTRIBUTING.md',
    'Created implementation plan',
    'Assigned component work',
    'Reviewed design tokens',
    'Updated implementation plan',
  ],
  82,
  25104,
)
codex(
  'UI builder',
  630,
  224,
  'completed',
  'Implement the responsive navigation and reusable overview cards using the existing design system.',
  [
    'Read styles/tokens.css',
    'Created MetricCard.tsx',
    'Edited Navigation.tsx',
    'Built responsive navigation',
    'Completed 4 components',
  ],
  100,
  20310,
)
codex(
  'Accessibility',
  388,
  10,
  'running',
  'Audit keyboard focus and accessible labels. Run the accessibility suite at desktop and mobile widths.',
  ['Read playwright.config.ts', 'Inspected navigation roles', 'Testing keyboard navigation'],
  47,
  12284,
)
codex(
  'Type checker',
  277,
  54,
  'completed',
  'Run a strict TypeScript check and resolve the remaining dashboard type errors.',
  ['Ran tsc --noEmit', 'Fixed card prop types', 'Passed type checks'],
  100,
  5079,
)

const gemini = group('Gemini CLI', 'docs-site', 'run-21c593', 'Gemini 2.5 Pro')
gemini(
  'Docs lead',
  591,
  46,
  'running',
  'Update the API documentation and verify all internal links before publishing a release note.',
  ['Indexed API pages', 'Assigned example updates', 'Reviewing API examples'],
  71,
  12432,
)
gemini(
  'API examples',
  523,
  174,
  'completed',
  'Add a typed request example for each authentication endpoint.',
  ['Read schema.json', 'Wrote code samples', 'Added 8 examples'],
  100,
  7034,
)
gemini(
  'Link checker',
  421,
  139,
  'completed',
  'Find and repair broken links in the authentication guide.',
  ['Parsed Markdown files', 'Checked 42 links', 'Verified all links'],
  100,
  3837,
)

const extra: Record<string, string[]> = {
  Orchestrator: ['Checking auth migration', 'Reviewing test coverage', 'Waiting for test results'],
  'Auth refactor': [
    'Reading src/auth/session.ts',
    'Checking middleware types',
    'Editing src/auth/middleware.ts',
  ],
  'Test writer': [
    'Reading tests/auth.test.ts',
    'Checking expiration cases',
    'Running npm test -- auth',
  ],
  Planner: [
    'Reviewing component changes',
    'Checking build results',
    'Updating implementation plan',
  ],
  Accessibility: ['Testing focus order', 'Checking accessible names', 'Running keyboard tests'],
  'Docs lead': ['Reviewing examples', 'Reading docs/api.md', 'Checking docs build'],
}

export function demoEvents(now: number) {
  const result = fixtures.slice()
  const n = Math.floor((now - base) / 6000)
  for (let i = Math.max(1, n - 150); i <= n; i++) {
    const e = updates[i % updates.length]
    const message = extra[e.name!][Math.floor(i / updates.length) % 3]
    result.push({ ...e, at: base + i * 6000, id: 'step-' + i, message, tokens: 120 + (i % 250) })
  }
  return result
}
