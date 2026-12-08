import {
  type AgentComparison,
  type AgentRun,
  readRunSets,
  readRunWeapon,
} from '@genshin-optimizer/gi/ui'
import { TEAM_BUFF_SETS } from '../../agent/setPlacement'
import {
  type Build,
  modelComparisons,
  type Role,
  runDps,
  type TeamReportModel,
  teamReportModel,
} from './model'
import { type PullPath, pullPath } from './path'

/**
 * The Takeaways sheet's data: what a character's runs and Investment comparisons say across its
 * teams, in both roles. What each copy adds and how that changes from team to team, which
 * teammate to swap in, who holds the team-buff sets, how much Energy Recharge the character
 * needs, and how far each role goes for the same pulls.
 *
 * Every number comes from house-standard runs and from comparisons, measured since `since` when
 * given (an older weapon pool or rule set measured something else).
 */

export const ROLES: readonly Role[] = ['DPS', 'Support']

export interface RoleModel {
  role: Role
  model: TeamReportModel
  comparisons: AgentComparison[]
  path?: PullPath
}

/** One measurement of a copy: in one team, from where that team started */
export interface CopyPoint {
  role: Role
  /** The comparison that measured it; none when two runs of one line-up measured it */
  comparison?: AgentComparison
  /** The team's members */
  keys: readonly string[]
  /** The run it was compared from, when the agent kept it */
  baseRun?: AgentRun
  /** The members' constellations as the team started */
  cons: Record<string, number>
  baseDps: number
  dps: number
  gainPercent: number
  /** The character's share of the team's damage as the team started, in percent */
  share?: number
  /** The copy's best build misses an Energy Recharge or other minimum: not a house-standard number */
  unmet: boolean
}

/** A copy of one member (a constellation or a signature refinement), in every team measured */
export interface CopyRow {
  key: string
  kind: 'cons' | 'sig'
  /** The level owned before and the one reached */
  from: number
  level: number
  pulls: number
  /** The signature's key, for a refinement */
  weapon?: string
  points: CopyPoint[]
}

/** The same three members with one or the other in the fourth place */
export interface SwapContext {
  /** The character's role with the member added */
  role: Role
  /** …and without it: a swap can turn the character from damage dealer into support */
  withoutRole: Role
  /** The three shared members (team order of the better build) */
  shared: string[]
  cons: Record<string, number>
  with: Build
  without: Build
  gainPercent: number
}

export interface SwapRow {
  add: { key: string; cons: number }
  drop: { key: string; cons: number }
  contexts: SwapContext[]
}

/** Two runs closer than this (percent) are level: the search's own noise is about that size */
export const LEVEL_PERCENT = 0.5

/** A team-buff set worn by one member or another, everything else the same */
export interface HolderTest {
  set: string
  role: Role
  build: Build
  winner: { key: string; dps: number; runId: string }
  loser: { key: string; dps: number; runId: string }
  marginPercent: number
}

export interface EnergyPoint {
  role: Role
  build: Build
  needed: number
}

/** The character's Energy Recharge needs in one role, split by a teammate when one changes them */
export interface EnergyRow {
  role: Role
  /** With (true) or without (false) this teammate; undefined: every team of the role */
  teammate?: { key: string; present: boolean }
  points: EnergyPoint[]
}

/** The character's own Energy Recharge need in one line-up, before and after its own constellation */
export interface OwnEnergyPoint {
  role: Role
  from: number
  level: number
  /** The line-up at the lower constellation */
  build: Build
  high: Build
  before: number
  after: number
}

/** The weapon the character holds most often, in the best run of each line-up of a role */
export interface UsualWeapon {
  role: Role
  key: string
  refinement: number
  /** Assumed owned (the runs' "(hypothetical)") */
  hypothetical: boolean
  teams: number
  /** Line-ups of the role with a weapon recorded */
  of: number
}

/** A line-up's rotation length, in its best run */
export interface RotationLength {
  role: Role
  build: Build
  seconds: number
}

export interface Takeaways {
  db: number
  character: string
  exportedAt?: string
  since?: string
  roles: RoleModel[]
  copies: CopyRow[]
  swaps: SwapRow[]
  holders: HolderTest[]
  energy: EnergyRow[]
  ownEnergy: OwnEnergyPoint[]
  weapons: UsualWeapon[]
  rotations: RotationLength[]
  /** Comparisons and house-standard line-ups the page draws on */
  counts: { comparisons: number; lineups: number }
}

