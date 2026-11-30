import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const podHome = () => process.env.DSH_POD_HOME || join(homedir(), '.dsh-pod')
export const builtins = {
  dsh: { protocol: 'acp', command: 'dsh', args: ['acp'] },
  agy: { protocol: 'acp', command: 'agy', args: ['acp'] },
  pi: { protocol: 'pi-rpc', command: 'pi', args: ['--mode', 'rpc', '--no-session'] },
}

export function readConfig(home = podHome()) {
  let file = {}
  try {
    file = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const adapters = Object.assign(Object.create(null), builtins, file.adapters)
  for (const [key, item] of Object.entries(adapters)) {
    if (
      !/^[a-z][a-z0-9-]{0,31}$/.test(key) ||
      !['acp', 'pi-rpc', 'text'].includes(item?.protocol) ||
      typeof item.command !== 'string' ||
      !item.command.trim() ||
      !Array.isArray(item.args) ||
      !item.args.every((v) => typeof v === 'string')
    ) {
      throw new Error(`Invalid adapter: ${key}`)
    }
  }
  const config = {
    adapters,
    defaultAgent: file.defaultAgent ?? 'dsh',
    defaultModel: file.defaultModel || '',
    concurrency: file.concurrency ?? 4,
    stallMs: file.stallMs ?? 60_000,
    turnMs: file.turnMs ?? 900_000,
  }
  if (typeof config.defaultModel !== 'string') throw new Error('defaultModel must be a string')
  if (!adapters[config.defaultAgent]) throw new Error('Unknown defaultAgent in config.json')
  for (const [key, max] of [
    ['concurrency', 64],
    ['stallMs', 86_400_000],
    ['turnMs', 86_400_000],
  ]) {
    if (!Number.isInteger(config[key]) || config[key] < 1 || config[key] > max)
      throw new Error(`Invalid ${key}`)
  }
  return config
}
