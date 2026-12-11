import {
  hasFreeConstellation,
  isLimitedFiveStar,
} from '@genshin-optimizer/engine/optimizers/kqm'
import {
  type CharacterKey,
  signatureWeapons,
} from '@genshin-optimizer/gi/consts'
import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import type { Build } from './model'
import {
  type Account,
  accountCost,
  buildTeam,
  comparedTeams,
  type PathTeam,
} from './path'

/**
 * The Team builder sheet's data: each line-up the house-standard runs measured, from its cheapest
 * copies, with every set of copies a run or an Investment comparison measured for it. The reader
 * picks a line-up and adds copies; the page reads the team's DPS, the next pulls and the best path
 * from these options.
 */

export interface BuilderOption {
  /** The copies it needs: `c:Key` a constellation, `w:Key` a signature refinement (absent: none) */
  needs: Record<string, number>
  /** Pulls in all, as the other sheets count a team */
  pulls: number
  dps: number
  /** A run chose its gear; otherwise an estimate played with the gear of the run it started from */
  measured: boolean
  /** An estimate's members whose Energy Recharge target its copies lower: [key, from, to] */
  energyLowered?: [string, number, number][]
}

export interface BuilderCopy {
  key: string
  /** Its signature weapon, when it has one */
  signature?: string
  /** Its first constellation costs nothing (a free constellation event's 5★) */
  free: boolean
}

export interface BuilderLineup {
  id: string
  /** Members, the one dealing the most damage in the cheapest team first */
  keys: string[]
  /** The members a reader can add copies to (limited 5★) */
  copies: BuilderCopy[]
  /** The index of its cheapest option (the most DPS among the cheapest) */
  base: number
  options: BuilderOption[]
}

/** (a key the game data does not know, from an imported file, is no limited 5★) */
function limited(key: string) {
  try {
    return isLimitedFiveStar(key as CharacterKey)
  } catch {
    return false
  }
}

function freeConstellation(key: string) {
  try {
    return hasFreeConstellation(key as CharacterKey)
  } catch {
    return false
  }
}

/** The copies an account holds, one text per account (no signature held: no entry) */
export const needsKey = (needs: Account | Record<string, number>) =>
  [...(needs instanceof Map ? needs : Object.entries(needs))]
    .filter(([unit, level]) => unit.startsWith('c:') || level > 0)
    .map(([unit, level]) => `${unit}=${level}`)
    .sort()
    .join(' ')

const lineupKey = (team: PathTeam) => [...team.keys].sort().join(' ')

const slug = (text: string) =>
  text
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()

const optionOf = (team: PathTeam, dps: number): BuilderOption => {
  const lowered = Object.entries(team.energyLowered ?? {}).flatMap(
    ([key, change]) => (change ? [[key, change[0], change[1]] as const] : [])
  )
  return {
    needs: Object.fromEntries(
      [...team.needs].filter(([unit, level]) => unit.startsWith('c:') || level)
    ),
    pulls: accountCost(team.needs),
    dps: Math.round(dps),
    measured: !!team.runId,
    ...(lowered.length
      ? {
          energyLowered: lowered.map(
            ([key, from, to]) => [key, from, to] as [string, number, number]
          ),
        }
      : {}),
  }
}

/**
 * The line-ups a reader can build on, the most DPS from their cheapest copies first. A run's DPS
 * stands for its copies; an estimate stands only where no run measured them, scaled by how far
 * the best run of its starting copies is above the run it started from (its gain is what it
 * measured), the one that adds the fewest copies first.
 */
export function builderLineups(
  model: {
    builds: readonly Build[]
    runs: readonly AgentRun[]
    db: number
    character?: string
    role?: string
  },
  comparisons: readonly AgentComparison[]
): BuilderLineup[] {
  const groups = new Map<
    string,
    { measured: PathTeam[]; estimated: PathTeam[] }
  >()
  const group = (team: PathTeam) => {
    const key = lineupKey(team)
    const found = groups.get(key) ?? { measured: [], estimated: [] }
    groups.set(key, found)
    return found
  }
  for (const build of model.builds)
    if (build.rank) {
      const team = buildTeam(build)
      if (!model.character || team.keys.includes(model.character))
        group(team).measured.push(team)
    }
  for (const team of comparedTeams(model, comparisons))
    group(team).estimated.push(team)

  const lineups: BuilderLineup[] = []
  for (const { measured, estimated } of groups.values()) {
    if (!measured.length) continue
    const options = new Map<string, { team: PathTeam; option: BuilderOption }>()
    for (const team of measured) {
      const key = needsKey(team.needs)
      const known = options.get(key)
      if (!known || team.dps > known.team.dps)
        options.set(key, { team, option: optionOf(team, team.dps) })
    }
    const measuredDps = (needs: Account) =>
      options.get(needsKey(needs))?.option.dps
    const copiesOf = (team: PathTeam) => team.copies?.length ?? 0
    for (const team of [...estimated].sort(
      (a, b) => copiesOf(a) - copiesOf(b) || b.dps - a.dps
    )) {
      const key = needsKey(team.needs)
      if (options.has(key)) continue
      const start = team.base?.needs.size
        ? measuredDps(team.base.needs)
        : undefined
      const scale = start && team.base?.dps ? start / team.base.dps : 1
      options.set(key, { team, option: optionOf(team, team.dps * scale) })
    }
    const all = [...options.values()]
    const cheapest = all
      .filter(({ option }) => option.measured)
      .sort(
        (a, b) => a.option.pulls - b.option.pulls || b.option.dps - a.option.dps
      )[0]
    const sorted = all
      .filter(({ option }) => option.pulls >= cheapest.option.pulls)
      .sort(
        (a, b) => a.option.pulls - b.option.pulls || b.option.dps - a.option.dps
      )
    const keys = cheapest.team.keys
    lineups.push({
      id: slug(keys.join(' ')),
      keys,
      copies: keys.filter(limited).map((key) => ({
        key,
        ...(signatureWeapons[key as CharacterKey]
          ? { signature: signatureWeapons[key as CharacterKey] }
          : {}),
        free: freeConstellation(key),
      })),
      base: sorted.indexOf(cheapest),
      options: sorted.map(({ option }) => option),
    })
  }
  return lineups.sort((a, b) => b.options[b.base].dps - a.options[a.base].dps)
}
