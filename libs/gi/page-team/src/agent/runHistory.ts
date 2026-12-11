import {
  teamCalculatorTargets,
  teamOptMembers,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ICachedWeapon,
  TeamOpt,
} from '@genshin-optimizer/gi/db'
import {
  type AgentRun,
  loadAgentRuns,
  MAX_AGENT_RUNS,
  readRunWeapon,
  runMainStatsText,
  runSetsText,
  runWeaponText,
  saveAgentRuns,
} from '@genshin-optimizer/gi/ui'
import { writtenRotationOf } from '../TeamOptimize/rotationStore'
import type { Args, Command } from './common'
import { AgentCommandError, optionalText } from './common'
import {
  manualMinimums,
  setRules,
  teamMembers,
  weaponChoice,
} from './teamOptions'
import type { ResultSummary } from './teamOptResult'
import { round } from './teamOptResult'

// The Team optimize results the agent has seen, kept so it can compare scenarios: a team's page
// keeps only its latest result. They are kept in this browser (gi/ui agentRuns.ts), where the Run
// history page shows them too.

/** Runs compare_runs lists without runIds: the latest (more are kept) */
const LISTED_RUNS = 40

/** Labels given to runs still going (by team), for when their result comes */
const labels = new Map<string, string>()

export function labelNextRun(teamId: string, label: string | undefined) {
  if (label) labels.set(teamId, label.slice(0, 80))
  else labels.delete(teamId)
}

/** The settings worth comparing: those that differ from a plain run are listed */
function settingsOf(
  database: ArtCharDatabase,
  teamId: string,
  teamOpt: TeamOpt
) {
  const members = teamMembers(database, teamId)
  const keys = members.map((m) => m.key)
  const sets = Object.fromEntries(
    members
      .map(({ key, optConfigId }) => [key, setRules(database, optConfigId)])
      .filter(([, rules]) => rules !== 'any sets')
  )
  const weapons = Object.fromEntries(
    teamOptMembers(database, teamId).flatMap((member) => {
      const choice = weaponChoice(database, teamOpt, member)
      return typeof choice === 'string' &&
        !teamOpt.keep.includes(member.characterKey)
        ? [[member.characterKey, choice]]
        : []
    })
  )
  return {
    optimize: keys.filter((key) => !teamOpt.keep.includes(key)),
    optimizeWeapons: teamOpt.optimizeWeapons,
    useOtherCharacters: teamOpt.useOtherChars,
    energy: teamOpt.energySource === 'manual' ? 'manual' : 'auto',
    ...(Object.keys(sets).length ? { sets } : {}),
    ...(Object.keys(weapons).length ? { weapons } : {}),
  }
}

/** Each member's talents (normal attack, skill, burst) as the run found them */
function talentsOf(database: ArtCharDatabase, summary: ResultSummary) {
  return Object.fromEntries(
    summary.members.flatMap(({ key }) => {
      const talent = database.chars.get(key)?.talent
      return talent ? [[key, [talent.auto, talent.skill, talent.burst]]] : []
    })
  ) as AgentRun['talents']
}

/** The written rotation the team's page plays (none when its attacks are typed by hand) */
function rotationOf(database: ArtCharDatabase, teamId: string) {
  const team = database.teams.get(teamId)
  if (team?.rotationDocuments?.inventory?.UseAttacks === '1') return undefined
  return writtenRotationOf(database, teamId).text.trim() || undefined
}

/** The first rotation the team's page writes apart from its loop, with the written rotation */
function openerOf(database: ArtCharDatabase, teamId: string) {
  if (!rotationOf(database, teamId)) return undefined
  return writtenRotationOf(database, teamId).opener.trim() || undefined
}

/**
 * The Energy Recharge each member must reach: the ER calculator's targets for the weapons given
 * (as a run works them out for each build), or the minimums typed by hand
 */
function energyNeededOf(
  database: ArtCharDatabase,
  teamId: string,
  teamOpt: TeamOpt,
  weapons: Partial<Record<CharacterKey, { key: string; refinement: number }>>
): Partial<Record<CharacterKey, number>> {
  if (teamOpt.energySource === 'manual') return manualMinimums(database, teamId)
  const keys = teamOptMembers(database, teamId).map((m) => m.characterKey)
  return (
    teamCalculatorTargets(
      keys,
      weapons as Partial<Record<CharacterKey, ICachedWeapon>>,
      teamOpt
    ) ?? {}
  )
}

const neededValue = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) ? round(value, 1) : undefined

