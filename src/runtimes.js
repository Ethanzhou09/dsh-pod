import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, resolve } from 'node:path'

// Check the environment that would spawn the child. Never run a configurable
// command for a health check, or return its arguments and paths to a board.
async function executable(command, cwd, search, signal) {
  const direct = command.includes('/') || (process.platform === 'win32' && command.includes('\\'))
  const locations = direct ? [''] : search.split(delimiter)
  const suffixes = process.platform === 'win32' && !/\.(exe|com)$/i.test(command) ? ['.com', '.exe'] : ['']
  let status = 'missing'
  for (const dir of locations) {
    if (!cwd && !isAbsolute(dir) && !isAbsolute(command)) {
      status = 'needsWorkspace'
      continue
    }
    for (const ext of suffixes) {
      signal?.throwIfAborted()
      const file = resolve(cwd || '', dir, command + ext)
      try {
        if (!(await stat(file)).isFile()) continue
        await access(file, constants.X_OK)
        return 'found'
      } catch (error) {
        if (error.code === 'EACCES' || error.code === 'EPERM') status = 'notExecutable'
      }
    }
  }
  return status
}

export async function inspectRuntimes(
  config,
  { cwd, signal, search = process.env.PATH ?? '/usr/bin:/bin' } = {},
) {
  return Promise.all(
    Object.entries(config.adapters).map(async ([id, adapter]) => ({
      id,
      protocol: adapter.protocol,
      isDefault: id === config.defaultAgent,
      status: await executable(adapter.command, cwd, search, signal),
    })),
  )
}

export function memberRuntimes(room, memberId, signal) {
  if (!room.config || room.state.run.status !== 'active') throw new Error('This mission has ended')
  if (typeof memberId !== 'string' || !Object.hasOwn(room.state.members, memberId))
    throw new Error('Unknown member')
  const cwd = room.state.members[memberId].worktree || room.state.run.cwd
  return inspectRuntimes(room.config, { cwd, signal })
}

export function formatRuntimes(entries) {
  const labels = {
    found: 'available',
    missing: 'missing',
    notExecutable: 'not executable',
    needsWorkspace: 'workspace required',
  }
  return entries
    .map(({ id, isDefault, status, protocol }) =>
      [id.padEnd(14), labels[status], protocol, isDefault ? '(default)' : ''].join(' ').trimEnd(),
    )
    .join('\n')
}
