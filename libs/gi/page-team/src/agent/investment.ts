import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { signatureWeapons } from '@genshin-optimizer/gi/consts'
import {
  type ConsPoint,
  energyRelief,
  type InvestmentEval,
  type InvestmentPath,
  type InvestmentPlan,
  type InvestmentPlanProgress,
  type InvestmentState,
} from '../TeamOptimize/consInvestment'
import type { AgentContext, Args, Command } from './common'
import {
  AgentCommandError,
  CLAUDE_PANE_RUN,
  inClaudePane,
  requireTeam,
  resolveCharacter,
  wholeNumber,
} from './common'
import { comparisonBaseRun, recordComparison } from './comparisonHistory'
import type {
  AgentInvestmentOptions,
  AgentInvestmentScope,
} from './investmentPanel'
import { agentInvestmentPanel, untilInvestmentPanel } from './investmentPanel'
import { agentTeamOptPage, untilAgentTeamOpt } from './teamOptPage'
import { round } from './teamOptResult'

const PAGE_WAIT_MS = 20_000
const PANEL_WAIT_MS = 60_000
const DEFAULT_WAIT_SECONDS = 300
const MAX_WAIT_SECONDS = 1_200
/** Pulls there can be room for: 4 members, 6 constellations and 5 refinements each */
const MAX_PULLS = 44
const DEFAULT_TOP = 3
const MAX_TOP = 5

const PULL_NOTE =
  'A pull is one copy: a constellation, or one refinement of the member’s signature weapon (a new one is R1). Each budget lists the best ways to spend exactly that many pulls, by the team’s DPS; the 50/50 and pity are not counted. The paths are played with the result’s gear (every member keeps the artifacts and weapon the result found), and a path marked requirementsUnmet misses an Energy Recharge or other minimum. A path with energyRechargeLowered lowers a member’s Energy Recharge target, which the kept artifacts still carry: a Full run at those constellations can find much more (Mitya C1: +43% against +25%), so confirm it before ranking it. Each comparison is kept in the site’s Run history (comparisonId), with the Team optimize run it compares from (baseRunId).'

function readBoolean(args: Args, name: string) {
  const value = args[name]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean')
    throw new AgentCommandError(`${name}: expected true or false`)
  return value
}

function readOptions(args: Args): AgentInvestmentOptions {
  const budget = args['budget']
  const members = args['members']
  if (members !== undefined && (!Array.isArray(members) || !members.length))
    throw new AgentCommandError(
      'members: the members whose pulls are compared, e.g. ["Mitya", "Danica"]'
    )
  return {
    ...(budget !== undefined
      ? {
          budget:
            budget === 'all'
              ? 'all'
              : wholeNumber(budget, 'budget', 1, MAX_PULLS),
        }
      : {}),
    ...(members
      ? { members: (members as unknown[]).map(resolveCharacter) }
      : {}),
    signatures: readBoolean(args, 'signatures'),
    fourStars: readBoolean(args, 'fourStars'),
    autoAdapt: readBoolean(args, 'autoAdapt'),
    every: readBoolean(args, 'every'),
  }
}

type Scope = Pick<AgentInvestmentScope, 'keys' | 'baseCons' | 'baseSig'>

const signatureOf = (key: CharacterKey) =>
  signatureWeapons[key] ?? 'signature weapon'

/** What a path adds: "Mitya C0→C2 + PeakPatrolSong R0→R1 (Mitya)" */
function upgradeOf(state: InvestmentState, scope: Scope) {
  const parts = scope.keys.flatMap((key, i) => [
    ...(state.cons[i] > scope.baseCons[i]
      ? [`${key} C${scope.baseCons[i]}→C${state.cons[i]}`]
      : []),
    ...(state.sig[i] > scope.baseSig[i]
      ? [`${signatureOf(key)} R${scope.baseSig[i]}→R${state.sig[i]} (${key})`]
      : []),
  ])
  return parts.join(' + ') || 'nothing'
}

