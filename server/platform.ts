import { homedir } from 'node:os'
import { existsSync, readdirSync } from 'node:fs'
import { posix, win32 } from 'node:path'

export interface Host {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
}
export function currentHost(): Host {
  return { platform: process.platform, home: homedir(), env: process.env }
}

export interface Detection {
  path: string
  userHome?: string
  home?: string
  commands: Record<string, string>
  app?: { mac: string; windows: string; exe: string; label?: string }
  settingsHint?: string
  extension?: string
}
export function settingsPath(provider: Detection, host: Host) {
  const { env, home, platform } = host
  const path = platform === 'win32' ? win32 : posix
  const { join } = path
  const userHome = provider.userHome && env[provider.userHome]
  const override = provider.home && env[provider.home]
  return override && path.isAbsolute(override)
    ? join(override, ...provider.path.split('/').slice(1))
    : join(userHome && path.isAbsolute(userHome) ? userHome : home, provider.path)
}
export function locate(provider: Detection, host: Host, exists = existsSync) {
  const file = settingsPath(provider, host)
  const { env, home, platform } = host
  const win = platform === 'win32'
  const path = win ? win32 : posix
  const { join } = path
  const { app, extension } = provider
  const found: string[] = []
  const bins = (env.PATH ?? '')
    .split(path.delimiter)
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter((dir) => path.isAbsolute(dir))
  bins.push(join(home, '.local', 'bin'), join(home, 'bin'))
  if (!win) bins.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin')
  if (win && env.APPDATA) bins.push(join(env.APPDATA, 'npm'))
  const onPath = (name: string) =>
    bins.some((dir) =>
      (win ? ['.exe', '.cmd', '.bat'] : ['']).some((ext) => exists(join(dir, name + ext))),
    )
  for (const [command, label] of Object.entries(provider.commands))
    if (onPath(command)) found.push(label)
  if (
    app &&
    platform === 'darwin' &&
    ['/Applications', join(home, 'Applications')].some((dir) => exists(join(dir, app.mac + '.app')))
  )
    found.push(app.label ?? 'Desktop')
  if (win && app) {
    const roots = [
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
      env.ProgramFiles,
      env['ProgramFiles(x86)'],
    ]
    if (roots.some((root) => root && exists(join(root, app.windows, app.exe))))
      found.push(app.label ?? 'Desktop')
  }
  if (
    exists(file) ||
    (provider.settingsHint && exists(join(path.dirname(file), provider.settingsHint)))
  )
    found.push('Settings')
  if (extension) {
    for (const folder of ['.vscode', '.cursor']) {
      const dir = join(home, folder, 'extensions')
      if (!exists(dir)) continue
      try {
        if (readdirSync(dir).some((name) => name.toLowerCase().startsWith(extension)))
          found.push((folder === '.cursor' ? 'Cursor' : 'VS Code') + ' extension')
      } catch {
        /* Editor extensions may be inaccessible to Relay. */
      }
    }
  }
  return { file, found: [...new Set(found)] }
}