/**
 * A kept run with what runs before December 2026 did not keep, read from its team as it is now:
 * the written rotation and its opener, and each member's Energy Recharge target for the weapon the
 * run gave it.
 * The team may have changed since: nothing is taken from a rotation of another length than the
 * run's, and no target the run's member did not reach (a run always reaches its own). Runs that
 * kept them, and runs of a team no longer there, come back as they are.
 */
export function withTeamRecord(
  database: ArtCharDatabase,
  run: AgentRun
): AgentRun {
  if (run.db !== database.dbIndex) return run
  const teamOpt = database.teams.get(run.teamId)?.teamOpt
  if (!teamOpt) return run
  if (
    run.rotationSeconds != null &&
    teamOpt.rotationTime != null &&
    Math.abs(teamOpt.rotationTime - run.rotationSeconds) >= 0.05
  )
    return run
  const teamRotation = rotationOf(database, run.teamId)
  const rotation = run.rotation ?? teamRotation
  // (the team's opener only goes with the loop it was written for)
  const opener =
    run.opener ??
    (rotation && rotation === teamRotation
      ? openerOf(database, run.teamId)
      : undefined)
  const needed = run.members.some((m) => m.energyNeeded === undefined)
    ? energyNeededOf(
        database,
        run.teamId,
        teamOpt,
        Object.fromEntries(
          run.members.flatMap((m) => {
            const held = readRunWeapon(m.weapon)
            return held ? [[m.key, held]] : []
          })
        )
      )
    : {}
  return {
    ...run,
    ...(rotation ? { rotation } : {}),
    ...(opener ? { opener } : {}),
    members: run.members.map((member) => {
      const value = neededValue(needed[member.key])
      const reached =
        value !== undefined &&
        (member.energyRecharge === undefined ||
          member.energyRecharge >= value - 0.5)
      return member.energyNeeded === undefined && reached
        ? { ...member, energyNeeded: value }
        : member
    }),
  }
}

/** Keeps a result the agent saw (once per result), and gives its run id */
export function recordRun(
  database: ArtCharDatabase,
  teamId: string,
  summary: ResultSummary,
  teamOpt: TeamOpt,
  savedAt: number | undefined
): string {
  const stored = loadAgentRuns()
  const label = labels.get(teamId)
  const seen = stored.runs.find(
    (run) =>
      run.db === database.dbIndex &&
      run.teamId === teamId &&
      savedAt !== undefined &&
      run.savedAt === savedAt
  )
  if (seen) {
    if (label) {
      seen.label = label
      labels.delete(teamId)
      saveAgentRuns(stored)
    }
    return seen.runId
  }
  labels.delete(teamId)
  const rotation = rotationOf(database, teamId)
  const opener = openerOf(database, teamId)
  const needed = energyNeededOf(
    database,
    teamId,
    teamOpt,
    Object.fromEntries(
      summary.members.flatMap(({ key, weapon }) =>
        weapon ? [[key, weapon]] : []
      )
    )
  )
  const run: AgentRun = {
    runId: `r${stored.next++}`,
    db: database.dbIndex,
    teamId,
    teamName: database.teams.get(teamId)?.name,
    ...(label ? { label } : {}),
    foundAt: summary.foundAt,
    savedAt,
    search: summary.search,
    settings: settingsOf(database, teamId, teamOpt),
    constellations: Object.fromEntries(
      summary.members.map(({ key }) => [
        key,
        database.chars.get(key)?.constellation ?? 0,
      ])
    ),
    talents: talentsOf(database, summary),
    ...(rotation ? { rotation } : {}),
    ...(opener ? { opener } : {}),
    dps: summary.team.dps,
    damage: summary.team.damage,
    rotationSeconds: summary.rotationSeconds,
    members: summary.members.map((member) => ({
      key: member.key,
      optimized: member.optimized,
      dps: member.dps,
      damage: member.damage,
      sharePercent: member.sharePercent,
      weapon: member.weapon ? runWeaponText(member.weapon) : null,
      sets: runSetsText(member.artifacts?.sets),
      mainStats: runMainStatsText(member.artifacts?.mainStats),
      ...(member.stats?.['enerRech_'] !== undefined
        ? { energyRecharge: member.stats['enerRech_'] }
        : {}),
      ...(neededValue(needed[member.key]) !== undefined
        ? { energyNeeded: neededValue(needed[member.key]) }
        : {}),
    })),
  }
  stored.runs.push(run)
  stored.runs = stored.runs.slice(-MAX_AGENT_RUNS)
  saveAgentRuns(stored)
  return run.runId
}

