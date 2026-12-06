import {
  type AgentComparison,
  type AgentComparisonPath,
  type AgentRun,
  comparisonChanges,
  comparisonLadder,
} from '@genshin-optimizer/gi/ui'

/**
 * The Pull path report's data: each Investment comparison (the latest one for each team and
 * starting point) as an order to pull in, one copy at a time, with the best way to spend each
 * budget and what every single copy is worth on its own.
 */

export type PullChange = ReturnType<typeof comparisonChanges>[number]

export interface PlanPath {
  pulls: number
  path: AgentComparisonPath
  /** What it adds to the step before it (the ladder) or to the base (a budget's best) */
  changes: PullChange[]
  dps: number
  /** Over the base, in percent */
  gainPercent: number
  unmet: boolean
}

export interface PlanStep extends PlanPath {
  /** What this one pull adds, in percent of the base */
  addsPercent: number
}

export interface PlanBudget {
  best: PlanPath
  /** The next best ways to spend it */
  others: PlanPath[]
  /** Its best is the ladder's step for the same pulls */
  onLadder: boolean
}

export interface PlanSingle {
  kind: 'cons' | 'sig'
  level: number
  dps: number
  gainPercent: number
  unmet: boolean
}

export interface Plan {
  id: string
  comparison: AgentComparison
  /** The run it compared from, when the agent kept it */
  baseRun?: AgentRun
  /** Older comparisons of the same team and starting point it replaces */
  replaces: string[]
  steps: PlanStep[]
  budgets: PlanBudget[]
  /** The best gain per pull among every budget's paths that meet the requirements */
  bestPerPull?: PlanPath
  /** Each member's copies on their own */
  singles: { key: string; signature: string | null; items: PlanSingle[] }[]
}

const gainOf = (comparison: AgentComparison, dps: number) =>
  comparison.base.dps ? (dps / comparison.base.dps - 1) * 100 : 0

const time = (iso: string | undefined) => Date.parse(iso ?? '') || 0

const startOf = (comparison: AgentComparison) =>
  JSON.stringify([
    comparison.db,
    comparison.teamId,
    comparison.keys,
    comparison.base.cons,
    comparison.base.sig,
  ])

const sameDraw = (a: AgentComparisonPath, b: AgentComparisonPath) =>
  a.cons.join() === b.cons.join() && a.sig.join() === b.sig.join()

export function planOf(
  comparison: AgentComparison,
  runs: readonly AgentRun[] = [],
  replaces: string[] = []
): Plan {
  const planPath = (
    path: AgentComparisonPath,
    from: Pick<AgentComparisonPath, 'cons' | 'sig'>
  ): PlanPath => ({
    pulls: path.cost,
    path,
    changes: comparisonChanges(comparison, from, path),
    dps: path.dps,
    gainPercent: gainOf(comparison, path.dps),
    unmet: !!path.unmet,
  })

  const ladder = comparisonLadder(comparison)
  const steps = ladder.map((path, i): PlanStep => {
    const from = i ? ladder[i - 1] : comparison.base
    const step = planPath(path, from)
    return {
      ...step,
      addsPercent:
        step.gainPercent -
        gainOf(comparison, i ? ladder[i - 1].dps : comparison.base.dps),
    }
  })

  const budgets = comparison.byBudget.flatMap(({ pulls, paths }) => {
    const best = paths.find((path) => !path.unmet) ?? paths[0]
    if (!best) return []
    const step = ladder[pulls - 1]
    return [
      {
        best: planPath(best, comparison.base),
        others: paths
          .filter((path) => path !== best)
          .slice(0, 2)
          .map((path) => planPath(path, comparison.base)),
        onLadder: !!step && sameDraw(step, best),
      },
    ]
  })

  let bestPerPull: PlanPath | undefined
  for (const { best, others } of budgets)
    for (const path of [best, ...others])
      if (
        !path.unmet &&
        path.pulls > 0 &&
        (!bestPerPull ||
          path.gainPercent / path.pulls >
            bestPerPull.gainPercent / bestPerPull.pulls)
      )
        bestPerPull = path

  const singles = comparison.keys.map((key, i) => {
    const { cons, sig } = comparison.singles[i] ?? { cons: {}, sig: {} }
    const items = (
      [
        ['cons', cons],
        ['sig', sig],
      ] as const
    ).flatMap(([kind, levels]) =>
      Object.entries(levels)
        .map(([level, single]) => ({
          kind,
          level: Number(level),
          dps: single.dps,
          gainPercent: gainOf(comparison, single.dps),
          unmet: !!single.unmet,
        }))
        .sort((a, b) => a.level - b.level)
    )
    return { key: key as string, signature: comparison.signatures[i], items }
  })

  return {
    id: comparison.id,
    comparison,
    baseRun:
      comparison.resultSavedAt === undefined
        ? undefined
        : runs.find(
            (run) =>
              run.db === comparison.db &&
              run.teamId === comparison.teamId &&
              run.savedAt === comparison.resultSavedAt
          ),
    replaces,
    steps,
    budgets,
    bestPerPull,
    singles,
  }
}

/**
 * The plans to show: for each team and starting point (members, constellations, refinements)
 * the latest comparison, newest first
 */
export function pullPlans(
  comparisons: readonly AgentComparison[],
  runs: readonly AgentRun[],
  db: number
): Plan[] {
  const byStart = new Map<string, AgentComparison[]>()
  for (const comparison of comparisons.filter((c) => c.db === db)) {
    const key = startOf(comparison)
    byStart.set(key, [...(byStart.get(key) ?? []), comparison])
  }
  return [...byStart.values()]
    .map((list) => {
      list.sort((a, b) => time(b.foundAt) - time(a.foundAt))
      return planOf(
        list[0],
        runs,
        list.slice(1).map((comparison) => comparison.id)
      )
    })
    .sort((a, b) => time(b.comparison.foundAt) - time(a.comparison.foundAt))
}
