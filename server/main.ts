import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { createApp } from './app.ts'

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
const file = process.env.RELAY_DB || '.data/relay.sqlite'
process.umask(0o077)
mkdirSync(dirname(file), { recursive: true })
const server = createApp(file)
server.on('error', (error) => {
  console.error(
    (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? `Port ${port} is already in use. If Relay is already running, open its existing window. Otherwise set PORT to another number.`
      : error.message,
  )
  process.exit(1)
})
server.listen(port, host, () => {
  const url = `http://${host}:${port}`
  console.log(
    'Relay listening at ' + url + '\nKeep this terminal open. Press Ctrl+C to stop Relay.',
  )
  if (process.argv.includes('--open') && host === '127.0.0.1') {
    const opener =
      process.platform === 'darwin'
        ? 'open'
        : process.platform === 'win32'
          ? 'explorer.exe'
          : 'xdg-open'
    spawn(opener, [url], { stdio: 'ignore' })
      .on('error', () => console.log('Open ' + url + ' in your browser.'))
      .unref()
  }
})
