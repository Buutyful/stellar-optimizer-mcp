import { openerTiming } from '@genshin-optimizer/engine/optimizers/rotation'
import { firstRotations, openerCounted } from '@genshin-optimizer/engine/sim'
import { parseFrameData, teamOptMembers } from '@genshin-optimizer/engine/team'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { initTeamOpt } from '@genshin-optimizer/gi/db'
import { likelyMain } from '../TeamOptimize/likelyMain'
import { NoFirstBuilds } from '../TeamOptimize/rotationSearchRun'
import type { TabRotation } from '../TeamOptimize/rotationSearchSource'
import { startRotationSearch } from '../TeamOptimize/rotationSearchStart'
import type { FoundRotation } from '../TeamOptimize/rotationSearchView'
import { LONGEST_ROTATION } from '../TeamOptimize/rotationSearchView'
import {
  frameDataKey,
  readStored,
  rotationIdOf,
  savedTimingOf,
  writtenRotationOf,
} from '../TeamOptimize/rotationStore'
import type { Command } from './common'
import {
  AgentCommandError,
  CLAUDE_PANE_RUN,
  inClaudePane,
  requireTeam,
  resolveCharacter,
  wholeNumber,
} from './common'
import { cryoResonanceOf } from './cryoResonance'
import { failureMessage } from './failure'
import { round } from './teamOptResult'
import { weaponLabel } from './weapons'

const DEFAULT_SECONDS = 120
const DEFAULT_TOP = 5

/** The teams a search runs for: a second one would take the first one's threads */
const searching = new Set<string>()

function buildsSummary(database: ArtCharDatabase, { run }: FoundRotation) {
  if (run?.tab !== 'team') return undefined
  const { builds, weapons } = run.result
  return Object.fromEntries(
    Object.entries(builds).map(([key, build]) => {
      const sets: Record<string, number> = {}
      for (const id of Object.values(build ?? {})) {
        const setKey = id && database.arts.get(id)?.setKey
        if (setKey) sets[setKey] = (sets[setKey] ?? 0) + 1
      }
      const weapon = database.weapons.get(
        (weapons as Partial<Record<string, string>> | undefined)?.[key]
      )
      return [
        key,
        {
          ...(weapon ? { weapon: weaponLabel(weapon) } : {}),
          sets: Object.fromEntries(
            Object.entries(sets).filter(([, count]) => count > 1)
          ),
        },
      ]
    })
  )
}

/** A rotation of a search as the agent gets it */
export function foundSummary(
  database: ArtCharDatabase,
  found: FoundRotation,
  bestDps: number
) {
  const builds = buildsSummary(database, found)
  return {
    rotation: found.text,
    ...(found.opener?.text ? { opener: found.opener.text } : {}),
    dps: Math.round(found.dps),
    vsBestPercent: round((found.dps / bestDps - 1) * 100, 1),
    seconds: round(found.time, 1),
    energyRechargeNeeded: Object.fromEntries(
      Object.entries(found.play.er).map(([key, need]) => [key, round(need, 1)])
    ),
    ...(found.play.warnings.length ? { warnings: found.play.warnings } : {}),
    ...(found.short ? { energyRechargeShort: found.short } : {}),
    ...(builds ? { builds } : {}),
  }
}

/**
 * Searches rotations for a team, as the Search rotations window does on its Team optimize tab: with
 * the team's settings, builds found for the best few. Nothing of the team changes.
 */
export const searchTeamRotations: Command = async (
  { database, gender },
  args
) => {
  const teamId = requireTeam(database, args)
  if (inClaudePane()) throw new AgentCommandError(CLAUDE_PANE_RUN)
  const seconds = wholeNumber(
    args['seconds'] ?? DEFAULT_SECONDS,
    'seconds',
    10,
    900
  )
  const longest = wholeNumber(
    args['longestSeconds'] ?? LONGEST_ROTATION,
    'longestSeconds',
    8,
    60
  )
  const top = wholeNumber(args['top'] ?? DEFAULT_TOP, 'top', 1, 10)
  const members = teamOptMembers(database, teamId)
  if (members.length < 2)
    throw new AgentCommandError('A rotation search needs a team of two or more')
  const names = members.map(({ characterKey }) => ({
    characterKey,
    name: characterKey,
  }))
  const rotationId = rotationIdOf(teamId)
  const { text, opener } = writtenRotationOf(database, rotationId)
  const main =
    args['mainDps'] === undefined
      ? likelyMain(text, names)
      : resolveCharacter(args['mainDps'])
  if (!names.some((member) => member.characterKey === main))
    throw new AgentCommandError(`${main} is not in this team`)
  if (searching.size)
    throw new AgentCommandError(
      'A rotation search is already running in the tab: wait for it to end'
    )

  const tabTiming = savedTimingOf(database, rotationId)
  const counted =
    firstRotations(tabTiming) !== undefined &&
    (opener.trim() ? openerCounted(tabTiming) : true)
  const saved: TabRotation = {
    opener,
    timing: openerTiming(tabTiming, { text: opener, counted }),
    frameData: parseFrameData(readStored(database, frameDataKey)),
  }
  searching.add(teamId)
  try {
    const { found, yours, played, ended } = await startRotationSearch({
      database,
      gender,
      tab: 'team',
      teamId,
      names,
      teamOpt: database.teams.get(teamId)?.teamOpt ?? initTeamOpt(),
      text,
      counted,
      saved,
      main,
      longest,
      seconds,
      isCancelled: () => !database.teams.get(teamId),
    })
    const best = Math.max(found[0]?.dps ?? 0, yours?.dps ?? 0)
    const cryoResonance = cryoResonanceOf(database, teamId)
    return {
      teamId,
      mainDps: main,
      ended,
      rotationsPlayed: played,
      ...(cryoResonance ? { cryoResonance } : {}),
      ...(yours
        ? {
            written: {
              ...foundSummary(database, yours, best),
              ...(yours.isLong
                ? { note: `Longer than longestSeconds (${longest})` }
                : {}),
            },
          }
        : {}),
      found: found
        .slice(0, top)
        .map((rotation) => foundSummary(database, rotation, best)),
      note: 'Nothing changed on the team. To use one: read it as a player would, check_rotation, then open_team with it and run_team_optimize, whose DPS is the one to report.',
    }
  } catch (error) {
    if (error instanceof NoFirstBuilds)
      throw new AgentCommandError(
        `No builds for a rotation to start with: ${failureMessage(error.failure)}`
      )
    throw error
  } finally {
    searching.delete(teamId)
  }
}
