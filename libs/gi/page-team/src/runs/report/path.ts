import {
  hasFreeConstellation,
  isLimitedFiveStar,
} from '@genshin-optimizer/engine/optimizers/kqm'
import {
  type CharacterKey,
  signatureWeapons,
} from '@genshin-optimizer/gi/consts'
import {
  type AgentComparison,
  type AgentRun,
  readRunWeapon,
} from '@genshin-optimizer/gi/ui'
import { type Build, membersByDamage } from './model'
import { pullPlans } from './plans'

/**
 * The pull path: from the character's cheapest team (its free team), the next pull that adds the
 * most team DPS per pull, one step at a time, with the other pulls at each step. A pull is any
 * copy: a new limited 5★, a constellation or a signature refinement, so new characters and copies
 * are ranked together. A step takes one to three pulls of one character or weapon: more than one
 * for copies that add little before a strong one (C1 then C2, or a new 5★ that only helps
 * from C2: C0 to C2, three pulls).
 *
 * The teams come from the house-standard runs (each line-up at its constellations) and the
 * Investment comparisons (each way they spent pulls from a run, and each copy on its own).
 */

/** The account stops growing at this many pulls */
export const PATH_PULLS = 7
/** Least gain per pull for a step, in percent */
export const PATH_MIN_PER_PULL = 3
const STEP_PULLS = 3
const ALTERNATIVES = 6

/** Copies owned: `c:Key` a character's constellation, `w:Key` a weapon's refinement */
export type Account = Map<string, number>

export interface PathTeam {
  /** Members, the one dealing the most damage first */
  keys: string[]
  constellations: Record<string, number>
  dps: number
  /** The run it stands for, or the comparison that measured it */
  runId?: string
  comparisonId?: string
  /** What an account needs to field it */
  needs: Account
  /** For a comparison's team: the copies it changed from its run, as `needs` keys and levels */
  copies?: [string, number][]
  /** For a comparison's team: its run's DPS and copies, which the estimate kept the gear of */
  base?: { dps: number; needs: Account }
  /** For a comparison's team: members whose Energy Recharge target its copies lower (from, to) */
  energyLowered?: Partial<Record<string, [number, number]>>
}

export interface PathPull {
  kind: 'character' | 'weapon'
  key: string
  /** The level owned before (−1: none) and the one reached */
  from: number
  to: number
  pulls: number
  /** The best team once pulled */
  team: PathTeam
  /** Over the team before the pull, in percent */
  gainPercent: number
  perPull: number
}

export interface PathStep extends PathPull {
  /** Pulls in all, once this one is made */
  total: number
  /** The other pulls at this step, the most per pull first */
  alternatives: PathPull[]
}

export interface PullPath {
  start: { team: PathTeam; pulls: number; alternatives: PathTeam[] }
  steps: PathStep[]
  /** Why it stops: the pulls it goes to, no pull adds enough, or none measured further */
  end: 'pulls' | 'gain' | 'measured'
}

/** (a key the game data does not know, from an imported file, costs nothing) */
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

/** An account's pulls, as runCost counts a team's: the free constellation event's one less */
export function accountCost(account: Account) {
  let cost = 0
  let free = false
  for (const [unit, level] of account) {
    if (!unit.startsWith('c:')) {
      cost += level
      continue
    }
    cost += 1 + level
    if (!free && level > 0 && freeConstellation(unit.slice(2))) {
      cost -= 1
      free = true
    }
  }
  return cost
}

function merge(a: Account, b: Account): Account {
  const out = new Map(a)
  for (const [unit, level] of b)
    out.set(unit, Math.max(level, out.get(unit) ?? -1))
  return out
}

/** What a run's team needs: its limited 5★ at their constellations, their signatures held */
function needsOfRun(run: AgentRun): Account {
  const needs: Account = new Map()
  const keys = run.members.map((m) => m.key as string).filter(limited)
  const signatures = new Set<string>(
    keys.flatMap((key) => signatureWeapons[key as CharacterKey] ?? [])
  )
  for (const key of keys)
    needs.set(
      `c:${key}`,
      (run.constellations as Record<string, number>)[key] ?? 0
    )
  for (const { weapon } of run.members) {
    const held = readRunWeapon(weapon)
    if (held && signatures.has(held.key))
      needs.set(
        `w:${held.key}`,
        Math.max(held.refinement, needs.get(`w:${held.key}`) ?? 0)
      )
  }
  return needs
}

