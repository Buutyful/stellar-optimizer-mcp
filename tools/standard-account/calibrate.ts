/**
 * How the standard account's pieces compare with KQM Standards and the site's tiers: for kinds of
 * character (simple damage formulas with their usual main stats, some with an Energy Recharge
 * minimum), the best build the base makes against the best KQMS, Good and Great builds.
 */
import type {
  ArtifactSlotKey,
  MainStatKey,
  SubstatKey,
} from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import {
  type KqmMains,
  type KqmMainValues,
  type KqmProblem,
  type KqmStandard,
  placeRolls,
} from '@genshin-optimizer/gi/solver'
import { getMainStatValue } from '@genshin-optimizer/gi/util'
import { type BasePiece, basePieces, pieceSubstats } from './standard'

type Stats = Record<string, number>
type PlacedRolls = ReturnType<typeof placeRolls>

export interface Archetype {
  name: string
  /** Damage (or what a support's buff scales with) from the build's stats */
  damage: (s: Stats) => number
  /** The least Energy Recharge (1 = 100%) */
  er?: number
  sands: readonly MainStatKey[]
  goblet: readonly MainStatKey[]
  circlet: readonly MainStatKey[]
}

const crit = (s: Stats, cr: number, cd: number) =>
  1 + Math.min(1, cr + (s['critRate_'] ?? 0)) * (cd + (s['critDMG_'] ?? 0))
const atk = (s: Stats, base: number, pct = 0) =>
  base * (1 + pct + (s['atk_'] ?? 0)) + (s['atk'] ?? 0)
const hp = (s: Stats, base: number, pct = 0) =>
  base * (1 + pct + (s['hp_'] ?? 0)) + (s['hp'] ?? 0)
const def = (s: Stats, base: number, pct = 0) =>
  base * (1 + pct + (s['def_'] ?? 0)) + (s['def'] ?? 0)
const em = (s: Stats) => s['eleMas'] ?? 0
/** Aggravate's flat damage at level 90, its EM bonus */
const aggravate = (s: Stats) =>
  1.15 * 1446.85 * (1 + (5 * em(s)) / (em(s) + 1200))
/** A reaction that crits (Lunar), its EM bonus */
const critReaction = (s: Stats) => 1 + (6 * em(s)) / (em(s) + 2000)
/** A transformative reaction's EM bonus */
const transformative = (s: Stats) => 1 + (16 * em(s)) / (em(s) + 2000)

const pyro: MainStatKey[] = ['pyro_dmg_']
const dps = (stat: MainStatKey) => ({
  sands: [stat, 'enerRech_', 'eleMas'] as MainStatKey[],
  goblet: pyro,
  circlet: ['critRate_', 'critDMG_', stat] as MainStatKey[],
})

/**
 * Base stats at level 90 with a 5★ weapon (ATK 950 with the weapon's 608), the crit a kit and
 * weapon give before artifacts (5%/50% and the ascension or weapon stat)
 */
