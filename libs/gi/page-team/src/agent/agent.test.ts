// @vitest-environment jsdom
import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { TeamOptResult } from '@genshin-optimizer/engine/optimizers/team'
import {
  ArtCharDatabase,
  initTeamOpt,
  type LoadoutDatum,
  randomDevArtifact,
} from '@genshin-optimizer/gi/db'
import { loadAgentRuns, saveAgentRuns } from '@genshin-optimizer/gi/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setWrittenRotation } from '../TeamOptimize/rotationStore'
import type { AgentContext } from './common'
import {
  compareRuns,
  labelNextRun,
  recordRun,
  withTeamRecord,
} from './runHistory'
import { isNewResult } from './teamOpt'
import { teamOptions } from './teamOptions'
import { resultSummary } from './teamOptResult'
import { addWeapon, agentWeaponIds, removeWeapon } from './weapons'

function setup() {
  const database = new ArtCharDatabase(1, new SandboxStorage({}))
  const bennett = database.teamChars.new('Bennett')
  const sucrose = database.teamChars.new('Sucrose')
  database.chars.getWithInitWeapon('Bennett')
  database.chars.getWithInitWeapon('Sucrose')
  database.chars.getWithInitWeapon('Xiangling')
  const own = database.arts.new({
    ...randomDevArtifact('flower'),
    location: 'Bennett',
  })
  const borrowed = database.arts.new({
    ...randomDevArtifact('plume'),
    location: 'Xiangling',
  })
  const loose = database.arts.new({
    ...randomDevArtifact('sands'),
    location: '',
  })
  const spareSword = database.weapons.new({
    key: 'FavoniusSword',
    level: 90,
    ascension: 6,
    refinement: 1,
    location: '',
    lock: false,
  })
  const teamId = database.teams.new({
    loadoutData: [
      { teamCharId: bennett, buildType: 'equipped' },
      { teamCharId: sucrose, buildType: 'equipped' },
    ] as LoadoutDatum[],
  })
  const context: AgentContext = {
    database,
    gender: 'F',
    i18n: {} as AgentContext['i18n'],
    navigate: () => {},
    route: () => '/',
    replaceDatabase: () => {},
  }
  const evaluation = (bennett: number, sucrose: number) => ({
    total: bennett + sucrose,
    members: { Bennett: bennett, Sucrose: sucrose },
    attacks: {},
    unmet: {},
  })
  const result = (bennettDamage: number, weapon: string) =>
    ({
      builds: {
        Bennett: { flower: own, plume: borrowed, sands: loose },
        Sucrose: {},
      },
      weapons: { Bennett: weapon },
      optimized: ['Bennett', 'Sucrose'],
      rounds: 2,
      before: evaluation(1000, 500),
      after: evaluation(bennettDamage, 500),
      startUntickedWeapons: ['Bennett'],
      rotationTime: 10,
    }) as unknown as TeamOptResult
  return { database, context, teamId, own, borrowed, spareSword, result }
}