/** "Mitya 154.6% → 102.8%" for each member whose Energy Recharge target the point lowers */
function loweredOf(base: ConsPoint | undefined, point: ConsPoint | undefined) {
  return Object.fromEntries(
    energyRelief(base, point).map(({ key, from, to }) => [
      key,
      `${from}% → ${to}%`,
    ])
  )
}

function pathSummary(
  path: InvestmentPath,
  scope: Scope,
  base: InvestmentPath,
  full: boolean
) {
  const lowered = loweredOf(base.point, path.point)
  return {
    upgrade: upgradeOf(path, scope),
    dps: round(path.dps),
    gainPercent: round(path.gainPct * 100, 1),
    dpsGain: round(path.dpsGain),
    gainPerPullPercent: round(path.gainPerPull * 100, 2),
    ...(path.unmet ? { requirementsUnmet: true } : {}),
    ...(Object.keys(lowered).length ? { energyRechargeLowered: lowered } : {}),
    ...(path.rotationLabel ? { rotation: path.rotationLabel } : {}),
    ...(path.autoAdapted ? { rotationAdapted: true } : {}),
    ...(full && path.rotationText ? { rotationText: path.rotationText } : {}),
    ...(path.seconds &&
    base.seconds &&
    Math.abs(path.seconds - base.seconds) > 0.05
      ? { rotationSeconds: round(path.seconds, 2) }
      : {}),
  }
}

/** The single upgrades, member by member: each constellation and refinement on its own */
function singlesSummary(plan: InvestmentPlan, scope: Scope) {
  const loweredText = (ev: InvestmentEval) => {
    const lowered = Object.entries(loweredOf(plan.base.point, ev.point))
    return lowered.length
      ? ` (Energy Recharge target lowered: ${lowered.map(([key, text]) => `${key} ${text}`).join(', ')})`
      : ''
  }
  const gain = (ev: InvestmentEval) =>
    `${ev.dps >= plan.base.dps ? '+' : ''}${round(((ev.dps - plan.base.dps) / plan.base.dps) * 100, 1)}%${ev.unmet ? ' (requirements unmet)' : ''}${loweredText(ev)}`
  return Object.fromEntries(
    scope.keys.flatMap((key, i) => {
      const cons = Object.entries(plan.singles.cons[i] ?? {}).map(
        ([c, ev]) => [`C${c}`, gain(ev)] as const
      )
      const sig = Object.entries(plan.singles.sig[i] ?? {}).map(
        ([r, ev]) => [`${signatureOf(key)} R${r}`, gain(ev)] as const
      )
      return cons.length || sig.length
        ? [[key, Object.fromEntries([...cons, ...sig])]]
        : []
    })
  )
}