const score = (run: AgentRun) => run.dps ?? run.damage

/** What differs between runs, member by member and in their settings */
function differences(runs: AgentRun[]) {
  const differ = (values: unknown[]) =>
    new Set(values.map((value) => JSON.stringify(value))).size > 1
  const byRun = <T>(pick: (run: AgentRun) => T) =>
    Object.fromEntries(runs.map((run) => [run.runId, pick(run)]))
  const members: Record<string, Record<string, unknown>> = {}
  const keys = [
    ...new Set(runs.flatMap((run) => run.members.map((m) => m.key))),
  ]
  for (const key of keys) {
    const of = (run: AgentRun) => run.members.find((m) => m.key === key)
    const fields: Record<string, unknown> = {}
    for (const field of [
      'weapon',
      'sets',
      'mainStats',
      'dps',
      'energyRecharge',
    ] as const)
      if (differ(runs.map((run) => of(run)?.[field])))
        fields[field] = byRun((run) => of(run)?.[field] ?? null)
    if (Object.keys(fields).length) members[key] = fields
  }
  const settings: Record<string, unknown> = {}
  const settingKeys = [
    ...new Set(runs.flatMap((run) => Object.keys(run.settings))),
  ]
  for (const name of settingKeys)
    if (differ(runs.map((run) => run.settings[name])))
      settings[name] = byRun((run) => run.settings[name] ?? null)
  if (differ(runs.map((run) => run.search)))
    settings['search'] = byRun((run) => run.search)
  if (differ(runs.map((run) => run.constellations)))
    settings['constellations'] = byRun((run) => run.constellations)
  if (differ(runs.map((run) => run.talents)))
    settings['talents'] = byRun((run) => run.talents ?? 'not recorded')
  if (differ(runs.map((run) => run.rotation)))
    settings['rotation'] = byRun((run) => run.rotation ?? 'not recorded')
  return { settings, members }
}

/** The results kept for comparison: a team's, or those asked for, the best marked */
export const compareRuns: Command = ({ database }, args: Args) => {
  const teamId = optionalText(args, 'teamId')
  const asked = args['runIds']
  if (
    asked !== undefined &&
    !(Array.isArray(asked) && asked.every((id) => typeof id === 'string'))
  )
    throw new AgentCommandError('runIds: a list of run ids, e.g. ["r3", "r5"]')
  let runs = loadAgentRuns().runs.filter((run) => run.db === database.dbIndex)
  if (asked) {
    const missing = (asked as string[]).filter(
      (id) => !runs.some((run) => run.runId === id)
    )
    if (missing.length)
      throw new AgentCommandError(
        `No kept run ${missing.join(', ')} (compare_runs with no runIds lists them)`
      )
    runs = runs.filter((run) => (asked as string[]).includes(run.runId))
  } else if (teamId) runs = runs.filter((run) => run.teamId === teamId)
  // (listed without runIds: only the latest, older ones by their ids)
  const older = asked ? 0 : Math.max(0, runs.length - LISTED_RUNS)
  if (older) runs = runs.slice(-LISTED_RUNS)
  if (!runs.length)
    return {
      runs: [],
      note: 'No result kept yet: run_team_optimize (or team_results) keeps each result it returns',
    }
  const teams = new Set(runs.map((run) => run.teamId))
  const best = runs.reduce((a, b) => (score(b) > score(a) ? b : a))
  return {
    best: best.runId,
    ...(teams.size > 1 ? { note: 'These runs are of different teams' } : {}),
    ...(older
      ? {
          olderRuns: `${older} older run${older > 1 ? 's' : ''} kept, not listed: ask for them with runIds (the Run history page shows them all)`,
        }
      : {}),
    runs: runs.map((run) => ({
      ...run,
      db: undefined,
      savedAt: undefined,
      // (long: what differs between the runs asked for says it)
      rotation: undefined,
      vsBestPercent: score(best)
        ? round(((score(run) - score(best)) / score(best)) * 100, 1)
        : null,
    })),
    ...(runs.length > 1 && runs.length <= 6
      ? { differences: differences(runs) }
      : {}),
    searchNote:
      'Team optimize improves one member at a time, so a run can settle below a team that another run (even one with more rules) found: the best run here is the best team known. A "full" search (team_options search) is exact for each member and also tries trading 4-piece sets between members.',
  }
}
