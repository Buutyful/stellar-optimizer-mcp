/**
 * Warm starts (`chooseTeamStart`), on the Ayaka/Shenhe fixture: a warm start with the better
 * sets, which neither member's own step finds, is the run's start.
 */
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { describe, expect, it } from 'vitest'
import { optimizeTeam } from '../solve'
import type { TeamOptResult, TeamOptWarmStart } from '../solveTypes'
import { createTeamSetup } from '../teamSetup'
import { chooseTeamStart, warmStartState } from '../teamStarts'
import { createTeamSteps } from '../teamSteps'
import {
  ayaka,
  baseTeamOpt,
  bruteForce,
  gladiators,
  noblesse,
  shenhe,
  team,
} from './fixtures/ayakaShenhe'

/** The run's setup and steps, before any round */
function prepared(
  database: ArtCharDatabase,
  teamId: string,
  teamOpt = baseTeamOpt
) {
  const common = { database, gender: 'F' as const, teamId, teamOpt }
  const setup = createTeamSetup({
    ...common,
    attackStates: undefined,
    from: undefined,
    maxRounds: 4,
    rankingBonusStats: undefined,
    rotationForWeapons: undefined,
    rotationKey: undefined,
    solve: bruteForce,
  })!
  const steps = createTeamSteps(setup, {
    ...common,
    isCancelled: () => false,
    maxRounds: 4,
    onStep: undefined,
  })
  return { setup, steps, request: { database, teamOpt } }
}

const source = { fingerprint: 'fp', foundAt: 1 }
const warm = (
  builds: TeamOptWarmStart['builds'],
  weapons: TeamOptWarmStart['weapons'] = {}
): TeamOptWarmStart => ({
  label: 'team',
  builds,
  weapons,
  sources: { [ayaka]: source, [shenhe]: source },
})

describe('a warm start', () => {
  it('gives a piece two members want to the first in order, the other its own', () => {
    const { database, teamId, pieces } = team()
    const { setup, request } = prepared(database, teamId)
    expect(setup.order.map((m) => m.characterKey)).toEqual([ayaka, shenhe])
    const next = warmStartState(
      setup,
      request,
      warm({
        [ayaka]: { ...pieces[gladiators], flower: pieces[noblesse].flower },
        [shenhe]: pieces[noblesse],
      })
    )
    expect(next.builds[ayaka]).toEqual({
      ...pieces[gladiators],
      flower: pieces[noblesse].flower,
    })
    expect(next.builds[shenhe]).toEqual({
      ...pieces[noblesse],
      flower: pieces[gladiators].flower,
    })
  })
  it("leaves out a piece outside the member's pool", () => {
    const { database, teamId, pieces } = team()
    const teamOpt = {
      ...baseTeamOpt,
      excludedArts: [pieces[gladiators].sands],
    }
    const { setup, request } = prepared(database, teamId, teamOpt)
    const next = warmStartState(
      setup,
      request,
      warm({ [ayaka]: pieces[gladiators] })
    )
    expect(next.builds[ayaka]).toEqual({
      ...pieces[gladiators],
      sands: pieces[noblesse].sands,
    })
  })
  it('keeps a member on its own build when the warm one breaks the set rules its own keeps', () => {
    const { database, teamId, pieces } = team({ GladiatorsFinale: [2, 4] })
    const { setup, steps, request } = prepared(database, teamId)
    const warmStart = warm({
      [ayaka]: pieces[gladiators],
      [shenhe]: pieces[noblesse],
    })
    const next = warmStartState(setup, request, warmStart)
    expect(next.builds[ayaka]).toEqual(pieces[noblesse])
    expect(next.builds[shenhe]).toEqual(pieces[gladiators])
    expect(
      chooseTeamStart(setup, steps.worsened, request, [warmStart]).kind
    ).toBe('cold')
  })
  it('keeps a weapon the member may take, its own otherwise', () => {
    const { database, teamId, weapons, spareSword } = team()
    const ask = (optimizeWeapons: boolean) => {
      const { setup, request } = prepared(database, teamId, {
        ...baseTeamOpt,
        optimizeWeapons,
      })
      return warmStartState(
        setup,
        request,
        warm({}, { [ayaka]: spareSword, [shenhe]: weapons[ayaka] })
      ).weaponIds
    }
    // (Shenhe wields no sword)
    expect(ask(true)).toEqual({
      [ayaka]: spareSword,
      [shenhe]: weapons[shenhe],
    })
    expect(ask(false)).toEqual(weapons)
  })
  it("is not the start when it misses a minimum, even one the members' own builds miss", () => {
    const { database, teamId, pieces } = team()
    const better = warm({
      [ayaka]: pieces[gladiators],
      [shenhe]: pieces[noblesse],
    })
    const first = prepared(database, teamId)
    expect(
      chooseTeamStart(first.setup, first.steps.worsened, first.request, [
        better,
      ]).kind
    ).toBe('warm')
    // (no build reaches it: the members' own miss it by as much as the warm start)
    const shenheChar = database.teams.get(teamId)!.loadoutData[1]!.teamCharId
    database.optConfigs.set(database.teamChars.get(shenheChar)!.optConfigId, {
      statFilters: {
        [JSON.stringify(['basic', 'eleMas'])]: [
          { value: 5000, disabled: false },
        ],
      },
    })
    const { setup, steps, request } = prepared(database, teamId)
    expect(setup.before.unmet[shenhe]).toHaveLength(1)
    expect(chooseTeamStart(setup, steps.worsened, request, [better]).kind).toBe(
      'cold'
    )
  })
  it("keeps the members' own builds on a tie", () => {
    const { database, teamId, pieces } = team()
    const { setup, steps, request } = prepared(database, teamId)
    const own = JSON.stringify(setup.state)
    // (the flowers are alike: swapped, each member keeps its 4-piece set)
    const start = chooseTeamStart(setup, steps.worsened, request, [
      warm({
        [ayaka]: { ...pieces[noblesse], flower: pieces[gladiators].flower },
        [shenhe]: { ...pieces[gladiators], flower: pieces[noblesse].flower },
      }),
    ])
    expect(start.kind).toBe('cold')
    expect(start.members).toEqual({})
    expect(JSON.stringify(setup.state)).toBe(own)
  })
  it('starts from a better team, and the run ends no lower', async () => {
    const run = async (warmed: boolean) => {
      const { database, teamId, pieces } = team()
      const result = (await optimizeTeam({
        database,
        teamId,
        gender: 'F',
        teamOpt: baseTeamOpt,
        solve: bruteForce,
        skipRankings: true,
        ...(warmed && {
          warmStarts: [
            warm({ [ayaka]: pieces[gladiators], [shenhe]: pieces[noblesse] }),
          ],
        }),
      })) as TeamOptResult
      return { result, pieces }
    }
    const cold = await run(false)
    const { result, pieces } = await run(true)
    expect(result.start).toMatchObject({
      kind: 'warm',
      label: 'team',
      members: { [ayaka]: source, [shenhe]: source },
    })
    expect(result.after.total).toBeGreaterThanOrEqual(result.start!.value)
    // (the search from the members' own builds gets there too, a warm one begins there)
    expect(result.start!.value).toBeGreaterThan(result.before.total * 1.01)
    expect(result.after.total).toBeGreaterThanOrEqual(
      cold.result.after.total * (1 - 1e-9)
    )
    expect(result.builds[ayaka]).toEqual(pieces[gladiators])
    // ("before" stays what the members wear)
    expect(result.before.total).toBeCloseTo(cold.result.before.total, 6)
    expect(cold.result.start).toBeUndefined()
  }, 120_000)
})