const time = (iso: string | undefined) => Date.parse(iso ?? '') || 0

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** The latest comparison of each team and starting point */
function latestComparisons(comparisons: readonly AgentComparison[]) {
  const latest = new Map<string, AgentComparison>()
  for (const comparison of comparisons) {
    const start = JSON.stringify([
      comparison.teamId,
      comparison.keys,
      comparison.base.cons,
      comparison.base.sig,
    ])
    const known = latest.get(start)
    if (!known || time(comparison.foundAt) > time(known.foundAt))
      latest.set(start, comparison)
  }
  return [...latest.values()]
}

function copyRows(
  roles: readonly RoleModel[],
  runs: readonly AgentRun[],
  character: string
): CopyRow[] {
  const rows = new Map<string, CopyRow>()
  for (const { role, comparisons } of roles)
    for (const comparison of latestComparisons(comparisons)) {
      const baseRun = runs.find(
        (run) =>
          run.teamId === comparison.teamId &&
          run.savedAt === comparison.resultSavedAt
      )
      const share = baseRun?.members.find(
        (member) => member.key === character
      )?.sharePercent
      const cons = Object.fromEntries(
        comparison.keys.map((key, i) => [key, comparison.base.cons[i]])
      )
      comparison.keys.forEach((key, i) =>
        (['cons', 'sig'] as const).forEach((kind) => {
          // (a teammate's signature is that teammate's question, for its own sheet)
          if (kind === 'sig' && key !== character) return
          const from = comparison.base[kind][i]
          for (const [text, single] of Object.entries(
            comparison.singles[i]?.[kind] ?? {}
          )) {
            const level = Number(text)
            if (level <= from || !comparison.base.dps) continue
            const id = `${key}:${kind}:${from}:${level}`
            const row = rows.get(id) ?? {
              key,
              kind,
              from,
              level,
              pulls: level - from,
              ...(kind === 'sig'
                ? { weapon: comparison.signatures[i] ?? undefined }
                : {}),
              points: [],
            }
            row.points.push({
              role,
              comparison,
              keys: comparison.keys,
              baseRun,
              cons,
              baseDps: comparison.base.dps,
              dps: single.dps,
              gainPercent: (single.dps / comparison.base.dps - 1) * 100,
              share,
              unmet: !!single.unmet,
            })
            rows.set(id, row)
          }
        })
      )
    }
  for (const { role, build: low, high } of ownConstellationPairs(
    roles,
    character
  )) {
    const from = low.constellations[character] ?? 0
    const level = high.constellations[character] ?? 0
    const id = `${character}:cons:${from}:${level}`
    const row = rows.get(id) ?? {
      key: character,
      kind: 'cons' as const,
      from,
      level,
      pulls: level - from,
      points: [],
    }
    const lineup = [...low.keys].sort().join()
    const same = (point: CopyPoint) =>
      [...point.keys].sort().join() === lineup &&
      low.keys.every(
        (key) => (point.cons[key] ?? 0) === (low.constellations[key] ?? 0)
      )
    // (two Full runs re-search every member, as the Team DPS sheet does: they stand for the
    // line-up over a comparison, which refits only the member raised)
    const known = row.points.findIndex(same)
    if (known >= 0 && !row.points[known].comparison) continue
    if (known >= 0) row.points.splice(known, 1)
    row.points.push({
      role,
      keys: low.keys,
      baseRun: low.best.run,
      cons: { ...low.constellations },
      baseDps: low.best.dps,
      dps: high.best.dps,
      gainPercent: (high.best.dps / low.best.dps - 1) * 100,
      share: low.best.run.members.find((member) => member.key === character)
        ?.sharePercent,
      unmet: false,
    })
    rows.set(id, row)
  }
  const best = (row: CopyRow) =>
    Math.max(
      ...row.points.map((point) => (point.unmet ? 0 : point.gainPercent))
    )
  const memberBest = new Map<string, number>()
  for (const row of rows.values())
    memberBest.set(
      row.key,
      Math.max(memberBest.get(row.key) ?? Number.NEGATIVE_INFINITY, best(row))
    )
  return [...rows.values()].sort(
    (a, b) =>
      Number(b.key === character) - Number(a.key === character) ||
      (memberBest.get(b.key) ?? 0) - (memberBest.get(a.key) ?? 0) ||
      a.key.localeCompare(b.key) ||
      Number(a.kind === 'sig') - Number(b.kind === 'sig') ||
      a.level - b.level
  )
}

