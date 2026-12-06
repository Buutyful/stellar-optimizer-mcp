/**
 * Renders TheSheetMan's Team DPS and Pull priority sheets from an exported Run history
 * (Run history page › Export JSON):
 *
 *   npx vite-node --config tools/report/vite.config.mts tools/report/render.ts -- \
 *     stellar-run-history-2026-12-06.json --out reports [--db 1] [--character Anastasya] [--account "…"]
 *
 * Names come from the English localization files and pictures from the site's game assets; the
 * Run history page's sheet buttons render the same pages from the site's own data.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type IconKind,
  iconKeys,
  pullPriorityReport,
  type ReportIcons,
  reportCatalog,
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
const account = option('--account')
const character = option('--character')
const file = args[0]
if (!file) {
  console.error(
    'Usage: render.ts <stellar-run-history.json> [--out dir] [--db n] [--character key] [--account text]'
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
})
const comparisons = (stored.comparisons ?? []).filter(
  (comparison) => comparison.db === model.db
)
const icons = loadIcons(iconKeys(model.runs, comparisons))
mkdirSync(out, { recursive: true })
const written = [
  [
    'team-dps.html',
    teamDpsReport(model, catalog, {
      account,
      icons,
      siblings: [{ href: 'pull-priority.html', label: 'Pull priority' }],
    }),
  ],
  [
    'pull-priority.html',
    pullPriorityReport(comparisons, model, catalog, {
      account,
      icons,
      siblings: [{ href: 'team-dps.html', label: 'Team DPS' }],
    }),
  ],
] as const
for (const [name, html] of written) {
  writeFileSync(join(out, name), html)
  console.log(`${join(out, name)} (${Math.round(html.length / 1024)} KB)`)
}
console.log(
  `${model.runs.length} runs (database ${model.db}${character ? `, teams with ${character}` : ''}) → ${model.builds.filter((b) => b.rank).length} teams ranked`
)
