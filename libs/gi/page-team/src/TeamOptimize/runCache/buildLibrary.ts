import type { TeamOptRunJob } from '@genshin-optimizer/engine/optimizers/team'
import { teamOptMembers } from '@genshin-optimizer/engine/team'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, ArtSetExclusion } from '@genshin-optimizer/gi/db'
import { forcedSet } from '@genshin-optimizer/gi/db'
import type { DoneRunState, LibraryBuild } from './cacheStore'
import { runCacheStore } from './cacheStore'

/** A member's set rules as one key: the set it must wear, '' for none, else the rules themselves */
export function setRuleKey(exclusion: ArtSetExclusion | undefined) {
  const only = exclusion && forcedSet(exclusion)
  if (only) return only
  const rules = Object.entries(exclusion ?? {})
    .filter(([, counts]) => counts?.length)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return rules.length ? JSON.stringify(rules) : ''
}

export type MemberContext = Omit<
  LibraryBuild,
  | 'id'
  | 'artifactIds'
  | 'weaponId'
  | 'teamDps'
  | 'memberDps'
  | 'fingerprint'
  | 'foundAt'
>

/** What a run's builds are found with: taken as its job is made (a run can outlast an edit) */
export function libraryContext(
  database: ArtCharDatabase,
  job: Pick<TeamOptRunJob, 'teamId' | 'rotation'>
): MemberContext[] {
  const members = teamOptMembers(database, job.teamId)
  const keys = members.map((m) => m.characterKey)
  return members.map(({ characterKey, teamChar }) => {
    const character = database.chars.get(characterKey)
    return {
      db: database.dbIndex,
      characterKey,
      teammates: keys.filter((key) => key !== characterKey).sort(),
      constellation: character?.constellation ?? 0,
      level: character?.level ?? 1,
      ascension: character?.ascension ?? 0,
      talent: { ...(character?.talent ?? { auto: 1, skill: 1, burst: 1 }) },
      ...(job.rotation ? { rotationText: job.rotation.text } : {}),
      requireSet: setRuleKey(
        database.optConfigs.get(teamChar.optConfigId)?.artSetExclusion
      ),
    }
  })
}

/** The team's damage per second in a result */
export const teamDpsOf = ({ result, teamOpt }: DoneRunState) =>
  result.after.total / (result.rotationTime ?? teamOpt.rotationTime ?? 1)

/** Each optimized member's build in a run's result, as library entries */
export function libraryBuilds(
  context: MemberContext[],
  state: DoneRunState,
  fingerprint: string
): LibraryBuild[] {
  const { result } = state
  const seconds = result.rotationTime ?? state.teamOpt.rotationTime ?? 1
  const teamDps = teamDpsOf(state)
  return context.flatMap((member) => {
    const { characterKey } = member
    const build = result.builds[characterKey]
    if (!result.optimized.includes(characterKey) || !build) return []
    const artifactIds = Object.fromEntries(
      allArtifactSlotKeys.flatMap((slot) =>
        build[slot] ? [[slot, build[slot]]] : []
      )
    )
    if (!Object.keys(artifactIds).length) return []
    const weaponId = result.weapons[characterKey]
    return [
      {
        ...member,
        id: `${member.db}|${fingerprint}|${characterKey}`,
        artifactIds,
        ...(weaponId ? { weaponId } : {}),
        teamDps,
        memberDps: (result.after.members[characterKey] ?? 0) / seconds,
        fingerprint,
        foundAt: state.savedAt ?? Date.now(),
      },
    ]
  })
}

/** Keeps a finished run's builds in the library (a library that fails has nothing new) */
export async function saveLibraryBuilds(
  context: MemberContext[],
  state: DoneRunState,
  fingerprint: string
) {
  const builds = libraryBuilds(context, state, fingerprint)
  if (!builds.length) return
  try {
    await runCacheStore().putBuilds(builds)
  } catch (error) {
    console.warn('Team optimize build library:', error)
  }
}
