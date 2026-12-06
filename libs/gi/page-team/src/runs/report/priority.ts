import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import { type Plan, pullPlans } from './plans'

/**
 * The Pull priority sheet's data: for each character an Investment comparison measured, which of
 * its copies (constellations, signature refinements) to pull and in what order, in the team where
 * it was measured best, and the same copies in its other teams.
 *
 * Each copy is measured on its own (the other members as the team started). The stops are the
 * copies worth stopping at: from where the character starts, the one that adds the most per pull,
 * then from there the next, and so on (a constellation that adds little on its own, such as C1
 * before a strong C2, is passed through). The order puts the constellation and signature stops
 * together, the most per pull first.
 */

export type CopyKind = 'cons' | 'sig'

export interface CopyValue {
  kind: CopyKind
  /** The constellation or refinement reached */
  level: number
  /** Pulls from where the character starts */
  pulls: number
  dps: number
  /** Over the team as it starts, in percent */
  gainPercent: number
  /** Misses an Energy Recharge or other minimum */
  unmet: boolean
  /** One of the stops worth pulling for */
  stop: boolean
}

export interface PriorityStep {
  kind: CopyKind
  /** The level before the step and the one it reaches */
  from: number
  level: number
  /** Pulls the step takes */
  pulls: number
  /** What it adds, in percent of the team as it starts */
  addsPercent: number
  /** Over the team as it starts, once reached */
  gainPercent: number
  perPull: number
}

/** A character in one team: its copies' values there */
export interface Lineup {
  plan: Plan
  /** The character's place in the comparison */
  index: number
  baseCons: number
  baseSig: number
  signature: string | null
  cons: CopyValue[]
  sig: CopyValue[]
  /** Constellation stops, then signature stops (each in pull order) */
  consSteps: PriorityStep[]
  sigSteps: PriorityStep[]
}

export interface CharacterPriority {
  key: string
  /** The team where the character's base DPS is highest among those with the most copies measured */
  main: Lineup
  /** Its pull order there */
  order: PriorityStep[]
  /** The same character in its other teams */
  others: Lineup[]
}

/** Least gain per pull for a stop, in percent of the team as it starts */
const MIN_PER_PULL = 0.1

function stopsOf(kind: CopyKind, base: number, items: CopyValue[]) {
  const steps: PriorityStep[] = []
  let at = { level: base, pulls: 0, gainPercent: 0 }
  for (;;) {
    let best: CopyValue | undefined
    let slope = MIN_PER_PULL
    for (const item of items) {
      if (item.unmet || item.pulls <= at.pulls) continue
      const s = (item.gainPercent - at.gainPercent) / (item.pulls - at.pulls)
      if (s > slope + 1e-9) {
        best = item
        slope = s
      }
    }
    if (!best) return steps
    best.stop = true
    steps.push({
      kind,
      from: at.level,
      level: best.level,
      pulls: best.pulls - at.pulls,
      addsPercent: best.gainPercent - at.gainPercent,
      gainPercent: best.gainPercent,
      perPull: slope,
    })
    at = best
  }
}

function lineupOf(plan: Plan, index: number): Lineup | undefined {
  const { comparison } = plan
  const single = plan.singles[index]
  if (!single) return undefined
  const baseCons = comparison.base.cons[index] ?? 0
  const baseSig = comparison.base.sig[index] ?? 0
  const values = (kind: CopyKind, base: number) =>
    single.items
      .filter((item) => item.kind === kind && item.level > base)
      .map(
        (item): CopyValue => ({
          kind,
          level: item.level,
          pulls: item.level - base,
          dps: item.dps,
          gainPercent: item.gainPercent,
          unmet: item.unmet,
          stop: false,
        })
      )
  const cons = values('cons', baseCons)
  const sig = values('sig', baseSig)
  if (!cons.length && !sig.length) return undefined
  return {
    plan,
    index,
    baseCons,
    baseSig,
    signature: comparison.signatures[index] ?? null,
    cons,
    sig,
    consSteps: stopsOf('cons', baseCons, cons),
    sigSteps: stopsOf('sig', baseSig, sig),
  }
}

/** Both tracks' stops together, the most per pull first (each track keeps its own order) */
function mergeSteps(a: PriorityStep[], b: PriorityStep[]) {
  const order: PriorityStep[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length)
    if (j >= b.length || (i < a.length && a[i].perPull >= b[j].perPull))
      order.push(a[i++])
    else order.push(b[j++])
  return order
}

const measured = (lineup: Lineup) => lineup.cons.length + lineup.sig.length

/** The same members at the same starting constellations: one team, whatever its rotation */
const sameStart = (a: Lineup, b: Lineup) => {
  const key = (l: Lineup) =>
    JSON.stringify(
      l.plan.comparison.keys
        .map((k, i) => [
          k,
          l.plan.comparison.base.cons[i],
          l.plan.comparison.base.sig[i],
        ])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])))
    )
  return key(a) === key(b)
}

/** Each character's pull priority, the characters with the best team first */
export function pullPriorities(
  comparisons: readonly AgentComparison[],
  runs: readonly AgentRun[],
  db: number,
  character?: string
): CharacterPriority[] {
  const plans = pullPlans(comparisons, runs, db)
  const byCharacter = new Map<string, Lineup[]>()
  for (const plan of plans)
    plan.comparison.keys.forEach((key, index) => {
      if (character && key !== character) return
      const lineup = lineupOf(plan, index)
      if (lineup)
        byCharacter.set(key, [...(byCharacter.get(key) ?? []), lineup])
    })
  return [...byCharacter]
    .map(([key, list]): CharacterPriority => {
      // (one per team and start: the one with the most copies measured, then the latest)
      const kept: Lineup[] = []
      for (const lineup of list) {
        const twin = kept.findIndex((k) => sameStart(k, lineup))
        if (twin < 0) kept.push(lineup)
        else if (measured(lineup) > measured(kept[twin])) kept[twin] = lineup
      }
      kept.sort(
        (a, b) =>
          measured(b) - measured(a) ||
          b.plan.comparison.base.dps - a.plan.comparison.base.dps
      )
      const [main, ...others] = kept
      return {
        key,
        main,
        order: mergeSteps(main.consSteps, main.sigSteps),
        others: others.sort(
          (a, b) => b.plan.comparison.base.dps - a.plan.comparison.base.dps
        ),
      }
    })
    .sort(
      (a, b) =>
        b.main.plan.comparison.base.dps - a.main.plan.comparison.base.dps
    )
}
