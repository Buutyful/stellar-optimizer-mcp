import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENGINE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ERROR = /^(.+?)\(\d+,\d+\): error TS\d+/

const projectDir = resolve(process.argv[2] ?? '.')
const configs = ['tsconfig.lib.json', 'tsconfig.spec.json'].filter((name) =>
  existsSync(join(projectDir, name))
)
let engineErrors = 0
let otherErrors = 0
for (const config of configs) {
  const run = spawnSync(
    'tsc',
    ['--noEmit', '--pretty', 'false', '-p', config],
    {
      cwd: projectDir,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    }
  )
  const lines = `${run.stdout}${run.stderr}`.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const match = ERROR.exec(lines[i])
    if (!match) continue
    const file = resolve(projectDir, match[1])
    if (file.startsWith(`${ENGINE_ROOT}/`)) {
      engineErrors++
      process.stderr.write(
        `${relative(ENGINE_ROOT, file)}${lines[i].slice(match[1].length)}\n`
      )
    } else otherErrors++
  }
  if (run.status !== 0 && !lines.some((line) => ERROR.test(line))) {
    process.stderr.write(`${run.stdout}${run.stderr}`)
    process.exit(run.status ?? 1)
  }
}
const where = relative(ENGINE_ROOT, projectDir) || '.'
if (otherErrors)
  process.stdout.write(
    `${where}: ${otherErrors} error(s) in site libraries outside the engine (not counted)\n`
  )
if (engineErrors) {
  process.stderr.write(
    `${where}: ${engineErrors} type error(s) in the engine\n`
  )
  process.exit(1)
}
process.stdout.write(`${where}: no type errors in the engine\n`)
