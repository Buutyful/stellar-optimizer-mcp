import {
  type AgentComparison,
  type AgentRun,
  readRunMainStats,
  readRunSets,
  readRunWeapon,
} from '@genshin-optimizer/gi/ui'
import { runCost } from '../runCost'

/**
 * The Team DPS report's data: the kept runs, each checked against the house standard, grouped
 * into scenarios (the same question asked again) and builds (the same members at the same
 * constellations), ranked, with the best build for each cost.
 */

/** Why a run does not count as a house-standard number */
export type RunIssue =
  /** Quick search: an exploration, it can settle on a worse split of sets */
  | 'quick'
  /** A member lacks artifact pieces (the set-rule bug fixed in meetsSetRules) */
  | 'missingPieces'
  /** A member has no 2-piece or 4-piece bonus */
  | 'noSetBonus'
  /** Energy Recharge minimums typed by hand instead of the ER calculator's */
  | 'manualEnergy'
  /** Set rules chosen on the page: the run does not say which */
  | 'setRulesByHand'
  /** A member's talents under 10/10/10 (recorded since December 2026) */
  | 'talentsBelowTen'

export type Quality = 'standard' | 'nonStandard' | 'exploratory' | 'invalid'

export const qualityOrder: readonly Quality[] = [
  'standard',
  'nonStandard',
  'exploratory',
  'invalid',
]

const BY_HAND = 'set by hand on the page'

export function runIssues(run: AgentRun): RunIssue[] {
  const issues: RunIssue[] = []
  if (run.search !== 'full') issues.push('quick')
  if (run.members.some((member) => member.mainStats.includes('-')))
    issues.push('missingPieces')
  else if (run.members.some((member) => !readRunSets(member.sets).length))
    issues.push('noSetBonus')
  if (run.settings['energy'] === 'manual') issues.push('manualEnergy')
  const sets = run.settings['sets'] as Record<string, string> | undefined
  if (sets && Object.values(sets).includes(BY_HAND))
    issues.push('setRulesByHand')
  if (
    Object.values(run.talents ?? {}).some((levels) =>
      levels?.some((level) => level < 10)
    )
  )
    issues.push('talentsBelowTen')
  return issues
}

export function qualityOf(issues: readonly RunIssue[]): Quality {
  if (issues.includes('missingPieces')) return 'invalid'
  if (issues.includes('quick')) return 'exploratory'
  return issues.length ? 'nonStandard' : 'standard'
}

export const runDps = (run: AgentRun) => run.dps ?? run.damage

/** The same question asked again (same team, rotation, members, constellations and settings) */
export interface Scenario {
  id: string
  /** The answer it stands for: the best run of the best quality */
  run: AgentRun
  /** Every run that asked it, the one it stands for first */
  samples: AgentRun[]
  issues: RunIssue[]
  quality: Quality
  cost: number
  dps: number
  /** How far its lowest sample is under its answer, in percent (0: they agree) */
  spreadPercent: number
}

/** The same members at the same constellations: the line-up a player fields */
export interface Build {
  id: string
  /** Its scenarios, best first */
  scenarios: Scenario[]
  best: Scenario
  /** Members, the one dealing the most damage in the best scenario first */
  keys: string[]
  constellations: Record<string, number>
  /** Its place among the house-standard builds (0: not house standard, not ranked) */
  rank: number
}

export interface TeamReportModel {
  db: number
  exportedAt?: string
  /** Only the teams with this character (a theme: every team of Anastasya) */
  character?: string
  /** Only the runs where the character plays this role (see `roleOf`) */
  role?: Role
  runs: AgentRun[]
  scenarios: Scenario[]
  /** Best first */
  builds: Build[]
  /** The house-standard builds that beat every cheaper one, cheapest first */
  frontier: Build[]
  /** Runs counted again in a scenario that already had one */
  repeats: number
}

/** JSON with object keys and string lists sorted, for comparing settings */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => {
    if (Array.isArray(v) && v.every((item) => typeof item === 'string'))
      return [...v].sort()
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(
        Object.entries(v).sort(([a], [b]) => a.localeCompare(b))
      )
    return v
  })
}

const memberKeys = (run: AgentRun) => run.members.map((m) => m.key as string)

/** The members' places in the run, the one dealing the most damage first */
export const membersByDamage = (run: AgentRun) =>
  run.members
    .map((member, i) => ({ i, damage: member.damage }))
    .sort((a, b) => b.damage - a.damage || a.i - b.i)
    .map(({ i }) => i)

function consOf(run: AgentRun) {
  return Object.fromEntries(
    memberKeys(run).map((key) => [
      key,
      (run.constellations as Record<string, number>)[key] ?? 0,
    ])
  )
}

const questionOf = (run: AgentRun) =>
  canonical([
    run.db,
    run.teamId,
    run.rotationSeconds,
    memberKeys(run),
    consOf(run),
    run.settings,
    run.talents ?? null,
    run.rotation ?? null,
  ])

const buildKeyOf = (run: AgentRun) =>
  canonical([run.db, memberKeys(run), consOf(run)])

const time = (run: AgentRun) => Date.parse(run.foundAt ?? '') || 0
const qualityRank = (quality: Quality) => qualityOrder.indexOf(quality)

