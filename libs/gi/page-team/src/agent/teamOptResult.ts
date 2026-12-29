import type {
  TeamOptResult,
  TeamOptStatus,
} from '@genshin-optimizer/engine/optimizers/team'
import { teamOptUIData } from '@genshin-optimizer/engine/optimizers/team'
import { teamOptMembers } from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, TeamOpt } from '@genshin-optimizer/gi/db'
import { uiInput as input } from '@genshin-optimizer/gi/wr'
import type { AgentContext, Args } from './common'
import { AgentCommandError } from './common'
import { agentWeaponIds, holder } from './weapons'

/**
 * A Team optimize result as the agent gets it. Compact (the default): per member its damage,
 * weapon, sets, main stats, final stats and which pieces it takes from where; full adds every
 * piece's substats.
 */
export type Detail = 'compact' | 'full'

const STAT_KEYS = [
  'hp',
  'atk',
  'def',
  'eleMas',
  'enerRech_',
  'critRate_',
  'critDMG_',
] as const

export const round = (value: number, digits = 0) => +value.toFixed(digits)

export function readDetail(args: Args): Detail {
  const detail = args['detail']
  if (detail === undefined) return 'compact'
  if (detail !== 'compact' && detail !== 'full')
    throw new AgentCommandError('detail: "compact" or "full"')
  return detail
}

/**
 * What the engine's result lists mean, said where the agent reads them (the engine's own names
 * read as the opposite of what they are)
 */
const NOTES = [
  [
    'untickedWeapons',
    'keptWeaponNotAllowed',
    'Kept its own weapon although that weapon is not allowed for it (left out in the weapon chooser, or by team_options memberWeapons): no allowed weapon was free for it',
  ],
  [
    'startUntickedWeapons',
    'ownWeaponNotAllowed',
    'Its weapon before the run is not allowed for it (left out in the weapon chooser, or by team_options memberWeapons) while an allowed one was free, so the run had to replace it: the team can end below where it started',
  ],
  [
    'startBreaksSetRules',
    'ownBuildBreaksSetRules',
    'Its build before the run breaks its set rules (team_options requireSet, or set rules made on the page), so the run could not keep it: the team can end below where it started',
  ],
] as const

function resultNotes(result: TeamOptResult) {
  return NOTES.flatMap(([field, note, meaning]) => {
    const members = result[field]
    return members?.length ? [{ note, members, meaning }] : []
  })
}

function weaponSummary(
  database: ArtCharDatabase,
  id: string | undefined,
  hypothetical: Set<string>
) {
  const weapon = id ? database.weapons.get(id) : undefined
  return weapon
    ? {
        key: weapon.key,
        refinement: weapon.refinement,
        level: weapon.level,
        heldBy: holder(weapon.location),
        ...(hypothetical.has(weapon.id) ? { hypothetical: true } : {}),
      }
    : null
}

function artifactsSummary(
  database: ArtCharDatabase,
  build: Partial<Record<string, string | undefined>> | undefined,
  /** The member's own location: pieces held there are not moved */
  own: string,
  detail: Detail
) {
  if (!build) return null
  const sets: Record<string, number> = {}
  const mainStats: Record<string, string> = {}
  const movedFrom: Record<string, string> = {}
  const pieces = allArtifactSlotKeys.map((slot) => {
    const id = build[slot]
    const artifact = id ? database.arts.get(id) : undefined
    if (!artifact) return { slot, empty: true }
    sets[artifact.setKey] = (sets[artifact.setKey] ?? 0) + 1
    if (slot === 'sands' || slot === 'goblet' || slot === 'circlet')
      mainStats[slot] = artifact.mainStatKey
    if (artifact.location !== own) movedFrom[slot] = holder(artifact.location)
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
      heldBy: holder(artifact.location),
    }
  })
  return {
    sets,
    mainStats,
    ...(Object.keys(movedFrom).length ? { movedFrom } : {}),
    ...(detail === 'full' ? { pieces } : {}),
  }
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

/** What a run started from, when it was given earlier builds: their team, or the members' own */
function startSummary(
  start: NonNullable<TeamOptResult['start']>,
  total: number
) {
  const members = Object.entries(start.members).map(([key, source]) => ({
    key,
    foundAt: source && new Date(source.foundAt).toISOString(),
  }))
  return {
    kind: start.kind,
    ...(start.label ? { from: start.label } : {}),
    damage: round(start.value),
    gainPercent: start.value
      ? round(((total - start.value) / start.value) * 100, 1)
      : null,
    ...(members.length ? { members } : {}),
  }
}

export function resultSummary(
  { database, gender }: AgentContext,
  teamId: string,
  result: TeamOptResult,
  teamOpt: TeamOpt,
  found: {
    savedAt?: number
    searchSeconds: number
    rankingRunning: boolean
    /** Shown from the run cache, `at`: not searched again */
    cache?: { at: number }
  },
  detail: Detail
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
  const hypothetical = agentWeaponIds(database)
  const total = result.after.total
  const members = teamOptMembers(database, teamId).map(
    ({ characterKey: key, location }) => {
      const after = result.after.members[key] ?? 0
      const before = result.before.members[key] ?? 0
      return {
        key,
        optimized: result.optimized.includes(key),
        damage: round(after),
        dps: perSecond(after, seconds),
        sharePercent: total ? round((after / total) * 100, 1) : 0,
        before: {
          damage: round(before),
          dps: perSecond(before, beforeSeconds),
        },
        weapon: weaponSummary(database, result.weapons[key], hypothetical),
        artifacts: artifactsSummary(
          database,
          result.builds[key],
          location,
          detail
        ),
        stats: statsSummary(stats?.[key]),
        ...(result.after.shortfalls?.[key]?.length
          ? { unmetRequirements: result.after.shortfalls[key] }
          : {}),
      }
    }
  )
  const beforeTotal = result.before.total
  const notes = resultNotes(result)
  return {
    teamId,
    status: 'done',
    foundAt: found.savedAt ? new Date(found.savedAt).toISOString() : undefined,
    // (the one search there is; results from before may be Quick ones)
    search: 'full',
    searchSeconds: round(found.searchSeconds, 1),
    ...(found.cache
      ? {
          cache: {
            hit: 'exact',
            foundAt: found.savedAt
              ? new Date(found.savedAt).toISOString()
              : undefined,
            savedSeconds: round(found.searchSeconds, 1),
            note: 'The same question as a run found before (same members, gear, settings, rotation and engine): its result, not searched again. cache "refresh" searches again.',
          },
        }
      : {}),
    ...(result.start ? { start: startSummary(result.start, total) } : {}),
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
    ...(notes.length ? { notes } : {}),
    alternatives: result.alternatives?.length ?? 0,
    rankingOtherBuilds: found.rankingRunning,
    detail,
  }
}

export type ResultSummary = ReturnType<typeof resultSummary>

export function progressSummary(status: TeamOptStatus) {
  const { step } = status
  return {
    member: step?.characterKey,
    round: step && `${step.round}/${step.maxRounds}`,
    memberStep: step && `${step.step}/${step.steps}`,
    tested: status.tested,
    total: Number.isFinite(status.total) ? status.total : null,
  }
}
