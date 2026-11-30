import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENGINE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = join(ENGINE_ROOT, 'tools/type-error-baseline.json')
const ERROR = /^(.+?)\(\d+,\d+\): error TS\d+/

function typecheck(projectDir) {
  const configs = ['tsconfig.lib.json', 'tsconfig.spec.json'].filter((name) =>
    existsSync(join(projectDir, name))
  )
  const counts = new Map()
  const lines = new Map()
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
    const output = `${run.stdout}${run.stderr}`.split('\n')
    if (run.status !== 0 && !output.some((line) => ERROR.test(line))) {
      process.stderr.write(output.join('\n'))
      process.exit(run.status ?? 1)
    }
    const perConfig = new Map()
    for (const line of output) {
      const match = ERROR.exec(line)
      if (!match) continue
      const file = resolve(projectDir, match[1])
      if (!file.startsWith(`${ENGINE_ROOT}${sep}`)) {
        otherErrors++
        continue
      }
      const where = relative(ENGINE_ROOT, file).split(sep).join('/')
      perConfig.set(where, (perConfig.get(where) ?? 0) + 1)
      if (!lines.has(where)) lines.set(where, new Set())
      lines.get(where).add(`${where}${line.slice(match[1].length)}`)
    }
    for (const [where, count] of perConfig)
      counts.set(where, Math.max(counts.get(where) ?? 0, count))
  }
  return { counts, lines, otherErrors }
}

function projectDirs() {
  const found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue
      const path = join(dir, entry.name)
      if (existsSync(join(path, 'project.json'))) found.push(path)
      else walk(path)
    }
  }
  walk(join(ENGINE_ROOT, 'packages'))
  return found
}

const readBaseline = () =>
  existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}

if (process.argv[2] === '--update-baseline') {
  const worst = new Map()
  for (const dir of projectDirs())
    for (const [where, count] of typecheck(dir).counts)
      worst.set(where, Math.max(worst.get(where) ?? 0, count))
  const old = readBaseline()
  const grown = [...worst].filter(([where, count]) => count > (old[where] ?? 0))
  if (grown.length && process.argv[3] !== '--allow-growth') {
    for (const [where, count] of grown)
      process.stderr.write(
        `${where}: ${count} errors (baseline ${old[where] ?? 0})\n`
      )
    process.stderr.write('the baseline only shrinks; fix the new errors\n')
    process.exit(1)
  }
  const sorted = Object.fromEntries(
    [...worst].sort(([a], [b]) => a.localeCompare(b))
  )
  writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`)
  process.stdout.write(`type-error baseline: ${worst.size} file(s)\n`)
  process.exit(0)
}

const projectDir = resolve(process.argv[2] ?? '.')
const where = relative(ENGINE_ROOT, projectDir) || '.'
const baseline = readBaseline()
const { counts, lines, otherErrors } = typecheck(projectDir)
let failed = 0
for (const [file, count] of counts) {
  if (count <= (baseline[file] ?? 0)) continue
  failed += count - (baseline[file] ?? 0)
  for (const line of lines.get(file)) process.stderr.write(`${line}\n`)
  process.stderr.write(
    `${file}: ${count} errors (baseline ${baseline[file] ?? 0})\n`
  )
}
if (otherErrors)
  process.stdout.write(
    `${where}: ${otherErrors} error(s) in site libraries outside the engine (not counted)\n`
  )
if (failed) {
  process.stderr.write(`${where}: ${failed} new type error(s) in the engine\n`)
  process.exit(1)
}
const known = [...counts.values()].reduce((sum, n) => sum + n, 0)
process.stdout.write(
  `${where}: no new type errors in the engine${known ? ` (${known} on the baseline)` : ''}\n`
)