/** Best quality first, then the higher DPS, then the later run */
function betterRun(a: AgentRun, b: AgentRun) {
  return (
    qualityRank(qualityOf(runIssues(a))) -
      qualityRank(qualityOf(runIssues(b))) ||
    runDps(b) - runDps(a) ||
    time(b) - time(a)
  )
}

const betterScenario = (a: Scenario, b: Scenario) =>
  qualityRank(a.quality) - qualityRank(b.quality) ||
  b.dps - a.dps ||
  time(b.run) - time(a.run)

/** A short id for a page anchor */
const slug = (text: string) =>
  text
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()

/** A character's role in a run: the damage dealer (the most damage) or a support */
export type Role = 'DPS' | 'Support'

export function roleOf(run: AgentRun, character: string): Role | undefined {
  if (!run.members.some((member) => member.key === character)) return undefined
  return run.members[membersByDamage(run)[0]].key === character
    ? 'DPS'
    : 'Support'
}

/** The role a sheet's role text names ("dps", "Support"), if it is one: other text only labels */
export const roleNamed = (text: string | undefined): Role | undefined =>
  (['DPS', 'Support'] as const).find(
    (role) => role.toLowerCase() === text?.trim().toLowerCase()
  )

/** The database with the most runs, when none is asked for */
export function mainDatabase(runs: readonly AgentRun[]) {
  const counts = new Map<number, number>()
  for (const run of runs) counts.set(run.db, (counts.get(run.db) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
}

export function teamReportModel(
  allRuns: readonly AgentRun[],
  options: {
    db?: number
    exportedAt?: string
    character?: string
    /** With a character: keep only the runs where it plays this role (other text keeps all) */
    role?: string
  } = {}
): TeamReportModel {
  const db = options.db ?? mainDatabase(allRuns)
  const { character } = options
  const role = character ? roleNamed(options.role) : undefined
  const runs = allRuns.filter(
    (run) =>
      run.db === db &&
      (!character || run.members.some((member) => member.key === character)) &&
      (!role || roleOf(run, character as string) === role)
  )

  const byQuestion = new Map<string, AgentRun[]>()
  for (const run of runs) {
    const key = questionOf(run)
    byQuestion.set(key, [...(byQuestion.get(key) ?? []), run])
  }
  const scenarios = [...byQuestion.values()].map((samples): Scenario => {
    samples.sort(betterRun)
    const run = samples[0]
    const issues = runIssues(run)
    const dps = runDps(run)
    const lowest = Math.min(...samples.map(runDps))
    return {
      id: run.runId,
      run,
      samples,
      issues,
      quality: qualityOf(issues),
      cost: runCost(run),
      dps,
      spreadPercent: dps ? ((dps - lowest) / dps) * 100 : 0,
    }
  })

  const byBuild = new Map<string, Scenario[]>()
  for (const scenario of scenarios) {
    const key = buildKeyOf(scenario.run)
    byBuild.set(key, [...(byBuild.get(key) ?? []), scenario])
  }
  const taken = new Set<string>()
  const builds = [...byBuild.values()]
    .map((list) => {
      list.sort(betterScenario)
      const best = list[0]
      const keys = membersByDamage(best.run).map(
        (i) => best.run.members[i].key as string
      )
      const constellations = consOf(best.run)
      let id = slug(
        keys
          .slice()
          .sort()
          .map((key) => `${key}${constellations[key]}`)
          .join('-')
      )
      while (taken.has(id)) id += '-x'
      taken.add(id)
      return { id, scenarios: list, best, keys, constellations, rank: 0 }
    })
    .sort((a, b) => betterScenario(a.best, b.best))
  // (only house-standard builds are ranked: the others stay out of the comparison)
  let rank = 0
  for (const build of builds)
    if (build.best.quality === 'standard') build.rank = ++rank

  const frontier: Build[] = []
  for (const build of builds
    .filter((b) => b.best.quality === 'standard')
    .sort((a, b) => a.best.cost - b.best.cost || b.best.dps - a.best.dps)) {
    const last = frontier[frontier.length - 1]
    if (!last || build.best.dps > last.best.dps) frontier.push(build)
  }

  return {
    db,
    exportedAt: options.exportedAt,
    ...(character ? { character } : {}),
    ...(role ? { role } : {}),
    runs,
    scenarios,
    builds,
    frontier,
    repeats: runs.length - scenarios.length,
  }
}

/**
 * The comparisons of the model's database; with a role, only those made from its runs (a
 * comparison from a run of the other role measures the other sheet's teams)
 */
export function modelComparisons(
  model: Pick<TeamReportModel, 'db' | 'runs' | 'role'>,
  comparisons: readonly AgentComparison[]
): AgentComparison[] {
  return comparisons.filter(
    (comparison) =>
      comparison.db === model.db &&
      (!model.role ||
        model.runs.some(
          (run) =>
            run.teamId === comparison.teamId &&
            run.savedAt === comparison.resultSavedAt
        ))
  )
}

/** A member of a run, read back from its compact text */
export function runMember(run: AgentRun, index: number) {
  const member = run.members[index]
  return {
    ...member,
    key: member.key as string,
    constellation:
      (run.constellations as Record<string, number>)[member.key] ?? 0,
    talents: run.talents?.[member.key],
    weaponHeld: readRunWeapon(member.weapon),
    setBonuses: readRunSets(member.sets),
    mainStatList: readRunMainStats(member.mainStats),
  }
}
