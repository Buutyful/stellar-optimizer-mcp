/**
 * The standard account's artifacts. Every set gets the same pieces (the base), so that team tests
 * compare kits, sets and weapons, not luck. Each piece is one the game can make, at the site's
 * Good tier (KQM Theorycrafting): 4 lines and 5 upgrades, 3 lines on stats its kit wants and 3 of
 * the upgrades on them (4 on the flower), the 4th line and the other upgrades on a stat the kit
 * does not use. A set of five has 31 of its 45 rolls on wanted stats; KQM Standards has about 28
 * (20 distributed and the fixed rolls of the stats used). Rolls are worth KQM's average values.
 */
import type {
  ArtifactRarity,
  ArtifactSetKey,
  ArtifactSlotKey,
  MainStatKey,
  SubstatKey,
} from '@genshin-optimizer/gi/consts'
import {
  allArtifactSetKeys,
  allArtifactSlotKeys,
  allElementWithPhyKeys,
} from '@genshin-optimizer/gi/consts'
import { coreStats, getArtSetStat } from '@genshin-optimizer/gi/stats'

export const STANDARD = {
  name: 'Good',
  /** The site's tier it follows (`KQM_TIERS.good`) */
  tier: 'good',
  /** A piece's rolls: 4 lines and its upgrades (5★ +20; 4★ +16) */
  pieceRolls: { 5: 9, 4: 7 },
  /** Lines on wanted stats */
  wantedLines: 3,
  /** Upgrades on wanted lines: the flower's, the other pieces' */
  wantedUps: { flower: 4, other: 3 },
} as const

/**
 * A family of pieces for one kind of character. A piece's wanted lines are the first 3 of `lines`
 * that are not its main stat; its wanted upgrades go on `ups` in order (a stat that is not one of
 * its lines: the first of `lines` that is). The 4th line and the other upgrades go on `junk` (its
 * second stat where the first is the main stat).
 */
export interface Kit {
  key: string
  lines: readonly SubstatKey[]
  ups: readonly SubstatKey[]
  junk: readonly [SubstatKey, SubstatKey]
  sands: readonly MainStatKey[]
  goblet: readonly MainStatKey[]
  circlet: readonly MainStatKey[]
}

const elements = allElementWithPhyKeys.map((e) => `${e}_dmg_` as MainStatKey)

/** A crit kit's two leanings: the upgrades on CRIT Rate first, or on CRIT DMG first */
const critUps = (stat: SubstatKey): Record<'cr' | 'cd', SubstatKey[]> => ({
  cr: ['critRate_', 'critRate_', 'critDMG_', stat],
  cd: ['critDMG_', 'critDMG_', 'critRate_', stat],
})

function critKits(
  name: string,
  stat: SubstatKey,
  fourth: SubstatKey,
  junk: readonly [SubstatKey, SubstatKey],
  sands: readonly MainStatKey[],
  goblet: MainStatKey
): Kit[] {
  const ups = critUps(stat)
  return (['cr', 'cd'] as const).map((v) => ({
    key: `crit${name}/${v}`,
    lines: ['critRate_', 'critDMG_', stat, fourth],
    ups: ups[v],
    junk,
    sands,
    goblet: [goblet, ...elements],
    circlet: ['critRate_', 'critDMG_', stat as MainStatKey],
  }))
}

const notDef = ['def', 'def_'] as const

/**
 * Crit with Energy Recharge, whatever the damage scales with: the ER line in place of that stat's
 * (a roll for a roll), the upgrades on crit as the crit kits' (`cr`, `cd`); or the upgrades on
 * Energy Recharge (`er`), for a high minimum. Not on circlets (a crit circlet's third line would
 * be the scaling stat's).
 */
const critErKits: Kit[] = (
  [
    ['cr', ['critRate_', 'critRate_', 'critDMG_', 'critDMG_']],
    ['cd', ['critDMG_', 'critDMG_', 'critRate_', 'critRate_']],
    ['mid', ['enerRech_', 'critRate_', 'critDMG_', 'enerRech_']],
    ['er', ['enerRech_', 'enerRech_', 'enerRech_', 'critDMG_']],
  ] as const
).map(([v, ups]) => ({
  key: `critER/${v}`,
  lines: ['critRate_', 'critDMG_', 'enerRech_', 'atk_'],
  ups,
  junk: notDef,
  sands: ['atk_', 'hp_', 'def_', 'eleMas'],
  goblet: elements,
  circlet: [],
}))

/**
 * Utility kits: Energy Recharge with the stat a support's buffs, heals or shields scale with, the
 * upgrades on Energy Recharge (`er`) or on that stat (`stat`)
 */
