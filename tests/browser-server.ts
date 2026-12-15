import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.ts'

const home = mkdtempSync(join(tmpdir(), 'relay-browser-'))
process.on('exit', () => rmSync(home, { recursive: true, force: true }))
process.on('SIGTERM', () => process.exit(0))
createApp(':memory:', { home, platform: process.platform, env: {} }).listen(3107, '127.0.0.1')
