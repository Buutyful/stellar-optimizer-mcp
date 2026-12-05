/**
 * Warm starts (`chooseTeamStart`): Ayaka wears Noblesse Oblige and Shenhe Gladiator's Finale, the
 * pieces otherwise alike. Gladiator's on Ayaka and Noblesse on Shenhe is better, and neither
 * member's own step finds it (`teamOptSetSwap.test.ts`): a warm start that has it does.
 */
import { SandboxStorage } from '@genshin-optimizer/common/database'
import type {
  ArtifactSetKey,
  ArtifactSlotKey,
  CharacterKey,
  MainStatKey,
  SubstatKey,
} from '@genshin-optimizer/gi/consts'
import {
  allArtifactSlotKeys,
  charKeyToLocCharKey,
} from '@genshin-optimizer/gi/consts'
import type {
  ArtSetExclusion,
  ICachedArtifact,
  LoadoutDatum,
  TeamOpt,
  TeamOptAttack,
} from '@genshin-optimizer/gi/db'
import { ArtCharDatabase, initTeamOpt } from '@genshin-optimizer/gi/db'
import type { OptNode } from '@genshin-optimizer/gi/wr'
import { precompute } from '@genshin-optimizer/gi/wr'
import { describe, expect, it } from 'vitest'
import { teamOptArtValues } from '../evaluate'
import { meetsSetRules } from '../setRules'
import { optimizeTeam } from '../solve'
import type {
  TeamOptResult,
  TeamOptSolver,
  TeamOptWarmStart,
} from '../solveTypes'
import { createTeamSetup } from '../teamSetup'
import { chooseTeamStart, warmStartState } from '../teamStarts'
import { createTeamSteps } from '../teamSteps'

const ayaka: CharacterKey = 'KamisatoAyaka'
const shenhe: CharacterKey = 'Shenhe'
const noblesse: ArtifactSetKey = 'NoblesseOblige'
const gladiators: ArtifactSetKey = 'GladiatorsFinale'
const mains: Record<ArtifactSlotKey, MainStatKey> = {
  flower: 'hp',
  plume: 'atk',
  sands: 'atk_',
  goblet: 'cryo_dmg_',
  circlet: 'critDMG_',
}
const substats: { key: SubstatKey; value: number }[] = [
  { key: 'critRate_', value: 10.5 },
  { key: 'critDMG_', value: 21 },
  { key: 'atk_', value: 5.8 },
  { key: 'eleMas', value: 23 },
  { key: 'def_', value: 7.3 },
]

function team(ayakaExclusion?: ArtSetExclusion) {
  const database = new ArtCharDatabase(1, new SandboxStorage({}))
  const weapons: Record<string, string> = {}
  for (const [key, weapon] of [
    [ayaka, 'MistsplitterReforged'],
    [shenhe, 'CalamityQueller'],
  ] as const) {
    database.chars.set(key, {
      key,
      level: 90,
      ascension: 6,
      talent: { auto: 9, skill: 9, burst: 9 },
      constellation: 0,
    })
    weapons[key] = database.weapons.new({
      key: weapon,
      level: 90,
      ascension: 6,
      refinement: 1,
      location: charKeyToLocCharKey(key),
      lock: false,
    })
  }
  const spareSword = database.weapons.new({
    key: 'FavoniusSword',
    level: 90,
    ascension: 6,
    refinement: 1,
    location: '',
    lock: false,
  })
  const pieces = {} as Record<ArtifactSetKey, Record<ArtifactSlotKey, string>>
  for (const [setKey, wearer] of [
    [noblesse, ayaka],
    [gladiators, shenhe],
  ] as const) {
    pieces[setKey] = {} as Record<ArtifactSlotKey, string>
    for (const slotKey of allArtifactSlotKeys)
      pieces[setKey][slotKey] = database.arts.new({
        setKey,
        slotKey,
        level: 20,
        rarity: 5,
        mainStatKey: mains[slotKey],
        location: charKeyToLocCharKey(wearer),
        lock: false,
        substats: substats.filter((s) => s.key !== mains[slotKey]).slice(0, 4),
      })
  }
  const ayakaId = database.teamChars.new(ayaka, {
    conditional: {
      KamisatoAyaka: { afterBurst: 'on' },
      NoblesseOblige: { set4: 'on' },
    },
  })
  const shenheId = database.teamChars.new(shenhe, {
    conditional: {
      Shenhe: { quill: 'quill', burst: 'burst' },
      NoblesseOblige: { set4: 'on' },
    },
  })
  if (ayakaExclusion)
    database.optConfigs.set(database.teamChars.get(ayakaId)!.optConfigId, {
      artSetExclusion: ayakaExclusion,
    })
  const teamId = database.teams.new({
    loadoutData: [
      { teamCharId: ayakaId },
      { teamCharId: shenheId },
    ] as LoadoutDatum[],
  })
  return { database, teamId, weapons, spareSword, pieces }
}

const attack = (path: string[], hits: number): TeamOptAttack => ({
  path,
  hits,
  hitMode: 'avgHit',
})

const baseTeamOpt: TeamOpt = {
  ...initTeamOpt(),
  attacks: {
    [ayaka]: [attack(['burst', 'cutting'], 19), attack(['normal', '0'], 30)],
    [shenhe]: [attack(['skill', 'press'], 2)],
  },
  fullSearch: true,
}

function evalAt(nodes: OptNode[], arts: ICachedArtifact[]): number[] {
  const compute = precompute(nodes, {}, (r) => r.path[1], arts.length)
  return compute(arts.map((a) => ({ values: teamOptArtValues(a, 0) })) as never)
}
const bruteForce: TeamOptSolver = async ({
  arts,
  objective,
  constraints,
  exclusion,
}) => {
  const bySlot = allArtifactSlotKeys.map((s) =>
    arts.filter((a) => a.slotKey === s)
  )
  const nodes = [objective, ...constraints.map((c) => c.value)]
  let best: { value: number; artifactIds: string[] } | undefined
  const rec = (i: number, picked: ICachedArtifact[]) => {
    if (i === bySlot.length) {
      if (!meetsSetRules(picked, exclusion)) return
      const [value, ...cons] = evalAt(nodes, picked)
      if (constraints.some((c, j) => !(cons[j] >= c.min))) return
      if (!best || value > best.value)
        best = { value, artifactIds: picked.map((a) => a.id) }
      return
    }
    for (const art of bySlot[i]) rec(i + 1, [...picked, art])
  }
  rec(0, [])
  return best
}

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
        setSwaps: false,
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
    expect(result.start!.value).toBeGreaterThan(cold.result.after.total * 1.01)
    expect(result.builds[ayaka]).toEqual(pieces[gladiators])
    // ("before" stays what the members wear)
    expect(result.before.total).toBeCloseTo(cold.result.before.total, 6)
    expect(cold.result.start).toBeUndefined()
  }, 120_000)
})
