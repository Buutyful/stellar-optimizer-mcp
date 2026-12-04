import type {
  TeamOptResult,
  TeamOptStatus,
} from '@genshin-optimizer/engine/optimizers/team'
import { teamOptUIData } from '@genshin-optimizer/engine/optimizers/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ArtSetExclusion,
  TeamOpt,
} from '@genshin-optimizer/gi/db'
import {
  allArtifactSetExclusionKeys,
  forcedSet,
  initTeamOpt,
  isSetRule,
} from '@genshin-optimizer/gi/db'
import { uiInput as input } from '@genshin-optimizer/gi/wr'
import {
  consKey,
  readStored,
  rotationIdOf,
} from '../TeamOptimize/rotationStore'
import { setOptConfigEr } from '../TeamOptimize/TeamEnergy'
import type { TeamOptRunState } from '../TeamOptimize/useTeamOptRun'
import type { AgentContext, Args, Command } from './common'
import {
  AgentCommandError,
  requireTeam,
  resolveCharacter,
  resolveMembers,
} from './common'
import { agentTeamOptPage, untilAgentTeamOpt } from './teamOptPage'

const PAGE_WAIT_MS = 20_000
const REPLAY_WAIT_MS = 60_000
const DEFAULT_WAIT_SECONDS = 240
const MAX_WAIT_SECONDS = 1_200
const ER_PATH = JSON.stringify(['basic', 'enerRech_'])
/** Every character's Energy Recharge: a minimum at or below it is none */
const BASE_ER = 100
const STAT_KEYS = [
  'hp',
  'atk',
  'def',
  'eleMas',
  'enerRech_',
  'critRate_',
  'critDMG_',
] as const

const round = (value: number, digits = 0) => +value.toFixed(digits)

/** The team's members in order, with their own optimizer settings */
function teamMembers(database: ArtCharDatabase, teamId: string) {
  return (database.teams.get(teamId)?.loadoutData ?? []).flatMap((datum) => {
    const teamChar = datum && database.teamChars.get(datum.teamCharId)
    return teamChar
      ? [{ key: teamChar.key, optConfigId: teamChar.optConfigId }]
      : []
  })
}

/** The artifact sets a member may wear: one set's 4 pieces in every build, else none */
const SET_KEYS = allArtifactSetExclusionKeys.filter((key) => !isSetRule(key))

function onlySet(setKey: string): ArtSetExclusion {
  // (every other set off; the mixed-pieces limit follows: `forcedSet`)
  return Object.fromEntries(
    SET_KEYS.filter((key) => key !== setKey).map((key) => [key, [2, 4]])
  )
}

function setKeyOf(name: string) {
  const wanted = name.replace(/[^a-z0-9]/gi, '').toLowerCase()
  const key = SET_KEYS.find((key) => key.toLowerCase() === wanted)
  if (!key)
    throw new AgentCommandError(
      `requireSet: "${name}" is not an artifact set key (e.g. "HeartOfTheFurnace", "MarechausseeHunter")`
    )
  return key
}

/** A member's set rules: the one set it must wear, none, or rules set by hand on the page */
function setRules(database: ArtCharDatabase, optConfigId: string) {
  const exclusion = database.optConfigs.get(optConfigId)?.artSetExclusion ?? {}
  const only = forcedSet(exclusion)
  if (only) return `4pc ${only}`
  return Object.values(exclusion).some((counts) => counts?.length)
    ? 'set by hand on the page'
    : 'any sets'
}

function optionsSummary(database: ArtCharDatabase, teamId: string) {
  const teamOpt = database.teams.get(teamId)?.teamOpt ?? initTeamOpt()
  const members = teamMembers(database, teamId)
  const manual = teamOpt.energySource === 'manual'
  return {
    teamId,
    members: members.map((m) => m.key),
    optimize: members
      .map((m) => m.key)
      .filter((key) => !teamOpt.keep.includes(key)),
    kept: teamOpt.keep,
    optimizeWeapons: teamOpt.optimizeWeapons,
    useOtherCharacters: teamOpt.useOtherChars,
    energy: manual ? 'manual' : 'auto',
    minEnergyRecharge: manual
      ? Object.fromEntries(
          members.map(({ key, optConfigId }) => [
            key,
            database.optConfigs
              .get(optConfigId)
              ?.statFilters[ER_PATH]?.find((f) => !f.disabled)?.value ??
              BASE_ER,
          ])
        )
      : 'worked out from the rotation when the run starts',
    sets: Object.fromEntries(
      members.map(({ key, optConfigId }) => [
        key,
        setRules(database, optConfigId),
      ])
    ),
  }
}