const consOf = (run: AgentRun) =>
  Object.fromEntries(
    run.members.map((m) => [
      m.key as string,
      (run.constellations as Record<string, number>)[m.key] ?? 0,
    ])
  )

export function buildTeam(build: Build): PathTeam {
  return {
    keys: build.keys,
    constellations: build.constellations,
    dps: build.best.dps,
    runId: build.best.run.runId,
    needs: needsOfRun(build.best.run),
  }
}

/** Each way a comparison spent pulls, and each copy on its own, as a team */
function comparisonTeams(
  comparison: AgentComparison,
  baseRun: AgentRun | undefined
): PathTeam[] {
  const { keys, base, signatures } = comparison
  const members = baseRun
    ? membersByDamage(baseRun).map((i) => baseRun.members[i].key as string)
    : keys.map(String)
  const baseCons: Record<string, number> = baseRun
    ? consOf(baseRun)
    : Object.fromEntries(keys.map((key, i) => [key, base.cons[i] ?? 0]))
  const baseNeeds = baseRun ? needsOfRun(baseRun) : new Map<string, number>()
  const team = (
    cons: number[],
    sig: number[],
    dps: number,
    energyLowered?: Partial<Record<string, [number, number]>>
  ) => {
    const needs = new Map(baseNeeds)
    const constellations = { ...baseCons }
    const copies: [string, number][] = []
    for (const [i, key] of keys.entries()) {
      // (a standard or 4★ member's copies are not pulls this path counts; it may hold its
      // signature from the start, as the Traveler holds the free Exaiphanes Blade)
      if (!limited(key)) {
        if (cons[i] !== base.cons[i] || (sig[i] ?? 0) !== (base.sig[i] ?? 0))
          return undefined
        continue
      }
      constellations[key] = cons[i]
      needs.set(`c:${key}`, cons[i])
      if (cons[i] !== base.cons[i]) copies.push([`c:${key}`, cons[i]])
      const signature = signatures[i]
      if (!signature) continue
      if (sig[i] > 0) needs.set(`w:${signature}`, sig[i])
      else needs.delete(`w:${signature}`)
      if ((sig[i] ?? 0) !== (base.sig[i] ?? 0))
        copies.push([`w:${signature}`, sig[i]])
    }
    return {
      keys: members,
      constellations,
      dps,
      comparisonId: comparison.id,
      needs,
      copies,
      base: { dps: base.dps, needs: baseNeeds },
      ...(energyLowered ? { energyLowered } : {}),
    }
  }
  const out: (PathTeam | undefined)[] = []
  for (const paths of [
    ...comparison.byBudget.map(({ paths }) => paths),
    comparison.points ?? [],
  ])
    for (const path of paths)
      if (!path.unmet)
        out.push(team(path.cons, path.sig, path.dps, path.energyLowered))
  comparison.singles.forEach((single, i) => {
    for (const [level, value] of Object.entries(single.cons))
      if (!value.unmet)
        out.push(
          team(
            base.cons.map((c, j) => (j === i ? Number(level) : c)),
            base.sig,
            value.dps,
            value.energyLowered
          )
        )
    for (const [level, value] of Object.entries(single.sig))
      if (!value.unmet)
        out.push(
          team(
            base.cons,
            base.sig.map((s, j) => (j === i ? Number(level) : s)),
            value.dps,
            value.energyLowered
          )
        )
  })
  // (a path is also among the points, and a copy alone among the paths)
  const seen = new Set<string>()
  return out.filter((t): t is PathTeam => {
    if (!t || seen.has(teamKey(t))) return false
    seen.add(teamKey(t))
    return true
  })
}

const lineupOf = (team: PathTeam) =>
  JSON.stringify(
    [...team.keys].sort().map((key) => [key, team.constellations[key] ?? 0])
  )

/** Members, constellations and signature refinements: two teams with the same key are one */
export const teamKey = (team: PathTeam) =>
  JSON.stringify([
    JSON.parse(lineupOf(team)),
    [...team.needs].filter(([unit]) => unit.startsWith('w:')).sort(),
  ])

