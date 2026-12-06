import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { LoadoutDatum } from '@genshin-optimizer/gi/db'
import { ArtCharDatabase, initTeamOpt } from '@genshin-optimizer/gi/db'
import { afterEach, describe, expect, it } from 'vitest'
import {
  libraryBuilds,
  libraryContext,
  saveLibraryBuilds,
  setRuleKey,
} from './buildLibrary'
import type { DoneRunState, LibraryBuild } from './cacheStore'
import {
  buildsToDrop,
  memoryRunCacheStore,
  runCacheStore,
  setRunCacheStore,
} from './cacheStore'

function team(keys: CharacterKey[]) {
  const database = new ArtCharDatabase(1, new SandboxStorage())
  const loadoutData = keys.map((key) => {
    database.chars.getWithInitWeapon(key)
    return { teamCharId: database.teamChars.new(key) } as LoadoutDatum
  })
  const teamId = database.teams.new({ loadoutData })
  return { database, teamId }
}

const done = (total: number, optimized: CharacterKey[]) =>
  ({
    type: 'done',
    result: {
      after: {
        total,
        members: Object.fromEntries(optimized.map((key) => [key, total / 2])),
      },
      rotationTime: 20,
      optimized,
      builds: Object.fromEntries(
        optimized.map((key) => [
          key,
          { flower: `${key}-flower`, plume: `${key}-plume` },
        ])
      ),
      weapons: Object.fromEntries(optimized.map((key) => [key, `${key}-w`])),
    },
    seconds: 42,
    teamOpt: initTeamOpt(),
    savedAt: 1000,
  }) as unknown as DoneRunState

const entry = (
  fingerprint: string,
  foundAt: number,
  teamDps: number,
  teammates: CharacterKey[] = ['Xiangling'],
  constellation = 0
): LibraryBuild => ({
  id: `1|${fingerprint}|Bennett`,
  db: 1,
  characterKey: 'Bennett',
  teammates,
  constellation,
  level: 90,
  ascension: 6,
  talent: { auto: 10, skill: 10, burst: 10 },
  requireSet: '',
  artifactIds: {},
  teamDps,
  memberDps: teamDps / 2,
  fingerprint,
  foundAt,
})

afterEach(() => setRunCacheStore(undefined))

describe('Team optimize build library', () => {
  it("keeps each optimized member's build with what it was found with", () => {
    const { database, teamId } = team(['Xiangling', 'Bennett', 'Sucrose'])
    database.chars.set('Bennett', {
      constellation: 5,
      level: 80,
      talent: { auto: 1, skill: 9, burst: 10 },
    })
    const context = libraryContext(database, { teamId })
    // (the run is found after an edit: the builds keep what the run had)
    database.chars.set('Bennett', { constellation: 6 })
    const builds = libraryBuilds(
      context,
      done(2000, ['Xiangling', 'Bennett']),
      'fp'
    )
    expect(builds.map((b) => b.characterKey)).toEqual(['Xiangling', 'Bennett'])
    const bennett = builds[1]
    expect(bennett).toMatchObject({
      id: '1|fp|Bennett',
      db: 1,
      teammates: ['Sucrose', 'Xiangling'],
      constellation: 5,
      level: 80,
      talent: { auto: 1, skill: 9, burst: 10 },
      requireSet: '',
      artifactIds: { flower: 'Bennett-flower', plume: 'Bennett-plume' },
      weaponId: 'Bennett-w',
      teamDps: 100,
      memberDps: 50,
      fingerprint: 'fp',
      foundAt: 1000,
    })
  })
  it('keeps no build for a member left without artifacts', () => {
    const { database, teamId } = team(['Xiangling', 'Bennett'])
    const state = done(2000, ['Xiangling', 'Bennett'])
    state.result.builds.Bennett = {} as never
    expect(
      libraryBuilds(libraryContext(database, { teamId }), state, 'fp').map(
        (b) => b.characterKey
      )
    ).toEqual(['Xiangling'])
  })
  it('writes a set rule as the set a member must wear', () => {
    expect(setRuleKey(undefined)).toBe('')
    expect(setRuleKey({})).toBe('')
    expect(setRuleKey({ rainbow: [2] })).toBe('[["rainbow",[2]]]')
  })
  it('keeps the better build found for a run, and gives a character its builds', async () => {
    setRunCacheStore(memoryRunCacheStore())
    const { database, teamId } = team(['Xiangling', 'Bennett'])
    const context = libraryContext(database, { teamId })
    await saveLibraryBuilds(context, done(2000, ['Bennett']), 'fp')
    await saveLibraryBuilds(context, done(1000, ['Bennett']), 'fp')
    const kept = await runCacheStore().getBuilds(1, 'Bennett')
    expect(kept.map((b) => b.teamDps)).toEqual([100])
    expect(await runCacheStore().getBuilds(2, 'Bennett')).toEqual([])
    await runCacheStore().clear()
    expect(await runCacheStore().getBuilds(1, 'Bennett')).toEqual([])
  })
  it('keeps the best build of each context past the cap, then the latest', async () => {
    const builds = [
      entry('a', 1, 500, ['Xiangling'], 0),
      entry('b', 2, 100, ['Xiangling'], 0),
      entry('c', 3, 300, ['Xiangling'], 1),
      entry('d', 4, 50, ['Xiangling'], 0),
    ]
    expect(buildsToDrop(builds, 4)).toEqual([])
    // (a: the best with Xiangling at C0; c: the only one at C1; then d, the latest)
    expect(buildsToDrop(builds, 3).map((b) => b.fingerprint)).toEqual(['b'])
    expect(buildsToDrop(builds, 2).map((b) => b.fingerprint)).toEqual([
      'b',
      'd',
    ])
    const store = memoryRunCacheStore(100, 2)
    await store.putBuilds(builds)
    expect(
      (await store.getBuilds(1, 'Bennett')).map((b) => b.fingerprint).sort()
    ).toEqual(['a', 'c'])
  })
})