function readBoolean(args: Args, name: string): boolean | undefined {
  const value = args[name]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean')
    throw new AgentCommandError(`${name}: expected true or false`)
  return value
}

/** Reads the team's Optimize gear settings, and changes those given */
export const teamOptions: Command = ({ database }, args) => {
  const teamId = requireTeam(database, args)
  const members = teamMembers(database, teamId)
  const keys = members.map((m) => m.key)
  const notMember = (key: CharacterKey) => {
    if (!keys.includes(key))
      throw new AgentCommandError(`${key} is not in this team`)
  }
  const patch: Partial<TeamOpt> = {}
  if (args['optimize'] !== undefined) {
    const optimize = resolveMembers(args['optimize'])
    optimize.forEach(notMember)
    patch.keep = keys.filter((key) => !optimize.includes(key))
  }
  const optimizeWeapons = readBoolean(args, 'optimizeWeapons')
  if (optimizeWeapons !== undefined) patch.optimizeWeapons = optimizeWeapons
  const useOtherChars = readBoolean(args, 'useOtherCharacters')
  if (useOtherChars !== undefined) patch.useOtherChars = useOtherChars
  const energy = args['energy']
  if (energy !== undefined && energy !== 'auto' && energy !== 'manual')
    throw new AgentCommandError('energy: "auto" or "manual"')
  const minimums = args['minEnergyRecharge']
  let erUpdates: [string, number | undefined][] = []
  if (minimums !== undefined) {
    if (typeof minimums !== 'object' || minimums === null)
      throw new AgentCommandError(
        'minEnergyRecharge: an object of member to percent, e.g. {"Mitya": 160}'
      )
    if (energy === 'auto')
      throw new AgentCommandError(
        'minEnergyRecharge needs energy "manual" (auto works the minimums out itself)'
      )
    erUpdates = Object.entries(minimums).map(([name, value]) => {
      const key = resolveCharacter(name)
      notMember(key)
      if (typeof value !== 'number' || !(value >= 0 && value <= 1000))
        throw new AgentCommandError(
          `minEnergyRecharge.${name}: a percent such as 160`
        )
      const { optConfigId } = members.find((m) => m.key === key)!
      return [optConfigId, value > BASE_ER ? value : undefined]
    })
    patch.energySource = 'manual'
  }
  if (energy !== undefined)
    patch.energySource = energy === 'auto' ? 'calculator' : 'manual'
  const required = args['requireSet']
  if (
    required !== undefined &&
    (typeof required !== 'object' || required === null)
  )
    throw new AgentCommandError(
      'requireSet: an object of member to set key or null, e.g. {"Danica": "HeartOfTheFurnace"}'
    )
  const setUpdates = Object.entries(required ?? {}).map(([name, value]) => {
    const key = resolveCharacter(name)
    notMember(key)
    if (value !== null && typeof value !== 'string')
      throw new AgentCommandError(
        `requireSet.${name}: a set key, or null to allow any sets`
      )
    const { optConfigId } = members.find((m) => m.key === key)!
    return [
      optConfigId,
      value === null ? {} : onlySet(setKeyOf(value)),
    ] as const
  })
  for (const [optConfigId, value] of erUpdates)
    setOptConfigEr(database, optConfigId, value)
  for (const [optConfigId, artSetExclusion] of setUpdates)
    database.optConfigs.set(optConfigId, { artSetExclusion })
  if (Object.keys(patch).length) {
    const teamOpt = database.teams.get(teamId)?.teamOpt ?? initTeamOpt()
    database.teams.set(teamId, { teamOpt: { ...teamOpt, ...patch } })
  }
  return optionsSummary(database, teamId)
}

function weaponSummary(database: ArtCharDatabase, id: string | undefined) {
  const weapon = id ? database.weapons.get(id) : undefined
  return weapon
    ? {
        key: weapon.key,
        level: weapon.level,
        refinement: weapon.refinement,
        from: weapon.location || null,
      }
    : null
}

function artifactsSummary(
  database: ArtCharDatabase,
  build: Partial<Record<string, string | undefined>> | undefined
) {
  if (!build) return null
  const sets: Record<string, number> = {}
  const pieces = allArtifactSlotKeys.map((slot) => {
    const id = build[slot]
    const artifact = id ? database.arts.get(id) : undefined
    if (!artifact) return { slot, empty: true }
    sets[artifact.setKey] = (sets[artifact.setKey] ?? 0) + 1
    return {
      slot,
      set: artifact.setKey,
      main: artifact.mainStatKey,
      level: artifact.level,
      rarity: artifact.rarity,
      substats: Object.fromEntries(
        artifact.substats
          .filter((substat) => substat.key)
          .map((substat) => [substat.key, substat.value])
      ),
      from: artifact.location || null,
    }
  })
  return { sets, pieces }
}