export function planSummary(
  teamId: string,
  plan: InvestmentPlan,
  scope: Scope,
  { top = DEFAULT_TOP, full = false }: { top?: number; full?: boolean } = {}
) {
  const budgets = Object.keys(plan.byBudget)
    .map(Number)
    .filter((cost) => cost >= 1 && cost <= plan.maxBudget)
    .sort((a, b) => a - b)
  const all = budgets.flatMap((cost) => plan.byBudget[cost] ?? [])
  const met = all.filter((path) => !path.unmet)
  const bestPerPull = met.reduce<InvestmentPath | undefined>(
    (best, path) =>
      !best || path.gainPerPull > best.gainPerPull ? path : best,
    undefined
  )
  return {
    teamId,
    status: 'done',
    base: {
      dps: round(plan.base.dps),
      ...(plan.base.seconds
        ? { rotationSeconds: round(plan.base.seconds, 2) }
        : {}),
      constellations: Object.fromEntries(
        scope.keys.map((key, i) => [key, scope.baseCons[i]])
      ),
      signatures: Object.fromEntries(
        scope.keys.flatMap((key, i) =>
          signatureWeapons[key]
            ? [[key, `${signatureWeapons[key]} R${scope.baseSig[i]}`]]
            : []
        )
      ),
    },
    pulls: plan.maxBudget,
    byBudget: budgets.map((cost) => {
      const [best, ...others] = plan.byBudget[cost] ?? []
      return {
        pulls: cost,
        ...(best
          ? { best: pathSummary(best, scope, plan.base, full) }
          : { note: 'No path of this many pulls was evaluated' }),
        ...(others.length && top > 1
          ? {
              others: others
                .slice(0, top - 1)
                .map((path) => pathSummary(path, scope, plan.base, full)),
            }
          : {}),
      }
    }),
    ...(bestPerPull
      ? {
          bestPerPull: {
            pulls: bestPerPull.cost,
            ...pathSummary(bestPerPull, scope, plan.base, full),
          },
        }
      : {}),
    ...(full ? { singles: singlesSummary(plan, scope) } : {}),
    ...(plan.all
      ? {
          everySet: `${plan.all.length} sets of copies played and kept in the Run history (every one up to ${plan.maxBudget} pulls)`,
        }
      : {}),
    note: PULL_NOTE,
  }
}

function progressSummary(progress: InvestmentPlanProgress | undefined) {
  if (!progress) return undefined
  return {
    phase:
      progress.phase === 'singles'
        ? 'trying each pull on its own'
        : 'combining pulls',
    done: progress.done,
    total: progress.total,
    ...(progress.cost !== undefined ? { pulls: progress.cost } : {}),
  }
}

function readTop(args: Args) {
  const top = args['top']
  return top === undefined ? DEFAULT_TOP : wholeNumber(top, 'top', 1, MAX_TOP)
}

const readFull = (args: Args) => {
  const detail = args['detail']
  if (detail !== undefined && detail !== 'compact' && detail !== 'full')
    throw new AgentCommandError('detail: "compact" or "full"')
  return detail === 'full'
}

/** Why the team's comparison panel is not on screen, from its page's run */
function noPanelReason(teamId: string) {
  const page = agentTeamOptPage(teamId)
  const state = page?.state()
  if (!state) return 'The Team optimize page did not open in the tab'
  switch (state.type) {
    case 'running':
      return 'Team optimize is still running on this team: once it is done (team_results), call run_investment'
    case 'done':
      return state.optionsRunning
        ? 'The result’s other builds are still being ranked; the Investment comparison shows once they are: call run_investment again shortly'
        : 'The Investment comparison did not show on the team’s page'
    default:
      return 'The Investment comparison compares pulls against a Team optimize result: call run_team_optimize first'
  }
}

/** Keeps the comparison in the Run history (with the run it compares from), and says which */
function keepComparison(
  context: AgentContext,
  teamId: string,
  plan: InvestmentPlan,
  scope: Scope
) {
  const page = agentTeamOptPage(teamId)?.state()
  const savedAt = page?.type === 'done' ? page.savedAt : undefined
  const comparisonId = recordComparison(
    context.database,
    teamId,
    plan,
    scope,
    savedAt
  )
  const baseRunId = comparisonBaseRun(context.database, teamId, savedAt)
  return { comparisonId, ...(baseRunId ? { baseRunId } : {}) }
}

async function openPanel(
  context: AgentContext,
  teamId: string,
  waitMs: number
) {
  const { navigate, route } = context
  const path = `/teams/${teamId}/optimize`
  if (route() !== path) navigate(path)
  await untilAgentTeamOpt(() => agentTeamOptPage(teamId), PAGE_WAIT_MS)
  const page = agentTeamOptPage(teamId)?.state()
  if (page && page.type !== 'done' && page.type !== 'running')
    throw new AgentCommandError(noPanelReason(teamId))
  const panel = await untilInvestmentPanel(
    () => agentInvestmentPanel(teamId),
    page?.type === 'done' ? waitMs : PAGE_WAIT_MS
  )
  if (!panel) throw new AgentCommandError(noPanelReason(teamId))
  return panel
}

