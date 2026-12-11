// @vitest-environment jsdom
import { SandboxStorage } from '@genshin-optimizer/common/database'
import { defaultEnergyCalculator } from '@genshin-optimizer/engine/energy'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import {
  ArtCharDatabase,
  initTeamOpt,
  type LoadoutDatum,
} from '@genshin-optimizer/gi/db'
import { loadAgentRuns, saveAgentRuns } from '@genshin-optimizer/gi/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  InvestmentPath,
  InvestmentPlan,
} from '../TeamOptimize/consInvestment'
import { comparisonBaseRun, recordComparison } from './comparisonHistory'
import { energyBreakdown } from './energyBreakdown'
import { planSummary } from './investment'
import { reachableAlternative, unmetSummary } from './unmet'

function team(keys: CharacterKey[], energySource: 'manual' | 'calculator') {
  const database = new ArtCharDatabase(1, new SandboxStorage({}))
  const loadoutData = keys.map((key) => {
    database.chars.getWithInitWeapon(key)
    return { teamCharId: database.teamChars.new(key), buildType: 'equipped' }
  }) as LoadoutDatum[]
  const teamId = database.teams.new({ loadoutData })
  database.teams.set(teamId, {
    teamOpt: {
      ...initTeamOpt(),
      energySource,
      energyCalculator: defaultEnergyCalculator(keys),
    },
  })
  return { database, teamId }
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

describe('an Investment comparison for the agent', () => {
  const scope = {
    keys: ['RaidenShogun', 'Bennett'] as CharacterKey[],
    baseCons: [0, 6],
    baseSig: [0, 0],
  }
  const path = (
    cons: number[],
    sig: number[],
    cost: number,
    dps: number,
    unmet = false
  ): InvestmentPath => ({
    cons,
    sig,
    cost,
    dps,
    gainPct: dps / 1000 - 1,
    dpsGain: dps - 1000,
    gainPerPull: cost ? (dps / 1000 - 1) / cost : 0,
    ...(unmet ? { unmet } : {}),
  })
  const base = path([0, 6], [0, 0], 0, 1000)
  const plan: InvestmentPlan = {
    base,
    byBudget: {
      1: [path([1, 6], [0, 0], 1, 1100), path([0, 6], [1, 0], 1, 1050)],
      2: [path([2, 6], [0, 0], 2, 1400, true), path([1, 6], [1, 0], 2, 1180)],
    },
    bestByCost: [base],
    singles: { cons: {}, sig: {} },
    maxBudget: 2,
  }

  it('names each path’s pulls and its gain, budget by budget', () => {
    const summary = planSummary('t', plan, scope)
    expect(summary.byBudget[0]).toMatchObject({
      pulls: 1,
      best: { upgrade: 'RaidenShogun C0→C1', dps: 1100, gainPercent: 10 },
      others: [
        {
          upgrade: 'EngulfingLightning R0→R1 (RaidenShogun)',
          gainPercent: 5,
        },
      ],
    })
    expect(summary.byBudget[1].best).toMatchObject({
      requirementsUnmet: true,
    })
    // (the best per pull is one that meets the requirements)
    expect(summary.bestPerPull).toMatchObject({
      pulls: 1,
      upgrade: 'RaidenShogun C0→C1',
    })
    expect(summary.base.signatures).toEqual({
      RaidenShogun: 'EngulfingLightning R0',
    })
  })

  it('marks the paths and copies that lower a member’s Energy Recharge target', () => {
    const point = (raiden: number, bennett: number) => ({
      team: 0,
      members: {},
      builds: {},
      energyNeeded: { RaidenShogun: raiden, Bennett: bennett },
    })
    const lowered = {
      ...path([1, 6], [0, 0], 1, 1100),
      point: point(203.44, 160),
    }
    // (a drop under 5 points is left alone: the kept artifacts barely miss it)
    const level = { ...path([0, 6], [1, 0], 1, 1050), point: point(252, 158) }
    const withEnergy: InvestmentPlan = {
      ...plan,
      base: { ...base, point: point(255, 160) },
      byBudget: { 1: [lowered, level] },
      singles: {
        cons: { 0: { 1: { dps: 1100, point: point(203.44, 160) } } },
        sig: {},
      },
      maxBudget: 1,
    }
    const [best, other] = [
      planSummary('t', withEnergy, scope).byBudget[0].best,
      planSummary('t', withEnergy, scope).byBudget[0].others?.[0],
    ]
    expect(best).toMatchObject({
      energyRechargeLowered: { RaidenShogun: '255% → 203.4%' },
    })
    expect(other).not.toHaveProperty('energyRechargeLowered')
    expect(planSummary('t', withEnergy, scope, { full: true }).singles).toEqual(
      {
        RaidenShogun: {
          C1: '+10% (Energy Recharge target lowered: RaidenShogun 255% → 203.4%)',
        },
      }
    )

    const { database, teamId } = team(['RaidenShogun', 'Bennett'], 'manual')
    recordComparison(database, teamId, withEnergy, scope, 7)
    const [kept] = loadAgentRuns().comparisons ?? []
    expect(kept.byBudget[0].paths[0].energyLowered).toEqual({
      RaidenShogun: [255, 203.4],
    })
    expect(kept.byBudget[0].paths[1].energyLowered).toBeUndefined()
    expect(kept.singles[0].cons[1].energyLowered).toEqual({
      RaidenShogun: [255, 203.4],
    })
  })

  it('keeps every set of copies a comparison played when it was asked for all', () => {
    const played = [
      path([1, 6], [0, 0], 1, 1100),
      path([0, 6], [1, 0], 1, 1050),
      path([0, 6], [0, 1], 1, 1010),
    ]
    const every: InvestmentPlan = {
      ...plan,
      byBudget: { 1: played.slice(0, 1) },
      maxBudget: 1,
      all: played,
    }
    expect(planSummary('t', every, scope).everySet).toMatch(/^3 sets/)
    expect(planSummary('t', plan, scope)).not.toHaveProperty('everySet')

    const { database, teamId } = team(['RaidenShogun', 'Bennett'], 'manual')
    recordComparison(database, teamId, every, scope, 7)
    const [kept] = loadAgentRuns().comparisons ?? []
    expect(kept.byBudget[0].paths).toHaveLength(1)
    expect(kept.points?.map((p) => [p.cons, p.sig, p.dps])).toEqual([
      [[1, 6], [0, 0], 1100],
      [[0, 6], [1, 0], 1050],
      [[0, 6], [0, 1], 1010],
    ])
  })

  it('shows one path per budget with top 1', () => {
    const summary = planSummary('t', plan, scope, { top: 1 })
    expect(summary.byBudget.every((b) => !('others' in b))).toBe(true)
  })

  it('is kept once in the Run history, with the run it compares from', () => {
    const { database, teamId } = team(['RaidenShogun', 'Bennett'], 'manual')
    saveAgentRuns({
      next: 2,
      runs: [
        {
          runId: 'r1',
          db: database.dbIndex,
          teamId,
          savedAt: 42,
          search: 'quick',
          settings: {},
          constellations: {},
          dps: 1000,
          damage: 20000,
          rotationSeconds: 20,
          members: [],
        },
      ],
    })
    const at = Date.parse('2026-12-05T14:00:00.000Z')
    expect(recordComparison(database, teamId, plan, scope, 42, at)).toBe('i1')
    // (read again, or the same comparison read once the page reloaded)
    expect(recordComparison(database, teamId, plan, scope, 42)).toBe('i1')
    expect(recordComparison(database, teamId, { ...plan }, scope, 42)).toBe(
      'i1'
    )
    const kept = loadAgentRuns().comparisons ?? []
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({
      id: 'i1',
      teamId,
      foundAt: '2026-12-05T14:00:00.000Z',
      resultSavedAt: 42,
      keys: ['RaidenShogun', 'Bennett'],
      signatures: ['EngulfingLightning', null],
      base: { cons: [0, 6], sig: [0, 0], dps: 1000 },
      pulls: 2,
      byBudget: [
        {
          pulls: 1,
          paths: [
            { cons: [1, 6], sig: [0, 0], cost: 1, dps: 1100 },
            { cons: [0, 6], sig: [1, 0], cost: 1, dps: 1050 },
          ],
        },
        {
          pulls: 2,
          paths: [
            { cons: [2, 6], cost: 2, dps: 1400, unmet: true },
            { cons: [1, 6], sig: [1, 0], cost: 2, dps: 1180 },
          ],
        },
      ],
    })
    expect(comparisonBaseRun(database, teamId, 42)).toBe('r1')
    // (the same comparison of another result is another one)
    expect(recordComparison(database, teamId, { ...plan }, scope, 43)).toBe(
      'i2'
    )
    expect(comparisonBaseRun(database, teamId, 43)).toBeUndefined()
  })
})

describe('an Energy Recharge minimum no build reaches', () => {
  const shortfall = {
    Bennett: [
      { path: ['basic', 'enerRech_'], value: 2.474, min: 3.05 },
      { path: ['total', 'critRate_'], value: 0.4, min: 0.5 },
    ],
  }

  it('says what it needs and what the best build reaches, in percent', () => {
    expect(unmetSummary(shortfall)).toEqual({
      Bennett: [
        { stat: 'enerRech_', needs: 305, reaches: 247.4, unit: '%' },
        { stat: 'critRate_', needs: 50, reaches: 40, unit: '%' },
      ],
    })
  })

  it('proposes the reachable ER as a team_options call, keeping the others’ minimums', () => {
    const { database, teamId } = team(['Bennett', 'Sucrose'], 'manual')
    const alternative = reachableAlternative(database, teamId, shortfall)
    expect(alternative).toMatchObject({
      reachableEnergyRecharge: { Bennett: 247.4 },
      teamOptions: {
        teamId,
        energy: 'manual',
        minEnergyRecharge: { Bennett: 247.4, Sucrose: 100 },
      },
      alsoUnmet: expect.stringMatching(/Bennett critRate_/),
    })
    expect(alternative).not.toHaveProperty('energyNote')
  })

  it('warns that automatic energy becomes manual', () => {
    const { database, teamId } = team(['Bennett', 'Sucrose'], 'calculator')
    expect(reachableAlternative(database, teamId, shortfall)).toHaveProperty(
      'energyNote'
    )
  })
})

describe('the ER calculator’s working', () => {
  it('gives each member’s Bursts, the energy they spend and where it comes from', () => {
    const { database, teamId } = team(['Bennett', 'Sucrose'], 'calculator')
    const breakdown = energyBreakdown(
      database,
      teamId,
      database.teams.get(teamId)!.teamOpt!
    ) as {
      method: string
      members: Record<string, Record<string, unknown>>
    }
    expect(breakdown.method).toMatch(/^average/)
    const bennett = breakdown.members['Bennett']
    expect(bennett).toMatchObject({
      targetPercent: expect.any(Number),
      setBy: expect.any(String),
      burst: { cost: 60, perRotation: 1, energySpentPerRotation: 60 },
      particleEnergyAt100: {
        total: expect.any(Number),
        own: expect.any(Number),
        team: { Sucrose: expect.any(Number) },
      },
      plays: { fieldTimePercent: 50, skill: expect.stringMatching(/×/) },
    })
  })

  it('says when the calculator is not filled in yet', () => {
    const { database, teamId } = team(['Bennett'], 'calculator')
    const teamOpt = { ...initTeamOpt(), energySource: 'calculator' as const }
    expect(energyBreakdown(database, teamId, teamOpt)).toEqual({
      note: expect.stringMatching(/not filled in yet/),
    })
  })
})
