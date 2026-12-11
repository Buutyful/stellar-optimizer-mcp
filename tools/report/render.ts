/**
 * Renders TheSheetMan's Team DPS, Pull priority and Team builder sheets from an exported Run history
 * (Run history page › Export JSON), and with a character its Takeaways sheet (both roles):
 *
 *   npx vite-node --config tools/report/vite.config.mts tools/report/render.ts -- \
 *     stellar-run-history-2026-12-06.json --out reports [--db 1] [--character Anastasya] [--role DPS] \
 *     [--artifacts "KQM Standards roll values"] [--since 2026-12-06T17:00:00Z]
 *
 * --since keeps the Takeaways to the runs and comparisons found from then (the same weapons and
 * rules).
 *
 * Names come from the English localization files and pictures from the site's game assets; the
 * Run history page's sheet buttons render the same pages from the site's own data.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  builderReport,
  type IconKind,
  iconKeys,
  modelComparisons,
  pullPriorityReport,
  type ReportIcons,
  reportCatalog,
  takeaways,
  takeawaysReport,
  teamDpsReport,
  teamReportModel,
} from '@genshin-optimizer/gi/page-team/report'
import type { StoredAgentRuns } from '@genshin-optimizer/gi/ui'
import { smallPngUrl } from './png'

const root = resolve(__dirname, '../..')
const locales = join(root, 'libs/gi/dm-localization/assets/locales/en')
const assets = join(root, 'libs/gi/assets/src/gen')
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

const args = process.argv.slice(2).filter((arg) => arg !== '--')
const option = (flag: string) => {
  const i = args.indexOf(flag)
  if (i < 0) return undefined
  const [, value] = args.splice(i, 2)
  return value
}
const out = resolve(option('--out') ?? 'reports')
const db = option('--db')
const character = option('--character')
const artifacts = option('--artifacts')
const role = option('--role')
const since = option('--since')
if (since && Number.isNaN(Date.parse(since))) {
  console.error(`--since ${since}: not a date`)
  process.exit(1)
}
const basis = { artifacts, role }
const file = args[0]
if (!file) {
  console.error(
    'Usage: render.ts <stellar-run-history.json> [--out dir] [--db n] [--character key] [--role text] [--artifacts text] [--since iso-date]'
  )
  process.exit(1)
}

const stored = readJson(resolve(file)) as StoredAgentRuns & {
  format?: string
  exportedAt?: string
}
if (stored.format !== 'stellar-agent-runs' || !Array.isArray(stored.runs)) {
  console.error(`${file} is not an exported Run history`)
  process.exit(1)
}

const characters = readJson(join(locales, 'charNames_gen.json'))
const weapons = readJson(join(locales, 'weaponNames_gen.json'))
const sets = readJson(join(locales, 'artifactNames_gen.json'))
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
const catalog = reportCatalog({
  character: (key) => text(characters[key]),
  weapon: (key) => text(weapons[key]),
  set: (key) => text(sets[key]),
})
if (character && !text(characters[character])) {
  console.error(`--character ${character}: no character with that key`)
  process.exit(1)
}

/** Pictures are kept this many pixels wide: sharp at the sizes the sheets show them */
const ICON_SIZE = 96

/** A picture's file, as the asset folder's generated index names it */
function assetFile(kind: IconKind, key: string) {
  const [folder, names] =
    kind === 'character'
      ? [
          join('chars', key.startsWith('Traveler') ? 'TravelerF' : key),
          ['icon'],
        ]
      : kind === 'weapon'
        ? [join('weapons', key), ['awakenIcon', 'icon']]
        : [join('artifacts', key), ['flower', 'circlet']]
  const index = join(assets, folder, 'index.ts')
  if (!/^\w+$/.test(key) || !existsSync(index)) return undefined
  const source = readFileSync(index, 'utf8')
  for (const name of names) {
    const found = source.match(
      new RegExp(`import ${name} from '\\./([^']+\\.png)'`)
    )
    if (found) return join(assets, folder, found[1])
  }
  return undefined
}

function loadIcons(keys: Record<IconKind, string[]>): ReportIcons {
  const icons: ReportIcons = {}
  for (const [kind, list] of Object.entries(keys) as [IconKind, string[]][])
    for (const key of list) {
      const path = assetFile(kind, key)
      if (path)
        icons[kind] = {
          ...icons[kind],
          [key]: smallPngUrl(readFileSync(path), ICON_SIZE),
        }
    }
  return icons
}

const model = teamReportModel(stored.runs, {
  db: db === undefined ? undefined : Number(db),
  exportedAt: stored.exportedAt,
  character,
  role,
})
const comparisons = modelComparisons(model, stored.comparisons ?? [])
const found = character
  ? takeaways(stored.runs, stored.comparisons ?? [], {
      db: model.db,
      character,
      exportedAt: stored.exportedAt,
      since,
    })
  : undefined
const icons = loadIcons(
  iconKeys(
    [...model.runs, ...(found?.roles.flatMap((r) => r.model.runs) ?? [])],
    [...comparisons, ...(found?.roles.flatMap((r) => r.comparisons) ?? [])]
  )
)
mkdirSync(out, { recursive: true })
const sheets = [
  { href: 'team-dps.html', label: 'Team DPS' },
  { href: 'pull-priority.html', label: 'Pull priority' },
  { href: 'team-builder.html', label: 'Team builder' },
  ...(found ? [{ href: 'takeaways.html', label: 'Takeaways' }] : []),
]
const siblings = (href: string) => sheets.filter((s) => s.href !== href)
const written: [string, string][] = [
  [
    'team-dps.html',
    teamDpsReport(model, catalog, {
      ...basis,
      icons,
      comparisons,
      siblings: siblings('team-dps.html'),
    }),
  ],
  [
    'pull-priority.html',
    pullPriorityReport(comparisons, model, catalog, {
      ...basis,
      icons,
      siblings: siblings('pull-priority.html'),
    }),
  ],
  [
    'team-builder.html',
    builderReport(model, comparisons, catalog, {
      ...basis,
      icons,
      siblings: siblings('team-builder.html'),
    }),
  ],
]
if (found)
  written.push([
    'takeaways.html',
    takeawaysReport(found, catalog, {
      artifacts,
      icons,
      siblings: siblings('takeaways.html'),
    }),
  ])
for (const [name, html] of written) {
  writeFileSync(join(out, name), html)
  console.log(`${join(out, name)} (${Math.round(html.length / 1024)} KB)`)
}
console.log(
  `${model.runs.length} runs (database ${model.db}${character ? `, teams with ${character}` : ''}) → ${model.builds.filter((b) => b.rank).length} teams ranked`
)
