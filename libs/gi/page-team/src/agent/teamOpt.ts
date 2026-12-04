import type {
  TeamOptResult,
  TeamOptStatus,
} from '@genshin-optimizer/engine/optimizers/team'
import type { ArtCharDatabase, TeamOpt } from '@genshin-optimizer/gi/db'
import {
  consKey,
  readStored,
  rotationIdOf,
} from '../TeamOptimize/rotationStore'
import type { TeamOptRunState } from '../TeamOptimize/useTeamOptRun'
import type { AgentContext, Command } from './common'
import {
  AgentCommandError,
  CLAUDE_PANE_RUN,
  inClaudePane,
  optionalText,
  requireTeam,
} from './common'
import { labelNextRun, recordRun } from './runHistory'
import { agentTeamOptPage, untilAgentTeamOpt } from './teamOptPage'
import type { Detail } from './teamOptResult'
import { progressSummary, readDetail, resultSummary } from './teamOptResult'

export { teamOptions } from './teamOptions'

const PAGE_WAIT_MS = 20_000
const REPLAY_WAIT_MS = 60_000
const DEFAULT_WAIT_SECONDS = 240
const MAX_WAIT_SECONDS = 1_200

/** A done result for the agent, kept for compare_runs (its run id with it) */
function doneSummary(
  context: AgentContext,
  teamId: string,
  result: TeamOptResult,
  teamOpt: TeamOpt,
  found: { savedAt?: number; searchSeconds: number; rankingRunning: boolean },
  detail: Detail
) {
  const summary = resultSummary(context, teamId, result, teamOpt, found, detail)
  const runId = recordRun(
    context.database,
    teamId,
    summary,
    teamOpt,
    found.savedAt
  )
  return { runId, ...summary }
}

function stateSummary(
  context: AgentContext,
  teamId: string,
  state: TeamOptRunState,
  detail: Detail,
  progress?: TeamOptStatus
) {
  switch (state.type) {
    case 'idle':
      return {
        teamId,
        status: 'none',
        note: 'No result yet: call run_team_optimize',
      }
    case 'running':
      return {
        teamId,
        status: 'running',
        progress: progress && progressSummary(progress),
      }
    case 'error':
      return {
        teamId,
        status: 'error',
        message: state.message,
        setRulesUnmet: state.setRulesUnmet,
        requirementsUnmet: state.requirementsUnmet,
      }
    case 'done':
      return {
        ...doneSummary(
          context,
          teamId,
          state.result,
          state.teamOpt,
          {
            savedAt: state.savedAt,
            searchSeconds: state.seconds,
            rankingRunning: !!state.optionsRunning,
          },
          detail
        ),
        ...(state.optionsError ? { rankingError: state.optionsError } : {}),
      }
  }
}

/**
 * Whether the team's rotation was last played at the constellations its members (on their own
 * gear) have now: the page plays it again when one changes (`useRotationWriter`)
 */
function rotationAtConstellations(database: ArtCharDatabase, teamId: string) {
  const stored = readStored(database, consKey(rotationIdOf(teamId, false)))
  if (stored === null) return true
  let played: Partial<Record<string, number>>
  try {
    played = JSON.parse(stored)
  } catch {
    return true
  }
  return (database.teams.get(teamId)?.loadoutData ?? []).every((datum) => {
    const teamChar = datum && database.teamChars.get(datum.teamCharId)
    if (!teamChar || datum.buildType !== 'equipped') return true
    const now = database.chars.get(teamChar.key)?.constellation ?? 0
    return (played[teamChar.key] ?? 0) === now
  })
}

async function untilRotationPlayed(
  database: ArtCharDatabase,
  teamId: string,
  timeoutMs: number
) {
  const end = Date.now() + timeoutMs
  while (!rotationAtConstellations(database, teamId)) {
    if (Date.now() > end) return false
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return true
}

/**
 * Runs Optimize gear on the team's page in the tab (opening it), as its dialog's Start does, and
 * waits for the result
 */
export const runTeamOptimize: Command = async (context, args) => {
  const { database, navigate, route } = context
  const teamId = requireTeam(database, args)
  const detail = readDetail(args)
  const label = optionalText(args, 'label')
  const wait = args['waitSeconds']
  if (wait !== undefined && typeof wait !== 'number')
    throw new AgentCommandError('waitSeconds: a number of seconds')
  // (the pane fails the run's workers with a message that says to refresh: say why instead)
  if (inClaudePane()) throw new AgentCommandError(CLAUDE_PANE_RUN)
  const waitSeconds = Math.min(
    MAX_WAIT_SECONDS,
    Math.max(0, wait ?? DEFAULT_WAIT_SECONDS)
  )
  const path = `/teams/${teamId}/optimize`
  if (route() !== path) navigate(path)
  const opened = () =>
    untilAgentTeamOpt(() => agentTeamOptPage(teamId), PAGE_WAIT_MS)
  if (!(await opened()))
    throw new AgentCommandError(
      'The Team optimize page did not open in the tab'
    )
  // (the page plays the rotation again after a constellation change: the run waits for it)
  if (!(await untilRotationPlayed(database, teamId, REPLAY_WAIT_MS)))
    throw new AgentCommandError(
      'The page is still playing the rotation again at the new constellations: try again shortly'
    )
  const page = await opened()
  if (!page) throw new AgentCommandError('The tab left the Team optimize page')
  const before = page.state()
  if (before.type === 'running')
    throw new AgentCommandError(
      'This team is already being optimized: call team_results to follow it'
    )
  const previous = before.type === 'done' ? before.savedAt : undefined
  labelNextRun(teamId, label)
  page.start()
  let sawRunning = false
  // (followed by team: the page may register again without leaving)
  const end = await untilAgentTeamOpt(() => {
    const current = agentTeamOptPage(teamId)
    if (!current) return { left: true } as const
    const state = current.state()
    if (state.type === 'running') {
      sawRunning = true
      return undefined
    }
    if (state.type === 'done' && state.savedAt !== previous) return { state }
    return sawRunning ? { state, cancelled: true } : undefined
  }, waitSeconds * 1000)
  if (!end)
    return {
      teamId,
      status: 'running',
      progress: progressSummary((agentTeamOptPage(teamId) ?? page).progress()),
      note: 'Still running in the tab: call team_results for the result once it is done',
    }
  if ('left' in end)
    throw new AgentCommandError(
      'The tab left the Team optimize page, which stopped the run'
    )
  if (end.cancelled && end.state.type !== 'error')
    throw new AgentCommandError('The run was stopped before it found a result')
  return stateSummary(context, teamId, end.state, detail)
}

/** The team's Optimize gear result: of the run on its page, else the saved one */
export const teamResults: Command = (context, args) => {
  const teamId = requireTeam(context.database, args)
  const detail = readDetail(args)
  const page = agentTeamOptPage(teamId)
  if (page)
    return stateSummary(context, teamId, page.state(), detail, page.progress())
  const saved = context.database.teamOptResults.getRun(teamId)
  if (!saved)
    return {
      teamId,
      status: 'none',
      note: 'No result yet: call run_team_optimize',
    }
  return doneSummary(
    context,
    teamId,
    saved.result as unknown as TeamOptResult,
    saved.teamOpt,
    {
      savedAt: saved.savedAt,
      searchSeconds: saved.seconds,
      rankingRunning: false,
    },
    detail
  )
}