const standardBuilds = (roles: readonly RoleModel[]) =>
  roles.flatMap(({ role, model }) =>
    model.builds.filter((build) => build.rank).map((build) => ({ role, build }))
  )

/**
 * The character's own constellations measured by runs: two house-standard builds of one line-up
 * in one role, every member at the same constellation but the character
 */
function ownConstellationPairs(roles: readonly RoleModel[], character: string) {
  const builds = standardBuilds(roles)
  const pairs: { role: Role; build: Build; high: Build }[] = []
  for (const a of builds)
    for (const b of builds) {
      const from = a.build.constellations[character] ?? 0
      const level = b.build.constellations[character] ?? 0
      if (
        a.role !== b.role ||
        level <= from ||
        a.build.keys.length !== b.build.keys.length ||
        a.build.keys.some(
          (key) =>
            !b.build.keys.includes(key) ||
            (key !== character &&
              (a.build.constellations[key] ?? 0) !==
                (b.build.constellations[key] ?? 0))
        )
      )
        continue
      pairs.push({ role: a.role, build: a.build, high: b.build })
    }
  return pairs
}

function swapRows(roles: readonly RoleModel[]): SwapRow[] {
  const builds = standardBuilds(roles)
  const groups = new Map<string, SwapRow>()
  for (let i = 0; i < builds.length; i++)
    for (let j = i + 1; j < builds.length; j++) {
      const a = builds[i]
      const b = builds[j]
      const onlyA = a.build.keys.filter((key) => !b.build.keys.includes(key))
      const onlyB = b.build.keys.filter((key) => !a.build.keys.includes(key))
      if (onlyA.length !== 1 || onlyB.length !== 1) continue
      const shared = a.build.keys.filter((key) => b.build.keys.includes(key))
      if (
        shared.some(
          (key) => a.build.constellations[key] !== b.build.constellations[key]
        )
      )
        continue
      const [x, y] = [onlyA[0], onlyB[0]]
      const xs = { key: x, cons: a.build.constellations[x] ?? 0 }
      const ys = { key: y, cons: b.build.constellations[y] ?? 0 }
      const id = [`${x}${xs.cons}`, `${y}${ys.cons}`].sort().join('|')
      const flip = id.startsWith(`${y}${ys.cons}|`)
      const row = groups.get(id) ?? {
        add: flip ? ys : xs,
        drop: flip ? xs : ys,
        contexts: [],
      }
      const [withIt, withoutIt] = row.add.key === x ? [a, b] : [b, a]
      const withBuild = withIt.build
      const withoutBuild = withoutIt.build
      row.contexts.push({
        role: withIt.role,
        withoutRole: withoutIt.role,
        shared: withBuild.keys.filter((key) => shared.includes(key)),
        cons: Object.fromEntries(
          shared.map((key) => [key, a.build.constellations[key] ?? 0])
        ),
        with: withBuild,
        without: withoutBuild,
        gainPercent: (withBuild.best.dps / withoutBuild.best.dps - 1) * 100,
      })
      groups.set(id, row)
    }
  // (each row reads as "add for drop": the one that wins in most teams is the one added)
  return [...groups.values()].map((row) => {
    if (median(row.contexts.map((c) => c.gainPercent)) >= 0) return row
    return {
      add: row.drop,
      drop: row.add,
      contexts: row.contexts.map((c) => ({
        ...c,
        role: c.withoutRole,
        withoutRole: c.role,
        shared: c.without.keys.filter((key) => c.shared.includes(key)),
        with: c.without,
        without: c.with,
        gainPercent: (c.without.best.dps / c.with.best.dps - 1) * 100,
      })),
    }
  })
}

/** The member wearing four pieces of a set in a run */
const holderOf = (run: AgentRun, set: string) =>
  run.members.find((member) =>
    readRunSets(member.sets).some(
      (bonus) => bonus.key === set && bonus.pieces >= 4
    )
  )?.key

