import type { TeamOptShortfall } from '@genshin-optimizer/engine/optimizers/team'
import {
  teamCalculatorTargets,
  teamOptCurrentWeapons,
  teamOptMembers,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { initTeamOpt } from '@genshin-optimizer/gi/db'
import { manualMinimums } from './teamOptions'
import { round } from './teamOptResult'

export type Shortfalls = Partial<Record<CharacterKey, TeamOptShortfall[]>>

const ER = 'enerRech_'
/** (a stat key ending in "_" is a percentage: its value is a fraction) */
const isPercent = (stat: string) => stat.endsWith('_')

/** The minimums no build met, readable: what each needs and what the best build reaches */
export function unmetSummary(shortfalls: Shortfalls) {
  return Object.fromEntries(
    Object.entries(shortfalls).map(([key, list]) => [
      key,
      (list ?? []).map(({ path, value, min }) => {
        const stat = path.at(-1) ?? path.join('.')
        const scale = isPercent(stat) ? 100 : 1
        return {
          stat,
          needs: round(min * scale, 1),
          reaches: round(value * scale, 1),
          ...(isPercent(stat) ? { unit: '%' } : {}),
        }
      }),
    ])
  )
}

/** The members' minimum Energy Recharge now (percent): their own, or the calculator's with the weapons they hold */
function minimumsNow(database: ArtCharDatabase, teamId: string) {
  const teamOpt = database.teams.get(teamId)?.teamOpt ?? initTeamOpt()
  if (teamOpt.energySource === 'manual') return manualMinimums(database, teamId)
  const members = teamOptMembers(database, teamId)
  return (
    teamCalculatorTargets(
      members.map((m) => m.characterKey),
      teamOptCurrentWeapons(database, members),
      teamOpt
    ) ?? {}
  )
}

/**
 * What to run instead when no build meets the Energy Recharge minimums: each such member's
 * minimum lowered to the most a build reached, the others' kept, as a team_options call
 */
export function reachableAlternative(
  database: ArtCharDatabase,
  teamId: string,
  shortfalls: Shortfalls
) {
  const reachable: Partial<Record<CharacterKey, number>> = {}
  const byHand: string[] = []
  for (const [key, list] of Object.entries(shortfalls) as [
    CharacterKey,
    TeamOptShortfall[] | undefined,
  ][])
    for (const { path, value } of list ?? []) {
      // (down to a tenth of a percent: the reached value itself, not past it)
      if (path.at(-1) === ER)
        reachable[key] = Math.floor(value * 1000 + 1e-6) / 10
      else byHand.push(`${key} ${path.at(-1) ?? path.join('.')}`)
    }
  const alsoByHand = byHand.length
    ? {
        alsoUnmet: `${byHand.join(', ')}: minimums set by hand in the members' Optimize tabs, which only the user can change on the page`,
      }
    : {}
  if (!Object.keys(reachable).length)
    return {
      note: 'No Energy Recharge minimum is unmet, so there is nothing to lower here',
      ...alsoByHand,
    }
  const auto = database.teams.get(teamId)?.teamOpt?.energySource !== 'manual'
  const minEnergyRecharge = Object.fromEntries(
    Object.entries({ ...minimumsNow(database, teamId), ...reachable }).map(
      ([key, value]) => [key, round(value ?? 100, 1)]
    )
  )
  return {
    reachableEnergyRecharge: reachable,
    meaning:
      'The most Energy Recharge the run found for each member with the pieces and weapons it may use. A minimum lowered to it lets the run find a team; that member may then Burst late in the rotation.',
    teamOptions: { teamId, energy: 'manual', minEnergyRecharge },
    next: 'Call team_options with teamOptions, then run_team_optimize (or run_team_optimize with onUnreachable "relax" does both). Other ways: allow the member an energy weapon or a Favonius (memberWeapons), drop a requireSet, or write a rotation where it Bursts less often.',
    ...(auto
      ? {
          energyNote:
            'Energy is automatic now: manual minimums replace the calculator’s targets, which follow the weapons each build holds, for every member; team_options energy "auto" brings them back',
        }
      : {}),
    ...alsoByHand,
  }
}