/**
 * The teams the model's comparisons measured (each way they spent pulls, each copy on its own),
 * with the model's character when it has one; with a role, only from the model's runs
 */
export function comparedTeams(
  model: {
    runs: readonly AgentRun[]
    db: number
    character?: string
    role?: string
  },
  comparisons: readonly AgentComparison[]
): PathTeam[] {
  const { character } = model
  return pullPlans(comparisons, model.runs, model.db)
    .filter(
      (plan) =>
        (!character ||
          plan.comparison.keys.includes(character as CharacterKey)) &&
        (!model.role || !!plan.baseRun)
    )
    .flatMap((plan) => comparisonTeams(plan.comparison, plan.baseRun))
    .filter((team) => !character || team.keys.includes(character))
}

/** The best team each pull from this account can field, the most per pull first */
export function pullsFrom(
  account: Account,
  dps: number,
  teams: readonly PathTeam[]
): PathPull[] {
  const cost = accountCost(account)
  const upgrades = new Map<string, { unit: string; to: number }>()
  for (const team of teams) {
    const raised = [...team.needs].filter(
      ([unit, level]) => level > (account.get(unit) ?? -1)
    )
    if (raised.length !== 1) continue
    const [unit, to] = raised[0]
    upgrades.set(`${unit}=${to}`, { unit, to })
  }
  const pulls: PathPull[] = []
  for (const { unit, to } of upgrades.values()) {
    const next = merge(account, new Map([[unit, to]]))
    const nextCost = accountCost(next)
    const spent = nextCost - cost
    if (spent < 1 || spent > STEP_PULLS) continue
    let best: PathTeam | undefined
    for (const team of teams)
      if (
        accountCost(merge(next, team.needs)) === nextCost &&
        (!best || team.dps > best.dps)
      )
        best = team
    if (!best || best.dps <= dps) continue
    const gainPercent = (best.dps / dps - 1) * 100
    pulls.push({
      kind: unit.startsWith('c:') ? 'character' : 'weapon',
      key: unit.slice(2),
      from: account.get(unit) ?? -1,
      to,
      pulls: spent,
      team: best,
      gainPercent,
      perPull: gainPercent / spent,
    })
  }
  return pulls.sort(
    (a, b) => b.perPull - a.perPull || b.gainPercent - a.gainPercent
  )
}

/**
 * The pull path of the model's character (or of every team measured, without one), from the
 * measured teams and the comparisons of the model's database
 */
export function pullPath(
  model: {
    builds: readonly Build[]
    runs: readonly AgentRun[]
    db: number
    character?: string
  },
  comparisons: readonly AgentComparison[]
): PullPath | undefined {
  const { character } = model
  const teams: PathTeam[] = [
    ...model.builds
      .filter((build) => build.rank)
      .map(buildTeam)
      .filter((team) => !character || team.keys.includes(character)),
    ...comparedTeams(model, comparisons),
  ]
  if (!teams.length) return undefined

  const cheapest = Math.min(...teams.map((team) => accountCost(team.needs)))
  const starts: PathTeam[] = []
  for (const team of teams
    .filter((t) => accountCost(t.needs) === cheapest)
    .sort((a, b) => b.dps - a.dps))
    if (!starts.some((s) => lineupOf(s) === lineupOf(team))) starts.push(team)
  const [first, ...others] = starts

  let account = new Map(first.needs)
  let current = first
  let total = cheapest
  const steps: PathStep[] = []
  let end: PullPath['end'] = 'measured'
  for (;;) {
    if (total >= PATH_PULLS) {
      end = 'pulls'
      break
    }
    const [best, ...rest] = pullsFrom(account, current.dps, teams)
    if (!best) break
    if (best.perPull < PATH_MIN_PER_PULL) {
      end = 'gain'
      break
    }
    account = merge(
      account,
      new Map([
        [`${best.kind === 'character' ? 'c' : 'w'}:${best.key}`, best.to],
      ])
    )
    total += best.pulls
    steps.push({ ...best, total, alternatives: rest.slice(0, ALTERNATIVES) })
    current = best.team
  }
  return {
    start: {
      team: first,
      pulls: cheapest,
      alternatives: others.slice(0, ALTERNATIVES),
    },
    steps,
    end,
  }
}