type MemberUIData = NonNullable<ReturnType<typeof teamOptUIData>>[CharacterKey]

function statsSummary(data: MemberUIData) {
  if (!data) return null
  return Object.fromEntries(
    STAT_KEYS.map((key) => {
      const value = data.get(input.total[key]).value
      // (percent stats as the site shows them)
      return [key, key.endsWith('_') ? round(value * 100, 1) : round(value)]
    })
  )
}

function resultSummary(
  { database, gender }: AgentContext,
  teamId: string,
  result: TeamOptResult,
  teamOpt: TeamOpt,
  found: { savedAt?: number; searchSeconds: number; rankingRunning: boolean }
) {
  const seconds = result.rotationTime ?? teamOpt.rotationTime
  const beforeSeconds = result.beforeRotationTime ?? seconds
  const perSecond = (damage: number, time: number | undefined) =>
    time ? round(damage / time) : null
  let stats: ReturnType<typeof teamOptUIData>
  try {
    stats = teamOptUIData(database, teamId, gender, teamOpt, result)
  } catch {
    stats = undefined
  }
  const total = result.after.total
  const members = teamMembers(database, teamId).map(({ key }) => {
    const after = result.after.members[key] ?? 0
    const before = result.before.members[key] ?? 0
    return {
      key,
      optimized: result.optimized.includes(key),
      damage: round(after),
      dps: perSecond(after, seconds),
      sharePercent: total ? round((after / total) * 100, 1) : 0,
      before: { damage: round(before), dps: perSecond(before, beforeSeconds) },
      weapon: weaponSummary(database, result.weapons[key]),
      artifacts: artifactsSummary(database, result.builds[key]),
      stats: statsSummary(stats?.[key]),
      unmetRequirements: result.after.shortfalls?.[key],
    }
  })
  const notes = Object.fromEntries(
    (
      [
        ['membersKeptUntickedWeapon', result.untickedWeapons],
        ['ownBuildBrokeSetRules', result.startBreaksSetRules],
        ['ownWeaponUnticked', result.startUntickedWeapons],
      ] as const
    ).filter(([, list]) => list?.length)
  )
  const beforeTotal = result.before.total
  return {
    teamId,
    status: 'done',
    foundAt: found.savedAt ? new Date(found.savedAt).toISOString() : undefined,
    searchSeconds: round(found.searchSeconds, 1),
    rounds: result.rounds,
    rotationSeconds: seconds ? round(seconds, 2) : null,
    team: {
      damage: round(total),
      dps: perSecond(total, seconds),
      before: {
        damage: round(beforeTotal),
        dps: perSecond(beforeTotal, beforeSeconds),
      },
      gainPercent: beforeTotal
        ? round(((total - beforeTotal) / beforeTotal) * 100, 1)
        : null,
    },
    members,
    notes,
    alternatives: result.alternatives?.length ?? 0,
    rankingOtherBuilds: found.rankingRunning,
  }
}

function progressSummary(status: TeamOptStatus) {
  const { step } = status
  return {
    member: step?.characterKey,
    round: step && `${step.round}/${step.maxRounds}`,
    memberStep: step && `${step.step}/${step.steps}`,
    tested: status.tested,
    total: Number.isFinite(status.total) ? status.total : null,
  }
}

function stateSummary(
  context: AgentContext,
  teamId: string,
  state: TeamOptRunState,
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
        ...resultSummary(context, teamId, state.result, state.teamOpt, {
          savedAt: state.savedAt,
          searchSeconds: state.seconds,
          rankingRunning: !!state.optionsRunning,
        }),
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
  const wait = args['waitSeconds']
  if (wait !== undefined && typeof wait !== 'number')
    throw new AgentCommandError('waitSeconds: a number of seconds')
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
  return stateSummary(context, teamId, end.state)
}

/** The team's Optimize gear result: of the run on its page, else the saved one */
export const teamResults: Command = (context, args) => {
  const teamId = requireTeam(context.database, args)
  const page = agentTeamOptPage(teamId)
  if (page) return stateSummary(context, teamId, page.state(), page.progress())
  const saved = context.database.teamOptResults.getRun(teamId)
  if (!saved)
    return {
      teamId,
      status: 'none',
      note: 'No result yet: call run_team_optimize',
    }
  return resultSummary(
    context,
    teamId,
    saved.result as unknown as TeamOptResult,
    saved.teamOpt,
    {
      savedAt: saved.savedAt,
      searchSeconds: saved.seconds,
      rankingRunning: false,
    }
  )
}
