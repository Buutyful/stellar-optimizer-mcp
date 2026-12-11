/**
 * Writes the standard account's artifacts as a GOOD file, to import into an empty database.
 *
 *   npx vite-node --config tools/standard-account/vite.config.mts tools/standard-account/generate.ts -- \
 *     [--out reports/standard-account.json] [--sets all|A,B] [--four-star Instructor,TheExile|none] \
 *     [--copies 2] [--goblet-copies 4] [--goblet-set Lavawalker] [--with Database_1_….json] \
 *     [--base] [--check]
 *
 * `--with` takes the characters and weapons of a site export (its artifacts are left out), for an
 * account with the same characters and the standard artifacts. `--base` prints the base's pieces,
 * `--check` how the base compares with KQM Standards and the Good and Great tiers.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { ArtifactSetKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSetKeys } from '@genshin-optimizer/gi/consts'
import { calibrate } from './calibrate'
import {
  basePieces,
  FIVE_STAR_SETS,
  FOUR_STAR_SETS,
  GOBLET_SET,
  STANDARD,
  standardArtifacts,
} from './standard'

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name: string) => args.includes(`--${name}`)
const option = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

function setList(
  value: string | undefined,
  fallback: readonly ArtifactSetKey[]
): ArtifactSetKey[] {
  if (value === undefined || value === 'all') return [...fallback]
  if (value === 'none') return []
  const keys = value.split(',').map((k) => k.trim())
  const unknown = keys.filter(
    (k) => !(allArtifactSetKeys as readonly string[]).includes(k)
  )
  if (unknown.length) throw new Error(`Unknown set keys: ${unknown.join(', ')}`)
  return keys as ArtifactSetKey[]
}

const count = (name: string, fallback: number) => {
  const n = Number(option(name) ?? fallback)
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`--${name}: a whole number from 1`)
  return n
}

if (flag('base'))
  for (const p of basePieces(5)) {
    const lines = p.rolls.map(([k, n]) => `${k}×${n}`)
    console.log(
      `${p.slotKey.padEnd(8)}${p.mainStatKey.padEnd(14)}${lines.slice(0, 3).join(' ').padEnd(40)}| ${lines[3].padEnd(10)} ${p.kits.join(', ')}`
    )
  }

if (flag('check')) {
  const pct = (x: number, of: number) =>
    Number.isFinite(x) ? `${((x / of) * 100).toFixed(1)}%` : 'unreachable'
  console.log(
    'Best build per kind of character, as a share of the Good tier (KQMS, base, Great):'
  )
  for (const r of calibrate())
    console.log(
      `  ${r.name.padEnd(56)} KQMS ${pct(r.kqms, r.good).padStart(11)}  base ${pct(r.base, r.good).padStart(7)}  Great ${pct(r.great, r.good).padStart(7)}`
    )
}

const gobletSet = (option('goblet-set') ?? GOBLET_SET) as ArtifactSetKey
const options = {
  sets: setList(option('sets'), FIVE_STAR_SETS),
  fourStarSets: setList(option('four-star'), FOUR_STAR_SETS),
  copies: count('copies', 2),
  gobletCopies: count('goblet-copies', 4),
  gobletSet: setList(gobletSet, [])[0],
}
const artifacts = standardArtifacts(options)

const good: Record<string, unknown> = {
  format: 'GOOD',
  version: 3,
  source: `Stellar Optimizer standard account (${STANDARD.name} tier)`,
  artifacts,
}
const withFile = option('with')
if (withFile) {
  const from = JSON.parse(readFileSync(resolve(withFile), 'utf8'))
  good['characters'] = from.characters ?? []
  good['weapons'] = from.weapons ?? []
}

const out = resolve(option('out') ?? 'reports/standard-account.json')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(good))

const base = basePieces(5)
console.log(
  `${artifacts.length} artifacts (${base.length} pieces in the base; ${options.sets.length} 5★ sets, ${options.fourStarSets.length} 4★, goblets in ${options.gobletSet}; ${options.copies} copies, goblets ${options.gobletCopies})${withFile ? `, characters and weapons of ${withFile}` : ''} → ${out}`
)