export const ARCHETYPES: readonly Archetype[] = [
  {
    name: 'ATK carry, CRIT Rate weapon',
    damage: (s) => atk(s, 950) * crit(s, 0.381, 0.884),
    ...dps('atk_'),
  },
  {
    name: 'ATK carry, CRIT DMG weapon',
    damage: (s) => atk(s, 950) * crit(s, 0.242, 1.162),
    ...dps('atk_'),
  },
  {
    name: 'ATK carry, ATK% weapon',
    damage: (s) => atk(s, 950, 0.496) * crit(s, 0.242, 0.5),
    ...dps('atk_'),
  },
  {
    name: 'ATK carry, 140% ER',
    damage: (s) => atk(s, 950) * crit(s, 0.381, 0.884),
    er: 1.4,
    ...dps('atk_'),
  },
  {
    name: 'ATK carry, 180% ER',
    damage: (s) => atk(s, 950) * crit(s, 0.381, 0.884),
    er: 1.8,
    ...dps('atk_'),
  },
  {
    name: 'ATK carry, 220% ER',
    damage: (s) => atk(s, 950) * crit(s, 0.381, 0.884),
    er: 2.2,
    ...dps('atk_'),
  },
  {
    name: 'HP carry, CRIT DMG weapon',
    damage: (s) => hp(s, 15500) * crit(s, 0.05, 1.266),
    ...dps('hp_'),
  },
  {
    name: 'HP carry, CRIT Rate weapon',
    damage: (s) => hp(s, 15500) * crit(s, 0.381, 0.884),
    ...dps('hp_'),
  },
  {
    name: 'HP carry, CRIT Rate weapon, 160% ER',
    damage: (s) => hp(s, 15500) * crit(s, 0.381, 0.884),
    er: 1.6,
    ...dps('hp_'),
  },
  {
    name: 'DEF carry, CRIT Rate weapon',
    damage: (s) => def(s, 960) * crit(s, 0.381, 0.884),
    ...dps('def_'),
  },
  {
    name: 'Aggravate carry (crit, ATK, EM)',
    damage: (s) => (2 * atk(s, 950) + aggravate(s)) * crit(s, 0.242, 0.884),
    ...dps('atk_'),
    sands: ['atk_', 'eleMas', 'enerRech_'],
    circlet: ['critRate_', 'critDMG_', 'eleMas'],
  },
  {
    name: 'EM crit carry (reactions that crit), CRIT DMG weapon',
    damage: (s) => critReaction(s) * crit(s, 0.242, 1.162),
    sands: ['eleMas', 'enerRech_'],
    goblet: ['eleMas', 'pyro_dmg_'],
    circlet: ['critRate_', 'critDMG_', 'eleMas'],
  },
  {
    name: 'Reaction driver (EM only), 160% ER',
    damage: transformative,
    er: 1.6,
    sands: ['eleMas', 'enerRech_'],
    goblet: ['eleMas'],
    circlet: ['eleMas'],
  },
  {
    name: 'HP support, 200% ER',
    damage: (s) => hp(s, 15000),
    er: 2.0,
    sands: ['hp_', 'enerRech_'],
    goblet: ['hp_'],
    circlet: ['hp_'],
  },
  {
    name: 'HP support, 230% ER',
    damage: (s) => hp(s, 15000),
    er: 2.3,
    sands: ['hp_', 'enerRech_'],
    goblet: ['hp_'],
    circlet: ['hp_'],
  },
  {
    name: 'ATK support, 200% ER',
    damage: (s) => atk(s, 950),
    er: 2.0,
    sands: ['atk_', 'enerRech_'],
    goblet: ['atk_'],
    circlet: ['atk_'],
  },
  {
    name: 'DEF support, 160% ER',
    damage: (s) => def(s, 960),
    er: 1.6,
    sands: ['def_', 'enerRech_'],
    goblet: ['def_'],
    circlet: ['def_'],
  },
]

const COLUMNS = [
  'hp',
  'hp_',
  'atk',
  'atk_',
  'def',
  'def_',
  'eleMas',
  'enerRech_',
  'critRate_',
  'critDMG_',
] as const

/** The stats an archetype reads: its damage changes with them, or its Energy Recharge minimum */
export function readsOf(a: Archetype): SubstatKey[] {
  const at = a.damage({})
  return COLUMNS.filter(
    (k) => (k === 'enerRech_' && a.er) || a.damage({ [k]: 0.01 }) !== at
  )
}

/**
 * An archetype as the KQM tier search takes it: only the stats it reads (a tier's random lines go
 * on the others)
 */
function problemOf(a: Archetype, standard: KqmStandard): KqmProblem {
  const columns: string[] = readsOf(a)
  const out = new Float64Array(a.er ? 2 : 1)
  const statsOf = (v: Stats) => new Float64Array(columns.map((k) => v[k] ?? 0))
  const valuesAt = (V: Float64Array) => {
    const s: Stats = {}
    columns.forEach((k, j) => {
      s[k] = V[j]
    })
    out[0] = a.damage(s)
    if (a.er) out[1] = 1 + (s['enerRech_'] ?? 0)
    return out
  }
  const values = (v: Stats) => valuesAt(statsOf(v))
  return {
    run: (v) => {
      const o = values(v)
      return { total: o[0], cons: Array.from(o.subarray(1)) }
    },
    values,
    valuesAt,
    columns,
    columnOf: (k) => columns.indexOf(k),
    statsOf,
    nTerms: 1,
    mins: a.er ? [a.er] : [],
    scales: new Set(columns),
    standard,
  }
}