function utilityKits(
  name: string,
  stat: SubstatKey,
  third: SubstatKey,
  junk: readonly [SubstatKey, SubstatKey],
  circlet: readonly MainStatKey[]
): Kit[] {
  return (
    [
      ['er', ['enerRech_', 'enerRech_', 'enerRech_', stat]],
      ['stat', [stat, stat, stat, 'enerRech_']],
    ] as const
  ).map(([v, ups]) => ({
    key: `er${name}/${v}`,
    lines: ['enerRech_', stat, third, 'critRate_'],
    ups,
    junk,
    sands: [stat as MainStatKey, 'enerRech_'],
    goblet: [stat as MainStatKey],
    circlet,
  }))
}

const notHp = ['hp', 'hp_'] as const

/**
 * The kits. Crit kits for each stat a character's damage scales with, leaning on CRIT Rate or
 * CRIT DMG (the optimizer mixes them to the ratio a character needs); crit with Energy Recharge
 * for damage dealers that need it; utility kits for supports.
 */
export const KITS: readonly Kit[] = [
  ...critKits(
    'ATK',
    'atk_',
    'atk',
    notDef,
    ['atk_', 'enerRech_', 'eleMas'],
    'atk_'
  ),
  ...critKits('HP', 'hp_', 'hp', notDef, ['hp_', 'enerRech_', 'eleMas'], 'hp_'),
  ...critKits('DEF', 'def_', 'def', notHp, ['def_', 'enerRech_'], 'def_'),
  ...critKits(
    'EM',
    'eleMas',
    'atk_',
    notDef,
    ['eleMas', 'atk_', 'enerRech_'],
    'eleMas'
  ),
  ...critErKits,
  ...utilityKits('ATK', 'atk_', 'atk', notDef, ['atk_']),
  ...utilityKits('HP', 'hp_', 'hp', notDef, ['hp_', 'heal_']),
  ...utilityKits('DEF', 'def_', 'def', notHp, ['def_']),
  ...utilityKits('EM', 'eleMas', 'atk_', notDef, ['eleMas']),
]

/** A piece of the base: its slot, main stat and rolls per substat (4 lines) */
export interface BasePiece {
  slotKey: ArtifactSlotKey
  mainStatKey: MainStatKey
  /** Rolls per substat, its lines in order (wanted lines first, the junk line last) */
  rolls: [SubstatKey, number][]
  /** Wanted rolls (lines and upgrades) */
  wanted: number
  /** The kits it serves */
  kits: string[]
}

const slotMains = (kit: Kit, slot: ArtifactSlotKey): readonly MainStatKey[] =>
  slot === 'flower' ? ['hp'] : slot === 'plume' ? ['atk'] : kit[slot]

/** A kit's piece for a slot and main stat, at a rarity */
export function kitPiece(
  kit: Kit,
  slotKey: ArtifactSlotKey,
  mainStatKey: MainStatKey,
  rarity: 4 | 5 = 5
): BasePiece {
  const lines = kit.lines.filter((k) => k !== mainStatKey).slice(0, 3)
  const junk = kit.junk.find((k) => k !== mainStatKey && !lines.includes(k))
  if (lines.length < 3 || !junk)
    throw new Error(`${kit.key}: no lines for ${slotKey} ${mainStatKey}`)
  const ups = STANDARD.pieceRolls[rarity] - 4
  const wantedUps = Math.min(
    ups,
    slotKey === 'flower' ? STANDARD.wantedUps.flower : STANDARD.wantedUps.other
  )
  const count = new Map<SubstatKey, number>(lines.map((k) => [k, 1]))
  for (const target of kit.ups.slice(0, wantedUps)) {
    const on = lines.includes(target)
      ? target
      : kit.lines.find((k) => lines.includes(k))!
    count.set(on, count.get(on)! + 1)
  }
  return {
    slotKey,
    mainStatKey,
    rolls: [
      ...lines.map((k): [SubstatKey, number] => [k, count.get(k)!]),
      [junk, 1 + ups - wantedUps],
    ],
    wanted: 3 + wantedUps,
    kits: [kit.key],
  }
}

