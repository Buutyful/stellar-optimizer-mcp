import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { LoadoutDatum } from '@genshin-optimizer/gi/db'
import { ArtCharDatabase, initTeamOpt } from '@genshin-optimizer/gi/db'
import { randomizeArtifact } from '@genshin-optimizer/gi/util'
import { describe, expect, it } from 'vitest'
import { teamOptRunFingerprint } from './runFingerprint'
import type { TeamOptRunJob } from './runTeam'

function setup() {
  const database = new ArtCharDatabase(1, new SandboxStorage())
  database.chars.getWithInitWeapon('Bennett')
  const teamCharId = database.teamChars.new('Bennett')
  const teamId = database.teams.new({
    loadoutData: [{ teamCharId } as LoadoutDatum],
  })
  const artifactId = database.arts.new(
    randomizeArtifact({
      setKey: 'GladiatorsFinale',
      level: 20,
      rarity: 5,
      location: '',
    })
  )
  const job: TeamOptRunJob = {
    teamId,
    gender: 'F',
    teamOpt: initTeamOpt(),
    maxWorkers: 4,
    lowImpact: false,
  }
  const print = (changed: Partial<TeamOptRunJob> = {}, version = 'v1') =>
    teamOptRunFingerprint(database, { ...job, ...changed }, version)
  return { database, teamId, artifactId, job, print }
}

describe('Team optimize run fingerprint', () => {
  it('is the same for the same run, whatever the workers it runs on, the builds it starts from or the solves it is given', () => {
    const { print } = setup()
    expect(print()).toBe(print())
    expect(print({ maxWorkers: 1, lowImpact: true })).toBe(print())
    const warmStarts = [
      { label: 'team', builds: {}, weapons: { Bennett: 'w' }, sources: {} },
    ]
    expect(print({ warmStarts })).toBe(print())
    expect(print({ solveMemo: [['key', { below: 1 }]], coldMemo: true })).toBe(
      print()
    )
  })
  it("changes with the engine's version, the settings and the rotation", () => {
    const { print, job } = setup()
    const base = print()
    expect(print({}, 'v2')).not.toBe(base)
    expect(
      print({
        teamOpt: {
          ...job.teamOpt,
          optimizeWeapons: !job.teamOpt.optimizeWeapons,
        },
      })
    ).not.toBe(base)
    const rotation = {
      names: [],
      text: 'Bennett E Q',
      opener: '',
      timing: {},
      frameData: {},
    } as unknown as NonNullable<TeamOptRunJob['rotation']>
    expect(print({ rotation })).not.toBe(base)
    expect(print({ rotation: { ...rotation, text: 'Bennett Q E' } })).not.toBe(
      print({ rotation })
    )
  })
  it("changes with a member's constellation and talents", () => {
    const { database, print } = setup()
    const base = print()
    database.chars.set('Bennett', { constellation: 2 })
    const raised = print()
    expect(raised).not.toBe(base)
    database.chars.set('Bennett', { talent: { auto: 2, skill: 2, burst: 2 } })
    expect(print()).not.toBe(raised)
  })
  it('changes with any artifact', () => {
    const { database, artifactId, print } = setup()
    const base = print()
    database.arts.set(artifactId, { level: 16 })
    expect(print()).not.toBe(base)
  })
  it('ignores when the team was last edited', () => {
    const { database, teamId, print } = setup()
    const base = print()
    database.teams.set(teamId, { lastEdit: 12345 })
    expect(database.teams.get(teamId)?.lastEdit).toBe(12345)
    expect(print()).toBe(base)
  })
  it('is undefined for a job that only evaluates or ranks a result', () => {
    const { print } = setup()
    const from = { builds: {}, weapons: {}, optimized: [] }
    expect(print({ refreshFrom: from })).toBeUndefined()
    expect(print({ rankFrom: from })).toBeUndefined()
  })
})