const mainValues: KqmMainValues = {}
const mainValue = (k: MainStatKey) =>
  (mainValues[k] ??= getMainStatValue(k, 5, 20))

function* mainCombos(a: Archetype): Generator<KqmMains> {
  for (const sands of a.sands)
    for (const goblet of a.goblet)
      for (const circlet of a.circlet) yield { sands, goblet, circlet }
}

/**
 * The best build of a standard (KQMS or a tier), over the archetype's main stats (none that meets
 * its Energy Recharge: -Infinity)
 */
export function bestOfStandard(a: Archetype, standard: KqmStandard) {
  const problem = problemOf(a, standard)
  let best: PlacedRolls | undefined
  for (const mains of mainCombos(a)) {
    for (const k of [
      mains.sands,
      mains.goblet,
      mains.circlet,
      'hp',
      'atk',
    ] as const)
      mainValue(k)
    const placed = placeRolls(problem, {}, mains, mainValues, true, true)
    if (
      placed.score.deficit <= 1e-9 &&
      placed.score.total > (best?.score.total ?? Number.NEGATIVE_INFINITY)
    )
      best = placed
  }
  return best
}

const pieceStats = (p: BasePiece): Stats => {
  const s: Stats = { [p.mainStatKey]: mainValue(p.mainStatKey) }
  for (const [k, v] of pieceSubstats(p)) s[k] = (s[k] ?? 0) + v
  return s
}

/** The best build the base makes for an archetype (its main stats), and that build */
export function bestOfBase(a: Archetype, pieces = basePieces(5)) {
  const allowed: Record<ArtifactSlotKey, readonly MainStatKey[]> = {
    flower: ['hp'],
    plume: ['atk'],
    sands: a.sands,
    goblet: a.goblet,
    circlet: a.circlet,
  }
  const slots = allArtifactSlotKeys.map((slot) =>
    pieces
      .filter(
        (p) => p.slotKey === slot && allowed[slot].includes(p.mainStatKey)
      )
      .map((p) => ({ piece: p, stats: pieceStats(p) }))
  )
  let best = Number.NEGATIVE_INFINITY
  let build: BasePiece[] = []
  const sum: Stats = {}
  const chosen: BasePiece[] = []
  const walk = (i: number) => {
    if (i === slots.length) {
      if (a.er && 1 + (sum['enerRech_'] ?? 0) < a.er - 1e-9) return
      const d = a.damage(sum)
      if (d > best) {
        best = d
        build = [...chosen]
      }
      return
    }
    for (const { piece, stats } of slots[i]) {
      for (const k in stats) sum[k] = (sum[k] ?? 0) + stats[k]
      chosen.push(piece)
      walk(i + 1)
      chosen.pop()
      for (const k in stats) sum[k] -= stats[k]
    }
  }
  walk(0)
  return { best, build }
}

export interface Calibration {
  name: string
  /** The best damage of each standard, -Infinity where none meets the Energy Recharge */
  kqms: number
  good: number
  great: number
  base: number
  /** The base's best build */
  build: BasePiece[]
  /** The Good tier's best build */
  goodBuild: PlacedRolls | undefined
}

const totalOf = (p?: PlacedRolls) => p?.score.total ?? Number.NEGATIVE_INFINITY

export function calibrate(
  archetypes = ARCHETYPES,
  pieces = basePieces(5)
): Calibration[] {
  return archetypes.map((a) => {
    const { best, build } = bestOfBase(a, pieces)
    const goodBuild = bestOfStandard(a, 'good')
    return {
      name: a.name,
      kqms: totalOf(bestOfStandard(a, 'kqms')),
      good: totalOf(goodBuild),
      great: totalOf(bestOfStandard(a, 'great')),
      base: best,
      build,
      goodBuild,
    }
  })
}