function holderTests(roles: readonly RoleModel[]): HolderTest[] {
  const tests: HolderTest[] = []
  for (const { role, build } of standardBuilds(roles)) {
    // (the same rotation only: another rotation is another question)
    const byRotation = new Map<string, AgentRun[]>()
    for (const scenario of build.scenarios)
      if (scenario.quality === 'standard') {
        const rotation = scenario.run.rotation ?? ''
        byRotation.set(rotation, [
          ...(byRotation.get(rotation) ?? []),
          scenario.run,
        ])
      }
    for (const runs of byRotation.values())
      for (const set of TEAM_BUFF_SETS) {
        const best = new Map<string, AgentRun>()
        for (const run of runs) {
          const holder = holderOf(run, set)
          if (!holder) continue
          const known = best.get(holder)
          if (!known || runDps(run) > runDps(known)) best.set(holder, run)
        }
        if (best.size < 2) continue
        const [[winner, top], ...others] = [...best].sort(
          (a, b) => runDps(b[1]) - runDps(a[1])
        )
        for (const [loser, run] of others)
          tests.push({
            set,
            role,
            build,
            winner: { key: winner, dps: runDps(top), runId: top.runId },
            loser: { key: loser, dps: runDps(run), runId: run.runId },
            marginPercent: (runDps(top) / runDps(run) - 1) * 100,
          })
      }
  }
  return tests.sort(
    (a, b) => a.set.localeCompare(b.set) || b.marginPercent - a.marginPercent
  )
}

/** A teammate splits a role's needs when it is in and out of at least this many teams */
const SPLIT_TEAMS = 2
/** …and the needs differ by at least this many points on average */
const SPLIT_POINTS = 10

function energyRows(
  roles: readonly RoleModel[],
  character: string
): EnergyRow[] {
  return ROLES.flatMap((role): EnergyRow[] => {
    const points = standardBuilds(roles)
      .filter((entry) => entry.role === role)
      .flatMap(({ build }): EnergyPoint[] => {
        const needed = energyNeeded(build, character)
        return needed === undefined ? [] : [{ role, build, needed }]
      })
    if (!points.length) return []
    const mean = (list: EnergyPoint[]) =>
      list.reduce((sum, point) => sum + point.needed, 0) / list.length
    let split: { key: string; diff: number } | undefined
    const teammates = new Set(points.flatMap((point) => point.build.keys))
    teammates.delete(character)
    for (const key of teammates) {
      const inside = points.filter((p) => p.build.keys.includes(key))
      const outside = points.filter((p) => !p.build.keys.includes(key))
      if (inside.length < SPLIT_TEAMS || outside.length < SPLIT_TEAMS) continue
      const diff = mean(inside) - mean(outside)
      // (on a tie, the teammate whose presence lowers the needs: "with X, less")
      if (
        Math.abs(diff) >= SPLIT_POINTS &&
        (!split ||
          Math.abs(diff) > Math.abs(split.diff) ||
          (Math.abs(diff) === Math.abs(split.diff) &&
            (diff < split.diff || (diff === split.diff && key < split.key))))
      )
        split = { key, diff }
    }
    if (!split) return [{ role, points }]
    const { key } = split
    return [true, false].map((present) => ({
      role,
      teammate: { key, present },
      points: points.filter((p) => p.build.keys.includes(key) === present),
    }))
  })
}

const energyNeeded = (build: Build, character: string) =>
  build.best.run.members.find((member) => member.key === character)
    ?.energyNeeded

const neededBy = (run: AgentRun, character: string) =>
  run.members.find((member) => member.key === character)?.energyNeeded

/** Each member's weapon in a run, keyed by member */
const weaponsOf = (run: AgentRun) =>
  JSON.stringify(
    [...run.members]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((member) => [member.key, member.weapon ?? ''])
  )

/**
 * What the character's own constellations do to its Energy Recharge needs, line-up by line-up: two
 * house-standard runs of the line-up with the same rotation and every member holding the same
 * weapon, so the constellation is the only change (a teammate's Favonius or another weapon moves
 * the need too). The pair whose higher constellation is the line-up's best run first, else the
 * best pair; a line-up with no such pair is left out.
 */
