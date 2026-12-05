import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { TeamOptRunJob } from '@genshin-optimizer/engine/optimizers/team'
import { teamOptRunFingerprint } from '@genshin-optimizer/engine/optimizers/team'
import type { LoadoutDatum } from '@genshin-optimizer/gi/db'
import { ArtCharDatabase, initTeamOpt } from '@genshin-optimizer/gi/db'
import { afterEach, describe, expect, it } from 'vitest'
import type { DoneRunState } from './cacheStore'
import { memoryRunCacheStore, setRunCacheStore } from './cacheStore'
import {
  findCachedRun,
  loadSolveMemo,
  saveCachedRun,
  saveSolveMemo,
  setNextRunCache,
  takeRunCache,
} from './runCache'

const done = (total: number, rotationTime = 10) =>
  ({
    type: 'done',
    result: { after: { total }, rotationTime, builds: {}, weapons: {} },
    seconds: 42,
    teamOpt: initTeamOpt(),
    savedAt: total,
  }) as unknown as DoneRunState

function team() {
  const database = new ArtCharDatabase(1, new SandboxStorage())
  database.chars.getWithInitWeapon('Bennett')
  const teamCharId = database.teamChars.new('Bennett')
  const teamId = database.teams.new({
    loadoutData: [{ teamCharId } as LoadoutDatum],
  })
  const job: TeamOptRunJob = {
    teamId,
    gender: 'F',
    teamOpt: { ...initTeamOpt(), fullSearch: true },
    maxWorkers: 4,
    lowImpact: false,
  }
  return { database, teamId, job }
}

afterEach(() => setRunCacheStore(undefined))

describe('Team optimize run cache', () => {
  it('gives back the result kept under the same fingerprint, and nothing for another', async () => {
    setRunCacheStore(memoryRunCacheStore())
    const { database, teamId, job } = team()
    const key = teamOptRunFingerprint(database, job, 'v1')!
    await saveCachedRun(key, 'v1', teamId, done(100))
    expect((await findCachedRun(database, job, 'v1'))?.result.after.total).toBe(
      100
    )
    expect((await findCachedRun(database, job, 'v1'))?.fingerprint).toBe(key)
    // another engine, or another constellation: another question
    expect(await findCachedRun(database, job, 'v2')).toBeUndefined()
    database.chars.set('Bennett', { constellation: 1 })
    expect(await findCachedRun(database, job, 'v1')).toBeUndefined()
  })
  it("answers a Quick search with a Full one's result", async () => {
    setRunCacheStore(memoryRunCacheStore())
    const { database, teamId, job } = team()
    await saveCachedRun(
      teamOptRunFingerprint(database, job, 'v1')!,
      'v1',
      teamId,
      done(100)
    )
    const quick = { ...job, teamOpt: { ...job.teamOpt, fullSearch: false } }
    expect(
      (await findCachedRun(database, quick, 'v1'))?.result.after.total
    ).toBe(100)
    // (not the other way round)
    const full = team()
    await saveCachedRun(
      teamOptRunFingerprint(full.database, quick, 'v1')!,
      'v1',
      full.teamId,
      done(100)
    )
    expect(await findCachedRun(full.database, full.job, 'v1')).toBeUndefined()
  })
  it('keeps the best result found for a fingerprint', async () => {
    setRunCacheStore(memoryRunCacheStore())
    const { database, teamId, job } = team()
    const key = teamOptRunFingerprint(database, job, 'v1')!
    await saveCachedRun(key, 'v1', teamId, done(120))
    await saveCachedRun(key, 'v1', teamId, done(100))
    expect((await findCachedRun(database, job, 'v1'))?.result.after.total).toBe(
      120
    )
    await saveCachedRun(key, 'v1', teamId, done(130))
    expect((await findCachedRun(database, job, 'v1'))?.result.after.total).toBe(
      130
    )
  })
  it('keeps no hit marker or fingerprint in what it saves', async () => {
    setRunCacheStore(memoryRunCacheStore())
    const { database, teamId, job } = team()
    const key = teamOptRunFingerprint(database, job, 'v1')!
    await saveCachedRun(key, 'v1', teamId, {
      ...done(100),
      cache: { hit: 'exact', at: 1 },
      optionsRunning: true,
    })
    const found = await findCachedRun(database, job, 'v1')
    expect(found?.cache).toBeUndefined()
    expect(found?.optionsRunning).toBeUndefined()
  })
  it('drops the least recently used results past its size', async () => {
    const store = memoryRunCacheStore(2)
    const entry = (fingerprint: string, lastUsedAt: number) => ({
      fingerprint,
      engineVersion: 'v1',
      teamId: 't',
      state: done(1),
      createdAt: lastUsedAt,
      lastUsedAt,
    })
    await store.putRun(entry('a', 1))
    await store.putRun(entry('b', 2))
    await store.getRun('a')
    await store.putRun(entry('c', 3))
    expect(await store.getRun('b')).toBeUndefined()
    expect(await store.getRun('a')).toBeDefined()
    expect(await store.getRun('c')).toBeDefined()
  })
  it("keeps runs' solves for their engine, the latest past its size", async () => {
    setRunCacheStore(memoryRunCacheStore())
    const below = (n: number) => ({ below: n })
    await saveSolveMemo('v1', [
      ['a', below(1)],
      ['b', below(2)],
    ])
    await saveSolveMemo('v1', [['a', below(3)]], 2)
    expect(await loadSolveMemo('v1')).toEqual([
      ['b', below(2)],
      ['a', below(3)],
    ])
    await saveSolveMemo('v1', [['c', below(4)]], 2)
    expect((await loadSolveMemo('v1')).map(([key]) => key)).toEqual(['a', 'c'])
    // (another engine: none of them, and they are gone)
    expect(await loadSolveMemo('v2')).toEqual([])
    await saveSolveMemo('v2', [['d', below(5)]])
    expect(await loadSolveMemo('v1')).toEqual([])
  })
  it("uses the cache unless the team's next run says otherwise, once", () => {
    expect(takeRunCache('t')).toBe('use')
    setNextRunCache('t', 'refresh')
    expect(takeRunCache('t')).toBe('refresh')
    expect(takeRunCache('t')).toBe('use')
  })
})
