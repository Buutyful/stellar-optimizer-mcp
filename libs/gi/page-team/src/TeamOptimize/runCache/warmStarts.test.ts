import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { afterEach, describe, expect, it } from 'vitest'
import type { MemberContext } from './buildLibrary'
import type { LibraryBuild } from './cacheStore'
import {
  memoryRunCacheStore,
  runCacheStore,
  setRunCacheStore,
} from './cacheStore'
import { libraryScore, warmStartsFor, warmStartsFrom } from './warmStarts'

const team: CharacterKey[] = ['Xiangling', 'Bennett', 'Xingqiu', 'Sucrose']

const member = (
  characterKey: CharacterKey,
  changes: Partial<MemberContext> = {}
): MemberContext => ({
  db: 1,
  characterKey,
  teammates: team.filter((key) => key !== characterKey).sort(),
  constellation: 0,
  level: 90,
  ascension: 6,
  talent: { auto: 10, skill: 10, burst: 10 },
  rotationText: 'Bennett Q',
  requireSet: '',
  ...changes,
})

const build = (
  characterKey: CharacterKey,
  fingerprint: string,
  changes: Partial<LibraryBuild> = {}
): LibraryBuild => ({
  ...member(characterKey),
  id: `1|${fingerprint}|${characterKey}`,
  artifactIds: { flower: `${characterKey}-${fingerprint}` },
  weaponId: `${characterKey}-w-${fingerprint}`,
  teamDps: 100,
  memberDps: 25,
  fingerprint,
  foundAt: 1,
  ...changes,
})

afterEach(() => setRunCacheStore(undefined))

describe('Team optimize warm starts from the build library', () => {
  it("scores a build by how alike its context is to the member's now", () => {
    const now = member('Bennett')
    expect(libraryScore(build('Bennett', 'a'), now)).toBe(8 + 4 + 6 + 3 + 2)
    expect(
      libraryScore(
        build('Bennett', 'a', {
          constellation: 1,
          talent: { auto: 10, skill: 10, burst: 9 },
          teammates: ['Sucrose', 'Kaeya', 'Diluc'] as CharacterKey[],
          requireSet: 'NoblesseOblige',
          rotationText: 'Bennett E',
        }),
        now
      )
    ).toBe(2)
  })
  it("starts from the earlier run that shares the most members, and from each member's most alike build", () => {
    const members = team.map((key) => member(key))
    const library = {
      // (a run of three of them, and one of two at a better constellation)
      Xiangling: [
        build('Xiangling', 'three'),
        build('Xiangling', 'two', { teamDps: 500 }),
      ],
      Bennett: [
        build('Bennett', 'three'),
        build('Bennett', 'two', { constellation: 6, teamDps: 500 }),
      ],
      Xingqiu: [build('Xingqiu', 'three')],
    }
    const [teamStart, membersStart, ...rest] = warmStartsFrom(members, library)
    expect(rest).toEqual([])
    expect(teamStart).toEqual({
      label: 'team',
      builds: {
        Xiangling: { flower: 'Xiangling-three' },
        Bennett: { flower: 'Bennett-three' },
        Xingqiu: { flower: 'Xingqiu-three' },
      },
      weapons: {
        Xiangling: 'Xiangling-w-three',
        Bennett: 'Bennett-w-three',
        Xingqiu: 'Xingqiu-w-three',
      },
      sources: {
        Xiangling: { fingerprint: 'three', foundAt: 1 },
        Bennett: { fingerprint: 'three', foundAt: 1 },
        Xingqiu: { fingerprint: 'three', foundAt: 1 },
      },
    })
    // (Xiangling: as alike, the better team; Bennett: the same constellation first)
    expect(membersStart.label).toBe('members')
    expect(membersStart.builds).toEqual({
      Xiangling: { flower: 'Xiangling-two' },
      Bennett: { flower: 'Bennett-three' },
      Xingqiu: { flower: 'Xingqiu-three' },
    })
  })
  it('takes no team that shares fewer than three members, and no second start like the first', () => {
    const members = team.map((key) => member(key))
    const two = {
      Xiangling: [build('Xiangling', 'two')],
      Bennett: [build('Bennett', 'two')],
    }
    expect(warmStartsFrom(members, two).map((s) => s.label)).toEqual([
      'members',
    ])
    const three = { ...two, Xingqiu: [build('Xingqiu', 'two')] }
    expect(warmStartsFrom(members, three).map((s) => s.label)).toEqual(['team'])
    expect(warmStartsFrom(members, {})).toEqual([])
  })
  it('the latest of two builds alike and as good', () => {
    const members = [member('Bennett')]
    const [start] = warmStartsFrom(members, {
      Bennett: [
        build('Bennett', 'old', { foundAt: 1 }),
        build('Bennett', 'new', { foundAt: 2 }),
      ],
    })
    expect(start.builds.Bennett).toEqual({ flower: 'Bennett-new' })
  })
  it("reads the members' builds from the library", async () => {
    setRunCacheStore(memoryRunCacheStore())
    const members = team.map((key) => member(key))
    await runCacheStore().putBuilds(
      team.slice(0, 3).map((key) => build(key, 'run'))
    )
    const starts = await warmStartsFor(members)
    expect(starts.map((s) => s.label)).toEqual(['team'])
    expect(Object.keys(starts[0].builds)).toEqual(team.slice(0, 3))
  })
})