function ownEnergy(
  roles: readonly RoleModel[],
  character: string
): OwnEnergyPoint[] {
  // (every run of a house-standard question: one with a weapon held by hand asks the same one)
  const standardRuns = (build: Build) =>
    build.scenarios
      .filter((scenario) => scenario.quality === 'standard')
      .flatMap((scenario) => scenario.samples)
      .filter((run) => neededBy(run, character) !== undefined)
  return ownConstellationPairs(roles, character).flatMap(
    ({ role, build, high }): OwnEnergyPoint[] => {
      const pairs = standardRuns(build).flatMap((low) =>
        standardRuns(high)
          .filter(
            (run) =>
              (run.rotation ?? '') === (low.rotation ?? '') &&
              weaponsOf(run) === weaponsOf(low)
          )
          .map((run) => ({ low, high: run }))
      )
      const [pair] = pairs.sort(
        (a, b) =>
          Number(b.high === high.best.run) - Number(a.high === high.best.run) ||
          Number(b.low === build.best.run) - Number(a.low === build.best.run) ||
          runDps(b.high) - runDps(a.high) ||
          runDps(b.low) - runDps(a.low)
      )
      if (!pair) return []
      return [
        {
          role,
          from: build.constellations[character] ?? 0,
          level: high.constellations[character] ?? 0,
          build,
          high,
          before: neededBy(pair.low, character)!,
          after: neededBy(pair.high, character)!,
        },
      ]
    }
  )
}

function usualWeapons(
  roles: readonly RoleModel[],
  character: string
): UsualWeapon[] {
  return ROLES.flatMap((role): UsualWeapon[] => {
    const held = standardBuilds(roles)
      .filter((entry) => entry.role === role)
      .flatMap(({ build }) => heldWeapon(build.best.run, character) ?? [])
    const counts = new Map<
      string,
      { weapon: (typeof held)[number]; teams: number }
    >()
    for (const weapon of held) {
      const id = `${weapon.key} R${weapon.refinement}`
      const known = counts.get(id) ?? { weapon, teams: 0 }
      known.teams++
      counts.set(id, known)
    }
    const top = [...counts.values()].sort((a, b) => b.teams - a.teams)[0]
    return top
      ? [{ role, ...top.weapon, teams: top.teams, of: held.length }]
      : []
  })
}

function rotationLengths(roles: readonly RoleModel[]): RotationLength[] {
  return standardBuilds(roles).flatMap(({ role, build }) => {
    const seconds = build.best.run.rotationSeconds
    return seconds && seconds > 0 ? [{ role, build, seconds }] : []
  })
}

/** The weapon a member held in a run, as its key and refinement */
export const heldWeapon = (run: AgentRun | undefined, key: string) =>
  readRunWeapon(
    run?.members.find((member) => member.key === key)?.weapon ?? null
  )

export function takeaways(
  allRuns: readonly AgentRun[],
  allComparisons: readonly AgentComparison[],
  options: {
    db: number
    character: string
    exportedAt?: string
    /** Only runs and comparisons found from this time (ISO) */
    since?: string
  }
): Takeaways {
  const { db, character, since } = options
  const from = since ? time(since) : 0
  const runs = allRuns.filter((run) => time(run.foundAt) >= from)
  const comparisons = allComparisons.filter(
    (comparison) => time(comparison.foundAt) >= from
  )
  const roles = ROLES.flatMap((role): RoleModel[] => {
    const model = teamReportModel(runs, { db, character, role })
    if (!model.runs.length) return []
    const own = modelComparisons(model, comparisons)
    return [
      {
        role,
        model,
        comparisons: own,
        path: pullPath(model, own),
      },
    ]
  })
  const copies = copyRows(roles, runs, character)
  return {
    db,
    character,
    exportedAt: options.exportedAt,
    since,
    roles,
    copies,
    swaps: swapRows(roles),
    holders: holderTests(roles),
    energy: energyRows(roles, character),
    ownEnergy: ownEnergy(roles, character),
    weapons: usualWeapons(roles, character),
    rotations: rotationLengths(roles),
    counts: {
      comparisons: new Set(
        copies.flatMap((row) =>
          row.points.flatMap((p) => (p.comparison ? [p.comparison.id] : []))
        )
      ).size,
      lineups: standardBuilds(roles).length,
    },
  }
}
