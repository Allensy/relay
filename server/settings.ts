import {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  lstatSync,
  unlinkSync,
  existsSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
export function readSettings(file: string) {
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Cannot safely edit settings')
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export function saveSettings(file: string, before: string | undefined, content: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.relay-' + randomUUID()
  try {
    writeFileSync(tmp, content, { flag: 'wx', mode: 0o600 })
    if (readSettings(file) !== before) throw Error('Concurrent edit')
    if (before !== undefined) writeFileSync(tmp + '.bak', before, { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