// (an in-memory one: Node 26 replaces jsdom's localStorage with one of its own)
beforeEach(() => {
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('a Team optimize result for the agent', () => {
  it('is compact by default: sets, main stats and where pieces come from, no substats', () => {
    const { context, teamId, spareSword, result } = setup()
    const summary = resultSummary(
      context,
      teamId,
      result(2000, spareSword),
      initTeamOpt(),
      { searchSeconds: 3, rankingRunning: false },
      'compact'
    )
    const bennett = summary.members.find((m) => m.key === 'Bennett')!
    expect(bennett.artifacts).not.toHaveProperty('pieces')
    expect(bennett.artifacts?.movedFrom).toEqual({
      plume: 'Xiangling',
      sands: 'inventory',
    })
    expect(bennett.artifacts?.mainStats).toHaveProperty('sands')
    expect(bennett.weapon).toMatchObject({
      key: 'FavoniusSword',
      heldBy: 'inventory',
    })
    expect(summary.team).toMatchObject({ damage: 2500, dps: 250 })
    expect(summary.search).toBe('quick')
  })

  it('full detail adds every piece with its substats and holder', () => {
    const { context, teamId, spareSword, result } = setup()
    const summary = resultSummary(
      context,
      teamId,
      result(2000, spareSword),
      initTeamOpt(),
      { searchSeconds: 3, rankingRunning: false },
      'full'
    )
    const pieces = summary.members.find((m) => m.key === 'Bennett')!.artifacts!
      .pieces!
    expect(pieces.find((p) => p.slot === 'plume')).toMatchObject({
      heldBy: 'Xiangling',
      substats: expect.any(Object),
    })
  })

  it('explains its notes instead of naming the engine field', () => {
    const { context, teamId, spareSword, result } = setup()
    const summary = resultSummary(
      context,
      teamId,
      result(2000, spareSword),
      initTeamOpt(),
      { searchSeconds: 3, rankingRunning: false },
      'compact'
    )
    expect(summary.notes).toEqual([
      {
        note: 'ownWeaponNotAllowed',
        members: ['Bennett'],
        meaning: expect.stringMatching(/had to replace it/),
      },
    ])
    expect(JSON.stringify(summary)).not.toMatch(/ownWeaponUnticked/)
  })

  it('says when it came from the cache, and what a warm run started from', () => {
    const { context, teamId, spareSword, result } = setup()
    const foundAt = Date.UTC(2026, 0, 2)
    const warm = {
      ...result(2000, spareSword),
      start: {
        kind: 'warm',
        label: 'members',
        value: 2000,
        members: { Bennett: { fingerprint: 'f', foundAt } },
      },
    } as TeamOptResult
    const summary = resultSummary(
      context,
      teamId,
      warm,
      initTeamOpt(),
      {
        savedAt: foundAt,
        searchSeconds: 40,
        rankingRunning: false,
        cache: { at: foundAt + 60_000 },
      },
      'compact'
    )
    expect(summary.cache).toMatchObject({
      hit: 'exact',
      foundAt: new Date(foundAt).toISOString(),
      savedSeconds: 40,
    })
    expect(summary.start).toEqual({
      kind: 'warm',
      from: 'members',
      damage: 2000,
      gainPercent: 25,
      members: [{ key: 'Bennett', foundAt: new Date(foundAt).toISOString() }],
    })
    const fresh = resultSummary(
      context,
      teamId,
      result(2000, spareSword),
      initTeamOpt(),
      { searchSeconds: 3, rankingRunning: false },
      'compact'
    )
    expect(fresh).not.toHaveProperty('cache')
    expect(fresh).not.toHaveProperty('start')
  })
})

describe('the runs the agent has seen', () => {
  it('keeps each result once, with its label, and compare_runs marks the best and what differs', () => {
    const { context, database, teamId, spareSword, result } = setup()
    const ownSword = database.chars.get('Bennett')!.equippedWeapon
    const found = (damage: number, weapon: string, savedAt: number) =>
      resultSummary(
        context,
        teamId,
        result(damage, weapon),
        initTeamOpt(),
        { savedAt, searchSeconds: 3, rankingRunning: false },
        'compact'
      )
    labelNextRun(teamId, 'own sword')
    const first = recordRun(
      database,
      teamId,
      found(2000, ownSword, 1),
      initTeamOpt(),
      1
    )
    labelNextRun(teamId, 'Favonius')
    const second = recordRun(
      database,
      teamId,
      found(3000, spareSword, 2),
      initTeamOpt(),
      2
    )
    // (the same result read again is the same run)
    expect(
      recordRun(database, teamId, found(3000, spareSword, 2), initTeamOpt(), 2)
    ).toBe(second)
    const compared = compareRuns(context, { teamId }) as {
      best: string
      runs: { runId: string; label: string; vsBestPercent: number }[]
      differences: { members: Record<string, Record<string, unknown>> }
    }
    expect(compared.best).toBe(second)
    expect(
      compared.runs.map((r) => [r.runId, r.label, r.vsBestPercent])
    ).toEqual([
      [first, 'own sword', -28.6],
      [second, 'Favonius', 0],
    ])
    expect(compared.differences.members['Bennett']).toHaveProperty('weapon')
    expect(compared.differences.members['Bennett']).toHaveProperty('dps')
    expect(compared.differences.members).not.toHaveProperty('Sucrose')
    // (each run keeps the talents it was found with, for the reports)
    const { auto, skill, burst } = database.chars.get('Bennett')!.talent
    expect(
      loadAgentRuns().runs.find((run) => run.runId === first)?.talents
    ).toMatchObject({ Bennett: [auto, skill, burst] })
  })

  it('keeps the rotation, its opener and the Energy Recharge a run asked for, and fills older runs from their team', () => {
    const { context, database, teamId, spareSword, result } = setup()
    setWrittenRotation(database, teamId, {
      text: 'Bennett E Q -> Sucrose E',
      opener: 'Sucrose Q -> Bennett E Q -> Sucrose E',
    })
    teamOptions(context, { teamId, minEnergyRecharge: { Bennett: 160 } })
    const teamOpt = database.teams.get(teamId)!.teamOpt!
    const id = recordRun(
      database,
      teamId,
      resultSummary(
        context,
        teamId,
        result(2000, spareSword),
        teamOpt,
        { savedAt: 1, searchSeconds: 3, rankingRunning: false },
        'compact'
      ),
      teamOpt,
      1
    )
    const run = loadAgentRuns().runs.find((r) => r.runId === id)!
    const bennett = (r: typeof run) =>
      r.members.find((m) => m.key === 'Bennett')
    expect(run.rotation).toBe('Bennett E Q -> Sucrose E')
    expect(run.opener).toBe('Sucrose Q -> Bennett E Q -> Sucrose E')
    expect(bennett(run)?.energyNeeded).toBe(160)

    // (a run kept before runs recorded them: filled from the team as it is now)
    const older = (energyRecharge: number) => ({
      ...run,
      rotation: undefined,
      opener: undefined,
      members: run.members.map((m) => ({
        ...m,
        energyNeeded: undefined,
        energyRecharge,
      })),
    })
    const filled = withTeamRecord(database, older(170))
    expect(filled.rotation).toBe('Bennett E Q -> Sucrose E')
    expect(filled.opener).toBe('Sucrose Q -> Bennett E Q -> Sucrose E')
    // (the team's opener goes only with the loop it was written for)
    expect(
      withTeamRecord(database, { ...older(170), rotation: 'Bennett Q' }).opener
    ).toBe(undefined)
    expect(bennett(filled)?.energyNeeded).toBe(160)
    // (but never with a target the run did not reach: the team changed since)
    expect(bennett(withTeamRecord(database, older(120)))?.energyNeeded).toBe(
      undefined
    )
    // (nor for a team no longer there)
    database.teams.remove(teamId)
    expect(withTeamRecord(database, older(170)).rotation).toBe(undefined)
  })

  it('compare_runs lists the latest 40 runs kept, and older ones by their ids', () => {
    const { context, database, teamId } = setup()
    const runs = Array.from({ length: 45 }, (_, i) => ({
      runId: `r${i + 1}`,
      db: database.dbIndex,
      teamId,
      search: 'quick',
      settings: {},
      constellations: {},
      dps: 1000 + i,
      damage: 10000 + i,
      rotationSeconds: 10,
      members: [],
    }))
    saveAgentRuns({ next: 46, runs })
    const listed = compareRuns(context, { teamId }) as {
      runs: { runId: string }[]
      olderRuns: string
    }
    expect(listed.runs.map((run) => run.runId)).toEqual(
      runs.slice(5).map((run) => run.runId)
    )
    expect(listed.olderRuns).toMatch(/^5 older runs kept/)
    const asked = compareRuns(context, { runIds: ['r1', 'r45'] }) as {
      runs: { runId: string }[]
      olderRuns?: string
    }
    expect(asked.runs.map((run) => run.runId)).toEqual(['r1', 'r45'])
    expect(asked).not.toHaveProperty('olderRuns')
  })
})

describe('weapons for what-ifs', () => {
  it('adds a hypothetical weapon and removes it without touching the player’s own', () => {
    const { context, database, spareSword } = setup()
    const added = addWeapon(context, { key: 'aquila favonia' }) as {
      id: string
      hypothetical: boolean
    }
    expect(added).toMatchObject({ hypothetical: true })
    expect(agentWeaponIds(database).has(added.id)).toBe(true)
    expect(() => removeWeapon(context, { weaponId: spareSword })).toThrow(
      /confirm: true/
    )
    expect(removeWeapon(context, { allHypothetical: true })).toMatchObject({
      removed: [{ id: added.id }],
    })
    expect(database.weapons.get(added.id)).toBeUndefined()
    expect(database.weapons.get(spareSword)).toBeDefined()
  })

  it('memberWeapons sets which weapons a member may get, leaving the others as they were', () => {
    const { context, database, teamId, spareSword } = setup()
    const ownSword = database.chars.get('Bennett')!.equippedWeapon
    const lowSword = database.weapons.new({
      key: 'CoolSteel',
      level: 1,
      ascension: 0,
      refinement: 1,
      location: '',
      lock: false,
    })
    // (his own is the starting Dull Blade, left out by default: "own" ticks it for him)
    teamOptions(context, {
      teamId,
      optimizeWeapons: true,
      memberWeapons: { Bennett: 'own' },
    })
    let teamOpt = database.teams.get(teamId)!.teamOpt!
    expect(teamOpt.excludedWeaponMembers?.[spareSword]).toEqual(['Bennett'])
    expect(teamOpt.excludedWeaponMembers?.[ownSword]).toBeUndefined()
    expect(teamOpt.includedWeapons).toEqual([ownSword])
    // (a 3★ is left out by default too: allowed for Bennett, it is ticked for him)
    teamOptions(context, {
      teamId,
      memberWeapons: { Bennett: { only: ['CoolSteel'] } },
    })
    teamOpt = database.teams.get(teamId)!.teamOpt!
    expect(teamOpt.includedWeapons).toEqual([ownSword, lowSword])
    expect(teamOpt.excludedWeaponMembers?.[ownSword]).toEqual(['Bennett'])
    expect(teamOpt.excludedWeaponMembers?.[spareSword]).toEqual(['Bennett'])
    expect(teamOpt.excludedWeaponMembers?.[lowSword]).toBeUndefined()
    teamOptions(context, { teamId, memberWeapons: { Bennett: 'any' } })
    teamOpt = database.teams.get(teamId)!.teamOpt!
    expect(teamOpt.excludedWeaponMembers).toBeUndefined()
    expect(() =>
      teamOptions(context, {
        teamId,
        memberWeapons: { Bennett: { only: ['SkywardHarp'] } },
      })
    ).toThrow(/none of SkywardHarp/)
  })

  it('minArtifactLevel sets the lowest artifact level taken (16 lets 4★ sets in)', () => {
    const { context, database, teamId } = setup()
    expect(teamOptions(context, { teamId })).toMatchObject({
      minArtifactLevel: 20,
    })
    expect(
      teamOptions(context, { teamId, minArtifactLevel: 16 })
    ).toMatchObject({ minArtifactLevel: 16 })
    const teamOpt = database.teams.get(teamId)!.teamOpt!
    expect([teamOpt.levelLow, teamOpt.levelHigh]).toEqual([16, 20])
    expect(() =>
      teamOptions(context, { teamId, minArtifactLevel: 21 })
    ).toThrow(/0 to 20/)
  })

  it('"exclude" leaves out the weapons named, and does not tick the ones the team leaves out', () => {
    const { context, database, teamId, spareSword } = setup()
    database.weapons.new({
      key: 'CoolSteel',
      level: 1,
      ascension: 0,
      refinement: 1,
      location: '',
      lock: false,
    })
    teamOptions(context, {
      teamId,
      optimizeWeapons: true,
      memberWeapons: { Bennett: { exclude: [spareSword] } },
    })
    const teamOpt = database.teams.get(teamId)!.teamOpt!
    expect(teamOpt.excludedWeaponMembers).toEqual({
      [spareSword]: ['Bennett'],
    })
    // (his own Dull Blade and the Lv. 1 Cool Steel stay left out, as for the team)
    expect(teamOpt.includedWeapons).toBeUndefined()
  })
})

describe('following a run the agent started', () => {
  const done = (savedAt: number, cacheAt?: number) =>
    ({
      type: 'done',
      savedAt,
      ...(cacheAt === undefined
        ? {}
        : { cache: { hit: 'exact', at: cacheAt } }),
    }) as unknown as Parameters<typeof isNewResult>[0]
  it('ends on a result found since the start', () => {
    expect(isNewResult(done(5), 4, 100)).toBe(true)
    expect(isNewResult(done(4), 4, 100)).toBe(false)
    expect(isNewResult({ type: 'running', startTime: 0 }, 4, 100)).toBe(false)
  })
  it('ends on a result the cache gave since the start, though it was found before', () => {
    expect(isNewResult(done(4, 150), 4, 100)).toBe(true)
    // (shown by an earlier run: not this one's)
    expect(isNewResult(done(4, 50), 4, 100)).toBe(false)
  })
})
