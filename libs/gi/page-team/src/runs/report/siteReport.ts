import {
  artifactDefIcon,
  characterAsset,
  weaponAsset,
} from '@genshin-optimizer/gi/assets'
import type {
  ArtifactSetKey,
  CharacterKey,
  GenderKey,
  WeaponKey,
} from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import type { StoredAgentRuns } from '@genshin-optimizer/gi/ui'
import type { i18n as I18n } from 'i18next'
import { withTeamRecord } from '../../agent/runHistory'
import { type ReportNames, reportCatalog } from './catalog'
import { type IconKind, iconKeys, type ReportIcons } from './icons'
import { teamReportModel } from './model'
import { pullPriorityReport } from './pullPriorityReport'
import { teamDpsReport } from './teamDpsReport'

const NAMESPACES = ['charNames_gen', 'weaponNames_gen', 'artifactNames_gen']

/** The English names (the sheets are in English), loaded when needed */
export async function englishNames(i18n: I18n): Promise<ReportNames> {
  await i18n.loadNamespaces(NAMESPACES)
  const t = i18n.getFixedT('en')
  const look = (ns: string) => (key: string) => {
    const id = `${ns}:${key}`
    if (!i18n.exists(id, { lng: 'en' })) return undefined
    const text = t(id)
    return typeof text === 'string' && text !== key ? text : undefined
  }
  return {
    character: look('charNames_gen'),
    weapon: look('weaponNames_gen'),
    set: look('artifactNames_gen'),
  }
}

/** Pictures are kept this many pixels wide: sharp at the sizes the sheets show them */
const ICON_SIZE = 96

/** A picture of the site's, made small and kept in the page (a data URL) */
async function iconUrl(src: string | undefined) {
  if (!src) return undefined
  try {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = ICON_SIZE
    canvas.height = ICON_SIZE
    const context = canvas.getContext('2d')
    if (!context || !image.naturalWidth || !image.naturalHeight)
      return undefined
    const scale = Math.min(
      ICON_SIZE / image.naturalWidth,
      ICON_SIZE / image.naturalHeight
    )
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    context.imageSmoothingQuality = 'high'
    context.drawImage(
      image,
      (ICON_SIZE - width) / 2,
      (ICON_SIZE - height) / 2,
      width,
      height
    )
    const webp = canvas.toDataURL('image/webp', 0.9)
    return webp.startsWith('data:image/webp')
      ? webp
      : canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

function assetOf(kind: IconKind, key: string, gender: GenderKey) {
  try {
    if (kind === 'character')
      return characterAsset(key as CharacterKey, 'icon', gender)
    if (kind === 'weapon') return weaponAsset(key as WeaponKey, true)
    return artifactDefIcon(key as ArtifactSetKey)
  } catch {
    return undefined
  }
}

async function siteIcons(
  keys: Record<IconKind, string[]>,
  gender: GenderKey
): Promise<ReportIcons> {
  const icons: ReportIcons = {}
  await Promise.all(
    (Object.entries(keys) as [IconKind, string[]][]).flatMap(([kind, list]) =>
      list.map(async (key) => {
        const url = await iconUrl(assetOf(kind, key, gender))
        if (url) icons[kind] = { ...icons[kind], [key]: url }
      })
    )
  )
  return icons
}

export type ReportKind = 'team' | 'pulls'

/**
 * A sheet of the Run history's runs (or Investment comparisons) of the database shown, as a page.
 * Runs kept before they recorded the rotation and Energy Recharge targets take them from their
 * team as it is now.
 */
export async function renderReport(
  kind: ReportKind,
  stored: StoredAgentRuns,
  database: ArtCharDatabase,
  names: ReportNames
) {
  const catalog = reportCatalog(names)
  const db = database.dbIndex
  const model = teamReportModel(
    stored.runs.map((run) => withTeamRecord(database, run)),
    { db, exportedAt: new Date().toISOString() }
  )
  const comparisons = (stored.comparisons ?? []).filter((c) => c.db === db)
  const icons = await siteIcons(
    iconKeys(model.runs, comparisons),
    database.gender
  )
  return kind === 'team'
    ? teamDpsReport(model, catalog, { icons, comparisons })
    : pullPriorityReport(comparisons, model, catalog, { icons })
}

export function downloadHtml(filename: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
