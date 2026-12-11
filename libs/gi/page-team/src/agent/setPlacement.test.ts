// @vitest-environment jsdom
import type { AgentRun } from '@genshin-optimizer/gi/ui'
import { describe, expect, it } from 'vitest'
import { setPlacementReview } from './setPlacement'

type Member = [key: string, sets: string, sharePercent: number]

function run(
  runId: string,
  dps: number,
  members: Member[],
  extra: Partial<AgentRun> = {}
): AgentRun {
  return {
    runId,
    db: 2,
    teamId: 'team_ana',
    search: 'full',
    settings: {},
    constellations: { Anastasya: 2, Odette: 2, YaeMiko: 1, Danica: 0 },
    dps,
    damage: dps * 20,
    rotationSeconds: 20,
    members: members.map(([key, sets, sharePercent]) => ({
      key: key as AgentRun['members'][number]['key'],
      optimized: true,
      dps: null,
      damage: 0,
      sharePercent,
      weapon: null,
      sets,
      mainStats: '',
    })),
    ...extra,
  }
}

/** r130: Odette C2 holds Furnace and Yae TotM, while Danica deals 2.2% in Noblesse */
const furnaceOnOdette = run('r130', 555056, [
  ['Odette', '4pc HeartOfTheFurnace', 16.6],
  ['Anastasya', '4pc DisenchantmentInDeepShadow', 60.9],
  ['YaeMiko', '4pc TenacityOfTheMillelith', 20.2],
  ['Danica', '4pc NoblesseOblige', 2.2],
])
const furnaceOnDanica = (runId: string, dps: number, extra = {}) =>
  run(
    runId,
    dps,
    [
      ['Odette', '4pc LegacyOfTheFirstChronicle', 21],
      ['Anastasya', '4pc DisenchantmentInDeepShadow', 57],
      ['YaeMiko', '4pc TenacityOfTheMillelith', 19],
      ['Danica', '4pc HeartOfTheFurnace', 3],
    ],
    extra
  )

describe('setPlacementReview', () => {
  it('flags a damage dealer wearing a team buff that no run has moved', () => {
    const review = setPlacementReview(furnaceOnOdette, [furnaceOnOdette])
    expect(
      review.map(({ set, wornBy, verdict, couldHold }) => ({
        set,
        wornBy,
        verdict,
        couldHold,
      }))
    ).toEqual([
      {
        set: 'HeartOfTheFurnace',
        wornBy: 'Odette',
        verdict: 'untested',
        couldHold: ['Danica'],
      },
      {
        set: 'TenacityOfTheMillelith',
        wornBy: 'YaeMiko',
        verdict: 'untested',
        couldHold: ['Danica'],
      },
    ])
  })

  it('names the run that beat it with the set moved', () => {
    const better = furnaceOnDanica('r200', 580000)
    const [furnace] = setPlacementReview(furnaceOnOdette, [
      furnaceOnOdette,
      better,
    ])
    expect(furnace.verdict).toBe('beaten')
    expect(furnace.tried).toEqual({
      runId: 'r200',
      wornBy: 'Danica',
      dps: 580000,
      vsPercent: 4.5,
    })
  })

  it('says the placement held when the move lost', () => {
    const worse = furnaceOnDanica('r200', 540000)
    const [furnace] = setPlacementReview(furnaceOnOdette, [
      furnaceOnOdette,
      worse,
    ])
    expect(furnace.verdict).toBe('held')
    expect(furnace.tried?.vsPercent).toBe(-2.7)
  })

  it('counts a run that leaves the buff out as a try', () => {
    // r213: Yae on DIDS and no one in TotM
    const withoutTotm = run('r213', 540000, [
      ['Odette', '4pc HeartOfTheFurnace', 17],
      ['Anastasya', '4pc DisenchantmentInDeepShadow', 58],
      ['YaeMiko', '4pc DisenchantmentInDeepShadow', 23],
      ['Danica', '4pc NoblesseOblige', 2],
    ])
    const totm = setPlacementReview(furnaceOnOdette, [
      furnaceOnOdette,
      withoutTotm,
    ]).find(({ set }) => set === 'TenacityOfTheMillelith')
    expect(totm?.verdict).toBe('held')
    expect(totm?.tried?.wornBy).toBeNull()
    expect(totm?.note).toContain('r213, without TenacityOfTheMillelith')
  })

  it('counts only Full runs of the same team at the same constellations', () => {
    const others = [
      furnaceOnDanica('r201', 600000, { search: 'quick' }),
      furnaceOnDanica('r202', 600000, { teamId: 'team_other' }),
      furnaceOnDanica('r203', 600000, { db: 1 }),
      furnaceOnDanica('r204', 600000, {
        constellations: { Anastasya: 2, Odette: 0, YaeMiko: 1, Danica: 0 },
      }),
    ]
    const [furnace] = setPlacementReview(furnaceOnOdette, [
      furnaceOnOdette,
      ...others,
    ])
    expect(furnace.verdict).toBe('untested')
  })

  it('leaves teams of supports alone', () => {
    const supports = run('r81', 203147, [
      ['Alyosha', '4pc NoblesseOblige', 3.1],
      ['Anastasya', '4pc DisenchantmentInDeepShadow', 87.4],
      ['Qiqi', '4pc TenacityOfTheMillelith', 7.5],
      ['Beidou', '4pc HeartOfTheFurnace', 2],
    ])
    expect(setPlacementReview(supports, [supports])).toEqual([])
  })
})
