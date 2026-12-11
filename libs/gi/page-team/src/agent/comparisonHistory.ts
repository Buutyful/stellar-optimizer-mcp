import { signatureWeapons } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import {
  type AgentComparison,
  type AgentComparisonPath,
  loadAgentRuns,
  MAX_AGENT_COMPARISONS,
  saveAgentRuns,
} from '@genshin-optimizer/gi/ui'
import {
  type ConsPoint,
  energyRelief,
  type InvestmentEval,
  type InvestmentPath,
  type InvestmentPlan,
} from '../TeamOptimize/consInvestment'
import type { AgentInvestmentScope } from './investmentPanel'

// The Investment comparisons the agent has seen, kept in this browser with its Team optimize runs
// (gi/ui agentRuns.ts), where the Run history page shows them: a team's page keeps only its latest
// one, and only while it shows the same result.

/** Paths kept per pull budget, best first (enough to follow one pull at a time) */
const KEPT_PATHS = 5

/** The comparisons kept in this session, by plan: one read again is the same one */
const kept = new WeakMap<InvestmentPlan, string>()

const hundredths = (value: number) => Math.round(value * 100) / 100

/** The members whose Energy Recharge target a point lowers from the base, as stored */
function energyLowered(
  base: ConsPoint | undefined,
  point: ConsPoint | undefined
) {
  const relief = energyRelief(base, point)
  return relief.length
    ? {
        energyLowered: Object.fromEntries(
          relief.map(({ key, from, to }) => [key, [from, to]])
        ) as AgentComparisonPath['energyLowered'],
      }
    : {}
}

function pathOf(path: InvestmentPath, base?: ConsPoint): AgentComparisonPath {
  return {
    cons: [...path.cons],
    sig: [...path.sig],
    cost: path.cost,
    dps: Math.round(path.dps),
    ...(path.unmet ? { unmet: true } : {}),
    ...(path.rotationLabel ? { rotation: path.rotationLabel } : {}),
    ...(path.seconds ? { seconds: hundredths(path.seconds) } : {}),
    ...energyLowered(base, path.point),
  }
}

const singlesOf = (
  evals: Record<number, InvestmentEval> | undefined,
  base: ConsPoint | undefined
) =>
  Object.fromEntries(
    Object.entries(evals ?? {}).map(([level, ev]) => [
      level,
      {
        dps: Math.round(ev.dps),
        ...(ev.unmet ? { unmet: true } : {}),
        ...energyLowered(base, ev.point),
      },
    ])
  )

/**
 * Keeps a comparison the agent saw (once per comparison), and gives its id. `resultSavedAt` is
 * when the Team optimize result it compares from was saved: the run kept for that result.
 */
export function recordComparison(
  database: ArtCharDatabase,
  teamId: string,
  plan: InvestmentPlan,
  scope: Pick<AgentInvestmentScope, 'keys' | 'baseCons' | 'baseSig'>,
  resultSavedAt: number | undefined,
  now = Date.now()
): string {
  const known = kept.get(plan)
  if (known) return known
  const byBudget = Object.keys(plan.byBudget)
    .map(Number)
    .filter((cost) => cost >= 1 && cost <= plan.maxBudget)
    .sort((a, b) => a - b)
    .map((cost) => ({
      pulls: cost,
      paths: (plan.byBudget[cost] ?? [])
        .slice(0, KEPT_PATHS)
        .map((path) => pathOf(path, plan.base.point)),
    }))
  const stored = loadAgentRuns()
  // (the same comparison read again once this page reloaded)
  const same = stored.comparisons?.find(
    (comparison) =>
      comparison.db === database.dbIndex &&
      comparison.teamId === teamId &&
      comparison.resultSavedAt === resultSavedAt &&
      JSON.stringify(comparison.byBudget) === JSON.stringify(byBudget)
  )
  if (same) {
    kept.set(plan, same.id)
    return same.id
  }
  const next = stored.nextComparison ?? 1
  const comparison: AgentComparison = {
    id: `i${next}`,
    db: database.dbIndex,
    teamId,
    teamName: database.teams.get(teamId)?.name,
    foundAt: new Date(now).toISOString(),
    ...(resultSavedAt !== undefined ? { resultSavedAt } : {}),
    keys: [...scope.keys],
    signatures: scope.keys.map((key) => signatureWeapons[key] ?? null),
    base: {
      cons: [...scope.baseCons],
      sig: [...scope.baseSig],
      dps: Math.round(plan.base.dps),
      ...(plan.base.seconds ? { seconds: hundredths(plan.base.seconds) } : {}),
    },
    pulls: plan.maxBudget,
    byBudget,
    singles: scope.keys.map((_, i) => ({
      cons: singlesOf(plan.singles.cons[i], plan.base.point),
      sig: singlesOf(plan.singles.sig[i], plan.base.point),
    })),
    ...(plan.all?.length
      ? { points: plan.all.map((path) => pathOf(path, plan.base.point)) }
      : {}),
  }
  stored.nextComparison = next + 1
  stored.comparisons = [...(stored.comparisons ?? []), comparison].slice(
    -MAX_AGENT_COMPARISONS
  )
  saveAgentRuns(stored)
  kept.set(plan, comparison.id)
  return comparison.id
}

/** The Team optimize run kept for the result a comparison compares from */
export function comparisonBaseRun(
  database: ArtCharDatabase,
  teamId: string,
  resultSavedAt: number | undefined
) {
  if (resultSavedAt === undefined) return undefined
  return loadAgentRuns().runs.find(
    (run) =>
      run.db === database.dbIndex &&
      run.teamId === teamId &&
      run.savedAt === resultSavedAt
  )?.runId
}
