import { createServer, type ServerResponse } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { integrations } from './registry.ts'
import { currentHost, type Host } from './platform.ts'
import { parseEvent, type AgentEvent } from '../src/events.ts'

const mime: Record<string, string> = {
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
}

export function createApp(file: string, host: Host = currentHost(), service = integrations) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, tool TEXT, session TEXT, id TEXT, event TEXT,
      UNIQUE(tool,session,id)
    );
    CREATE INDEX IF NOT EXISTS events_tool_seq ON events(tool,seq)`)
  const insert = db.prepare('INSERT OR IGNORE INTO events(tool,session,id,event) VALUES (?,?,?,?)')
  const read = db.prepare('SELECT seq,event FROM events WHERE seq > ? ORDER BY seq LIMIT 250')
  const listeners = new Set<ServerResponse>()
  function append(e: AgentEvent) {
    const { changes } = insert.run(e.tool, e.sessionId, e.id, JSON.stringify(e))
    if (changes) for (const client of listeners) client.write('data: update\n\n')
    return !!changes
  }

  // Give adapters only recent lifecycle and counter metadata, never captured text.
  const recent = db.prepare(`SELECT tool, session AS sessionId, id,
    event ->> '$.fallback' AS fallback, event ->> '$.unlinked' AS unlinked,
    event ->> '$.childSessionId' AS childSessionId, event ->> '$.parentId' AS parentId,
    event ->> '$.agentId' AS agentId, event ->> '$.turnId' AS turnId,
    event ->> '$.kind' AS kind, event ->> '$.at' AS at,
    event ->> '$.tokenBaseline' AS tokenBaseline, event ->> '$.durationMs' AS durationMs,
    event ->> '$.tokens' AS tokens, event ->> '$.tokenTotal' AS tokenTotal
    FROM events WHERE tool = ? ORDER BY seq DESC LIMIT 1000`)
  let nextCheck = 0
  async function recover() {
    if (Date.now() < nextCheck) return
    nextCheck = Infinity
    try {
      const updates = await service.recover(host, (tool) =>
        recent
          .all(tool)
          .reverse()
          .map((row) =>
            parseEvent({
              ...row,
              fallback: row.fallback === 1,
              unlinked: row.unlinked === 1,
              childSessionId: row.childSessionId ?? undefined,
              parentId: row.parentId ?? undefined,
              turnId: row.turnId ?? undefined,
              tokenBaseline: row.tokenBaseline ?? undefined,
              durationMs: row.durationMs ?? undefined,
              tokens: row.tokens ?? undefined,
              tokenTotal: row.tokenTotal ?? undefined,
            }),
          ),
      )
      for (const update of updates) append(update)
    } catch {
      // A local provider can be unavailable. Keep serving the recorded history.
    } finally {
      nextCheck = Date.now() + 3000
    }
  }
  const heartbeat = setInterval(() => {
    for (const res of listeners) res.write(': heartbeat\n\n')
  }, 15000)
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'",
    )
    const send = (status: number, data: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const address = server.address()
    const local =
      address && typeof address === 'object' && ['127.0.0.1', '::1'].includes(address.address)
    if (local && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '')) {
      return send(403, { error: 'Use a loopback host' })
    }
    if (
      req.headers['sec-fetch-site'] === 'cross-site' &&
      req.headers['sec-fetch-mode'] !== 'navigate'
    )
      return send(403, { error: 'Cross-site request blocked' })
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      return send(400, { error: 'Invalid URL' })
    }
    const path = url.pathname
    if (path === '/relay-local.zip' && req.method === 'GET' && process.env.RELAY_DOWNLOAD === '1') {
      try {
        const body = await readFile(new URL('../release/relay-local.zip', import.meta.url))
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="relay-local.zip"',
        })
        return res.end(body)
      } catch {
        return send(404, { error: 'Package not available' })
      }
    }
    if (path === '/api/v1/integrations') {
      if (!address || typeof address === 'string') return send(503, { error: 'Server unavailable' })
      if (req.method === 'POST') {
        if (
          !local ||
          req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['x-relay-setup'] !== 'confirm'
        )
          return send(403, { error: 'Open Relay on this computer to change settings.' })
        const id = url.searchParams.get('tool')
        const mode = url.searchParams.get('action')
        const capture = url.searchParams.get('capture')
        if (
          !service.has(id) ||
          (mode !== 'connect' && mode !== 'disconnect') ||
          !['true', 'false'].includes(capture ?? '')
        )
          return send(400, { error: 'Invalid tool or action' })
        try {
          service.change(host, address.port, id, mode, capture === 'true')
        } catch {
          return send(409, {
            error: 'Could not save settings. Check permissions and file format, then scan again.',
          })
        }
      } else if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
      const platform =
        ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as Record<string, string>)[
          host.platform
        ] ?? host.platform
      return send(200, {
        local,
        platform,
        download: process.env.RELAY_DOWNLOAD === '1',
        catalog: service.catalog,
        tools: local ? service.scan(host, address.port) : [],
      })
    }
    if (req.method === 'POST' && path === '/api/v1/events') {
      if (req.headers.origin) return send(403, { error: 'Send events from a local process' })
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        return send(415, { error: 'Expected application/json' })
      let e
      try {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 256 * 1024) return send(413, { error: 'Event too large' })
          chunks.push(chunk)
        }
        e = parseEvent(JSON.parse(Buffer.concat(chunks).toString()))
      } catch (error) {
        return send(400, {
          error: error instanceof SyntaxError ? 'Invalid JSON' : (error as Error).message,
        })
      }
      try {
        const accepted = append(e)
        return send(accepted ? 201 : 200, { accepted })
      } catch {
        return send(500, { error: 'Could not persist event' })
      }
    }
    if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
    if (path === '/api/v1/events') {
      const after = Number(url.searchParams.get('after') ?? 0)
      if (!Number.isSafeInteger(after) || after < 0) return send(400, { error: 'Invalid cursor' })
      if (local) await recover()
      const rows = read.all(after)
      return send(200, {
        cursor: rows.at(-1)?.seq ?? after,
        more: rows.length === 250,
        events: rows.map((row) => service.restore(JSON.parse(String(row.event)))),
      })
    }
    if (path === '/api/v1/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
      listeners.add(res)
      res.write('data: ready\n\n')
      res.on('close', () => listeners.delete(res))
      return
    }
    const asset = path === '/' ? '/index.html' : path
    if (/^\/(assets\/)?[\w.-]+$/.test(asset) && Object.hasOwn(mime, extname(asset))) {
      try {
        const content = await readFile(new URL('../dist' + asset, import.meta.url))
        res.writeHead(200, { 'Content-Type': mime[extname(asset)] })
        res.end(content)
        return
      } catch {
        /* missing asset */
      }
    }
    send(404, { error: 'Not found' })
  })
  server.on('close', () => {
    clearInterval(heartbeat)
    db.close()
  })
  return server
}