/**
 * Runs the Investment comparison on the team's page (under its Team optimize result): which extra
 * pulls (constellations, signature refinements) raise the team's DPS most, for each pull budget
 */
export const runInvestment: Command = async (context, args) => {
  const teamId = requireTeam(context.database, args)
  const options = readOptions(args)
  const top = readTop(args)
  const full = readFull(args)
  const wait = args['waitSeconds']
  if (wait !== undefined && typeof wait !== 'number')
    throw new AgentCommandError('waitSeconds: a number of seconds')
  // (its evaluations run Team optimize's workers)
  if (inClaudePane()) throw new AgentCommandError(CLAUDE_PANE_RUN)
  const waitMs =
    Math.min(MAX_WAIT_SECONDS, Math.max(0, wait ?? DEFAULT_WAIT_SECONDS)) * 1000
  const started = Date.now()
  const panel = await openPanel(
    context,
    teamId,
    Math.min(waitMs, PANEL_WAIT_MS)
  )
  if (panel.view().running)
    throw new AgentCommandError(
      'A comparison is already running on this team: call investment_results to follow it'
    )
  const keys = panel.view().scope.keys
  const outside = options.members?.filter((key) => !keys.includes(key))
  if (outside?.length)
    throw new AgentCommandError(`${outside.join(', ')} not in this team`)
  const { scope, done } = panel.start(options)
  if (scope.budget <= 0)
    throw new AgentCommandError(
      'No pull to compare: the members compared are C6 with their signature at R5 (or have none), are free 5★, or are 4★ with fourStars off. Give other members, or signatures: true / fourStars: true.'
    )
  const left = Math.max(0, waitMs - (Date.now() - started))
  const outcome = await Promise.race([
    done,
    new Promise<'waiting'>((resolve) =>
      setTimeout(() => resolve('waiting'), left)
    ),
  ])
  if (outcome === 'waiting')
    return {
      teamId,
      status: 'running',
      pulls: scope.budget,
      progress: progressSummary(
        (agentInvestmentPanel(teamId) ?? panel).view().progress
      ),
      note: 'Still comparing in the tab: call investment_results for the plan once it is done',
    }
  if (outcome === undefined)
    throw new AgentCommandError(
      'The comparison was stopped (the page changed, or another comparison started)'
    )
  if (typeof outcome === 'string')
    throw new AgentCommandError(`The comparison failed: ${outcome}`)
  const asked = typeof options.budget === 'number' ? options.budget : 0
  return {
    ...planSummary(teamId, outcome, scope, { top, full }),
    ...keepComparison(context, teamId, outcome, scope),
    ...(scope.budget < asked
      ? {
          budgetNote: `${asked} pulls asked: these members have room for ${scope.budget}`,
        }
      : {}),
  }
}

/** The team's Investment comparison as its page shows it: running, done, or none yet */
export const investmentResults: Command = (context, args) => {
  const teamId = requireTeam(context.database, args)
  const top = readTop(args)
  const full = readFull(args)
  const panel = agentInvestmentPanel(teamId)
  if (!panel)
    return {
      teamId,
      status: 'none',
      note: 'The team’s Investment comparison is not on screen: call run_investment (its results are kept only while the team’s page shows the same Team optimize result)',
    }
  const view = panel.view()
  if (view.running)
    return {
      teamId,
      status: 'running',
      pulls: view.scope.budget,
      progress: progressSummary(view.progress),
    }
  if (view.error) return { teamId, status: 'error', message: view.error }
  if (!view.plan)
    return {
      teamId,
      status: 'none',
      note: 'No comparison yet for this result: call run_investment',
    }
  return {
    ...planSummary(teamId, view.plan, view.scope, { top, full }),
    ...keepComparison(context, teamId, view.plan, view.scope),
  }
}
