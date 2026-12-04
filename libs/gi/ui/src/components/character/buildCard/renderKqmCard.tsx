import { characterAsset } from '@genshin-optimizer/gi/assets'
import { charIllustration, charSplash } from '@genshin-optimizer/gi/char-cards'
import type { CharacterKey, GenderKey } from '@genshin-optimizer/gi/consts'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { cardElementColor } from './buildCardData'
import {
  paintPage,
  SHEET_W,
  type SheetImages,
  sheetKit,
  sheetTitle,
} from './kqmSheetKit'
import {
  columns,
  matrix,
  roster,
  type SheetLayout,
  scoreboard,
} from './kqmSheetLayouts'
import { banner, bento, hero } from './kqmSheetLayouts2'
import {
  type KqmSheetLayout,
  type KqmSheetThemeId,
  kqmSheetTheme,
} from './kqmSheetThemes'
import { offscreen } from './renderBuildCard'
import { betaMark, loadImage, loadShareFont, page } from './shareStyle'

/** A member on the KQM sheet */
export type KqmCardMember = {
  name: string
  constellation: number
  /** its level, when below the cap */
  level?: number
  elementColor: string
  /** its element ("cryo"): its cells' tints */
  element: string
  /** its face icon */
  face: string
  /** its splash art (the banner and hero layouts) */
  splash?: string
  /** its weapon: name, refinement, icon */
  weapon: { name: string; refinement: number; icon?: string }
  /** its set bonuses: name and icon (two for 2+2) */
  sets: { name: string; icon?: string }[]
  /** its damage per rotation, formatted */
  damage: string
  /** its share of the team's damage, 0…1 */
  share: number
  /** its time on the field per rotation ("13.2s"), when known */
  field?: string
  /** its Energy Recharge ("111%") */
  er: string
}

/** Everything the KQM sheet shows, as plain text and image URLs */
export type KqmCardData = {
  name: string
  members: KqmCardMember[]
  /** the team's damage per rotation, and per second when the rotation's length is known */
  total: string
  dps?: string
  /** "20.6s rotation" */
  seconds?: string
  /** the rotation's length alone ("20.6s"), for a figure */
  length?: string
  /** the written rotation, its members' turns apart */
  rotation?: string[]
  /** the enemy, in one line (`enemyDetails`) */
  enemy?: string
  notes: string
  /** it shows unreleased content: this name ("7.3 beta v5") over the whole sheet; absent: none */
  beta?: string
  labels: {
    team: string
    damage: string
    dist: string
    field: string
    er: string
    total: string
    dpr: string
    dps: string
    rotation: string
    enemy?: string
    notes: string
    siteName: string
    member?: string
    weapon?: string
    sets?: string
    teamDps?: string
    perRotation?: string
  }
}

/** A member's face, splash and color for the share pictures */
export function kqmCardFace(characterKey: CharacterKey, gender: GenderKey) {
  const element = getCharEle(characterKey)
  return {
    element,
    elementColor: GAME_ELEMENT[element] ?? cardElementColor(element),
    face: characterAsset(characterKey, 'icon', gender) ?? '',
    splash:
      charSplash(characterKey, gender) ?? charIllustration(characterKey) ?? '',
  }
}

export const KQM_CARD_WIDTH = SHEET_W
/** The usual height (for placeholders) */
export const KQM_CARD_HEIGHT = 600

/**
 * The elements' hues as the game shows them (its element symbols), for the share pictures: their
 * faces' rings, bars and cells
 */
export const GAME_ELEMENT: Record<string, string> = {
  pyro: '#ef7938',
  hydro: '#4cc2f1',
  cryo: '#9fd6e3',
  electro: '#af8ec1',
  anemo: '#74c2a8',
  geo: '#fab632',
  dendro: '#a5c83b',
  physical: '#a8aab3',
}
/** A member's cells: the game's hue lightened (the portrait more, its rows less) */
export const kqmCardTones = (m: { element: string; elementColor: string }) => {
  const hue = GAME_ELEMENT[m.element] ?? m.elementColor
  return { portrait: pastel(hue, 0.34), row: pastel(hue, 0.16) }
}

/** A color, as a pale cell (an element without its own tones) */
function pastel(hex: string, amount = 0.2) {
  const v = Number.parseInt(hex.slice(1, 7), 16)
  const mix = (c: number) => Math.round(255 - (255 - c) * amount)
  return `rgb(${mix((v >> 16) & 255)}, ${mix((v >> 8) & 255)}, ${mix(v & 255)})`
}

const LAYOUTS: Record<KqmSheetLayout, SheetLayout> = {
  columns,
  roster,
  matrix,
  scoreboard,
  hero,
  bento,
  banner,
}

/**
 * A KQM result as a theorycrafting sheet to share, in one of the sheet's themes (its palette and
 * layout, `kqmSheetThemes`): the members with their weapon and sets, each one's damage per
 * rotation, share, field time and Energy Recharge, the team's damage per rotation and per second;
 * under it all the rotation, the enemy and the notes.
 */
export async function renderKqmCard(
  data: KqmCardData,
  themeId: KqmSheetThemeId = 'paper',
  scale = 2
): Promise<HTMLCanvasElement> {
  const theme = kqmSheetTheme(themeId)
  const layout = LAYOUTS[theme.layout]
  const art = theme.layout === 'banner' || theme.layout === 'hero'
  const [faces, weapons, sets, splashes, mark] = await Promise.all([
    Promise.all(data.members.map((m) => loadImage(m.face))),
    Promise.all(data.members.map((m) => loadImage(m.weapon.icon ?? ''))),
    Promise.all(
      data.members.map((m) =>
        Promise.all(m.sets.map((set) => loadImage(set.icon ?? '')))
      )
    ),
    Promise.all(
      data.members.map((m) => loadImage(art ? (m.splash ?? '') : ''))
    ),
    loadImage('/favicon.svg'),
    loadShareFont(),
  ])
  await document.fonts?.ready
  const img: SheetImages = { faces, weapons, sets, splashes, mark }
  const members = data.members.map((m) => ({
    ...m,
    hue: GAME_ELEMENT[m.element] ?? m.elementColor,
  }))
  const model = {
    data,
    members,
    field: members.some((m) => m.field),
    largest: Math.max(0.0001, ...members.map((m) => m.share)),
  }
  // (its height first: measured with the same type the picture uses)
  const scratch = offscreen(8, 8).getContext('2d')
  if (!scratch) throw new Error('Canvas is not supported')
  const H = Math.ceil(layout.height(sheetKit(scratch, theme), model))
  const { canvas, ctx } = page(SHEET_W, H, scale)
  paintPage(ctx, theme, SHEET_W, H)
  const k = sheetKit(ctx, theme)
  sheetTitle(k, data.name, data.labels.siteName, mark)
  layout.draw(k, model, img)
  if (data.beta) betaMark(ctx, SHEET_W, H, data.beta)
  return canvas
}
