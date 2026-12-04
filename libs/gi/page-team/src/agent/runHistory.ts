import { teamOptMembers } from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, TeamOpt } from '@genshin-optimizer/gi/db'
import type { Args, Command } from './common'
import { AgentCommandError, optionalText } from './common'
import { setRules, teamMembers, weaponChoice } from './teamOptions'
import type { ResultSummary } from './teamOptResult'
import { round } from './teamOptResult'

/**
 * The Team optimize results the agent has seen, kept so it can compare scenarios: a team's page
 * keeps only its latest result. Each run is kept compact, with the settings and constellations it
 * was found with, in this browser (localStorage), the latest 40.
 */
const STORAGE_KEY = 'agentRuns'
const MAX_RUNS = 40

interface RunMember {
  key: CharacterKey
  optimized: boolean
  dps: number | null
  damage: number
  sharePercent: number
  weapon: string | null
  sets: string
  mainStats: string
  energyRecharge?: number
}

export interface RunRecord {
  runId: string
  db: number
  teamId: string
  teamName?: string
  label?: string
  foundAt?: string
  savedAt?: number
  search: string
  settings: Record<string, unknown>
  constellations: Partial<Record<CharacterKey, number>>
  dps: number | null
  damage: number
  rotationSeconds: number | null
  members: RunMember[]
}

interface Stored {
  next: number
  runs: RunRecord[]
}

function load(): Stored {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (stored && Array.isArray(stored.runs) && typeof stored.next === 'number')
      return stored as Stored
  } catch {
    // (unreadable: start again)
  }
  return { next: 1, runs: [] }
}

function save(stored: Stored) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // (storage full or off: the history is only not kept)
  }
}

/** Labels given to runs still going (by team), for when their result comes */
const labels = new Map<string, string>()

export function labelNextRun(teamId: string, label: string | undefined) {
  if (label) labels.set(teamId, label.slice(0, 80))
  else labels.delete(teamId)
}

const setsText = (sets: Record<string, number> | undefined) =>
  Object.entries(sets ?? {})
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([set, count]) => `${count >= 4 ? 4 : 2}pc ${set}`)
    .join(' + ') || 'no set bonus'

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

/** Keeps a result the agent saw (once per result), and gives its run id */
export function recordRun(
  database: ArtCharDatabase,
  teamId: string,
  summary: ResultSummary,
  teamOpt: TeamOpt,
  savedAt: number | undefined
): string {
  const stored = load()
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
      save(stored)
    }
    return seen.runId
  }
  labels.delete(teamId)
  const run: RunRecord = {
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
    dps: summary.team.dps,
    damage: summary.team.damage,
    rotationSeconds: summary.rotationSeconds,
    members: summary.members.map((member) => ({
      key: member.key,
      optimized: member.optimized,
      dps: member.dps,
      damage: member.damage,
      sharePercent: member.sharePercent,
      weapon: member.weapon
        ? `${member.weapon.key} R${member.weapon.refinement}${member.weapon.hypothetical ? ' (hypothetical)' : ''}`
        : null,
      sets: setsText(member.artifacts?.sets),
      mainStats: ['sands', 'goblet', 'circlet']
        .map((slot) => member.artifacts?.mainStats[slot] ?? '-')
        .join(' / '),
      ...(member.stats?.['enerRech_'] !== undefined
        ? { energyRecharge: member.stats['enerRech_'] }
        : {}),
    })),
  }
  stored.runs.push(run)
  stored.runs = stored.runs.slice(-MAX_RUNS)
  save(stored)
  return run.runId
}

const score = (run: RunRecord) => run.dps ?? run.damage

/** What differs between runs, member by member and in their settings */
function differences(runs: RunRecord[]) {
  const differ = (values: unknown[]) =>
    new Set(values.map((value) => JSON.stringify(value))).size > 1
  const byRun = <T>(pick: (run: RunRecord) => T) =>
    Object.fromEntries(runs.map((run) => [run.runId, pick(run)]))
  const members: Record<string, Record<string, unknown>> = {}
  const keys = [
    ...new Set(runs.flatMap((run) => run.members.map((m) => m.key))),
  ]
  for (const key of keys) {
    const of = (run: RunRecord) => run.members.find((m) => m.key === key)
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
  let runs = load().runs.filter((run) => run.db === database.dbIndex)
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
    runs: runs.map((run) => ({
      ...run,
      db: undefined,
      savedAt: undefined,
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