const pieceId = (p: BasePiece) =>
  `${p.slotKey}|${p.mainStatKey}|${[...p.rolls]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${k}${n}`)
    .join(',')}`

/**
 * The base: every kit's piece for each slot and main stat it has, the same piece once (with every
 * kit it serves). `slots`: only these slots.
 */
export function basePieces(
  rarity: 4 | 5 = 5,
  slots: readonly ArtifactSlotKey[] = allArtifactSlotKeys,
  kits: readonly Kit[] = KITS
): BasePiece[] {
  const pieces = new Map<string, BasePiece>()
  for (const slot of slots)
    for (const kit of kits)
      for (const main of slotMains(kit, slot)) {
        const piece = kitPiece(kit, slot, main, rarity)
        const id = pieceId(piece)
        const seen = pieces.get(id)
        if (seen) seen.kits.push(kit.key)
        else pieces.set(id, piece)
      }
  return [...pieces.values()]
}

/**
 * A substat's value for `n` rolls, as the game rolls it (the 4 roll sizes, 70% to 100%): pairs of
 * the middle two, whose average is KQM's roll value, and with an odd count one middle roll, the
 * upper one when `upper` (so that a piece's odd lines alternate). In fractions for percent stats.
 */
export function rollsValue(
  key: SubstatKey,
  n: number,
  rarity: 4 | 5,
  upper: boolean
): number {
  const [, low, high] = coreStats.art.sub[rarity][key]
  return Math.floor(n / 2) * (low + high) + (n % 2 ? (upper ? high : low) : 0)
}

const percent = (key: SubstatKey) => key.endsWith('_')

/** A value as the game shows it and GOOD stores it (percent stats at 0.1, the others whole) */
export const shownValue = (key: SubstatKey, value: number) =>
  percent(key) ? Math.round(value * 1000) / 10 : Math.round(value)

/** A GOOD artifact */
export interface GoodArtifact {
  setKey: ArtifactSetKey
  slotKey: ArtifactSlotKey
  level: number
  rarity: ArtifactRarity
  mainStatKey: MainStatKey
  location: ''
  lock: boolean
  substats: { key: SubstatKey; value: number }[]
  totalRolls: number
}

/**
 * A piece's substat values (fractions for percent stats): its lines with an odd number of rolls
 * alternate the upper and lower middle roll, the first one upper on the flower, sands and circlet
 * and lower on the plume and goblet, so that a set of five averages out
 */
export function pieceSubstats(
  piece: BasePiece,
  rarity: 4 | 5 = 5
): [SubstatKey, number][] {
  let odd = allArtifactSlotKeys.indexOf(piece.slotKey)
  return piece.rolls.map(([key, n]) => [
    key,
    rollsValue(key, n, rarity, n % 2 === 1 && odd++ % 2 === 0),
  ])
}

/** A base piece as an artifact of a set, locked and unequipped */
export function artifactOf(
  piece: BasePiece,
  setKey: ArtifactSetKey,
  rarity: 4 | 5 = 5
): GoodArtifact {
  return {
    setKey,
    slotKey: piece.slotKey,
    level: rarity === 5 ? 20 : 16,
    rarity,
    mainStatKey: piece.mainStatKey,
    location: '',
    lock: true,
    substats: pieceSubstats(piece, rarity).map(([key, value]) => ({
      key,
      value: shownValue(key, value),
    })),
    totalRolls: STANDARD.pieceRolls[rarity],
  }
}

/** The 5★ sets, and the 4★ sets supports still wear */
export const FIVE_STAR_SETS = allArtifactSetKeys.filter((k) =>
  getArtSetStat(k).rarities.includes(5)
)
export const FOUR_STAR_SETS: readonly ArtifactSetKey[] = [
  'Instructor',
  'TheExile',
]

/**
 * The set that holds every goblet. A set's 4-piece bonus needs 4 of the 5 pieces, so the goblet
 * can always be a build's 5th piece: the other sets need no goblets (a build with 2 + 2 takes
 * its goblet here too). Its own 2-piece bonus (Pyro RES) helps no damage.
 */
export const GOBLET_SET: ArtifactSetKey = 'Lavawalker'

export interface AccountOptions {
  sets?: readonly ArtifactSetKey[]
  fourStarSets?: readonly ArtifactSetKey[]
  /** Copies of each set piece (two members of a team can wear the same set and kit) */
  copies?: number
  /** Copies of each goblet (every member takes one) */
  gobletCopies?: number
  gobletSet?: ArtifactSetKey
}

/** The standard account's artifacts */
export function standardArtifacts({
  sets = FIVE_STAR_SETS,
  fourStarSets = FOUR_STAR_SETS,
  copies = 2,
  gobletCopies = 4,
  gobletSet = GOBLET_SET,
}: AccountOptions = {}): GoodArtifact[] {
  const setSlots = allArtifactSlotKeys.filter((s) => s !== 'goblet')
  const out: GoodArtifact[] = []
  const add = (
    pieces: BasePiece[],
    setKey: ArtifactSetKey,
    rarity: 4 | 5,
    n: number
  ) => {
    for (const piece of pieces)
      for (let i = 0; i < n; i++) out.push(artifactOf(piece, setKey, rarity))
  }
  const five = basePieces(5, setSlots)
  const four = basePieces(4, setSlots)
  for (const setKey of sets) add(five, setKey, 5, copies)
  for (const setKey of fourStarSets) add(four, setKey, 4, copies)
  add(basePieces(5, ['goblet']), gobletSet, 5, gobletCopies)
  return out
}
