import type {
  TeamOptStartSource,
  TeamOptWarmStart,
} from '@genshin-optimizer/engine/optimizers/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { MemberContext } from './buildLibrary'
import type { LibraryBuild } from './cacheStore'
import { runCacheStore } from './cacheStore'

/** The members an earlier run must share with this one for its team to be a start (at most) */
const SHARED_FOR_TEAM = 3

/** How much a library build's context is like a member's now: the most alike is its start */
export function libraryScore(build: LibraryBuild, member: MemberContext) {
  const sameTalents =
    build.talent.auto === member.talent.auto &&
    build.talent.skill === member.talent.skill &&
    build.talent.burst === member.talent.burst
  return (
    (build.constellation === member.constellation ? 8 : 0) +
    (build.level === member.level && sameTalents ? 4 : 0) +
    2 * build.teammates.filter((key) => member.teammates.includes(key)).length +
    (build.requireSet === member.requireSet ? 3 : 0) +
    (build.rotationText === member.rotationText ? 2 : 0)
  )
}

const byScore = (member: MemberContext) => (a: LibraryBuild, b: LibraryBuild) =>
  libraryScore(b, member) - libraryScore(a, member) ||
  b.teamDps - a.teamDps ||
  b.foundAt - a.foundAt

function warmStartOf(
  label: string,
  builds: Partial<Record<CharacterKey, LibraryBuild>>
): TeamOptWarmStart {
  const entries = Object.entries(builds) as [CharacterKey, LibraryBuild][]
  return {
    label,
    builds: Object.fromEntries(
      entries.map(([key, build]) => [key, build.artifactIds])
    ),
    weapons: Object.fromEntries(
      entries.flatMap(([key, { weaponId }]) =>
        weaponId ? [[key, weaponId]] : []
      )
    ),
    sources: Object.fromEntries(
      entries.map(([key, { fingerprint, foundAt }]) => [
        key,
        { fingerprint, foundAt } satisfies TeamOptStartSource,
      ])
    ),
  }
}

/**
 * A run's starts from the library, for the engine to take the best that beats the members' own
 * builds (`chooseTeamStart`): `team`, the builds of the earlier run that shares the most members
 * with this one (at least 3, or every member of a smaller team), most alike, then the best; then
 * `members`, each member's most alike build (`libraryScore`), the best, then the latest
 */
export function warmStartsFrom(
  members: MemberContext[],
  library: Partial<Record<CharacterKey, LibraryBuild[]>>
): TeamOptWarmStart[] {
  const runs = new Map<string, Partial<Record<CharacterKey, LibraryBuild>>>()
  for (const { characterKey } of members)
    for (const build of library[characterKey] ?? []) {
      const run = runs.get(build.fingerprint) ?? {}
      run[characterKey] = build
      runs.set(build.fingerprint, run)
    }
  const shared = Math.min(SHARED_FOR_TEAM, members.length)
  const scoreOf = (run: Partial<Record<CharacterKey, LibraryBuild>>) =>
    members.reduce((total, member) => {
      const build = run[member.characterKey]
      return total + (build ? libraryScore(build, member) : 0)
    }, 0)
  const anyOf = (run: Partial<Record<CharacterKey, LibraryBuild>>) =>
    Object.values(run)[0]!
  const [team] = [...runs.values()]
    .filter((run) => Object.keys(run).length >= shared)
    .sort(
      (a, b) =>
        Object.keys(b).length - Object.keys(a).length ||
        scoreOf(b) - scoreOf(a) ||
        anyOf(b).teamDps - anyOf(a).teamDps ||
        anyOf(b).foundAt - anyOf(a).foundAt
    )
  const best = Object.fromEntries(
    members.flatMap((member) => {
      const [build] = [...(library[member.characterKey] ?? [])].sort(
        byScore(member)
      )
      return build ? [[member.characterKey, build]] : []
    })
  ) as Partial<Record<CharacterKey, LibraryBuild>>
  const starts = team ? [warmStartOf('team', team)] : []
  const sameAsTeam =
    team &&
    members.every(
      ({ characterKey }) => team[characterKey]?.id === best[characterKey]?.id
    )
  if (Object.keys(best).length && !sameAsTeam)
    starts.push(warmStartOf('members', best))
  return starts
}

/** The library's starts for a run of these members (none when the library fails) */
export async function warmStartsFor(
  members: MemberContext[]
): Promise<TeamOptWarmStart[]> {
  try {
    const store = runCacheStore()
    const library = Object.fromEntries(
      await Promise.all(
        members.map(
          async ({ db, characterKey }) =>
            [characterKey, await store.getBuilds(db, characterKey)] as const
        )
      )
    )
    return warmStartsFrom(members, library)
  } catch (error) {
    console.warn('Team optimize build library:', error)
    return []
  }
}
