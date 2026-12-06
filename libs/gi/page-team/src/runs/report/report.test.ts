import type {
  AgentComparison,
  AgentRun,
  AgentRunMember,
} from '@genshin-optimizer/gi/ui'
import { describe, expect, it } from 'vitest'
import { reportCatalog } from './catalog'
import { IconSheet } from './icons'
import { qualityOf, runIssues, teamReportModel } from './model'
import { pullPlans } from './plans'
import { pullPriorities } from './priority'
import { pullPriorityReport } from './pullPriorityReport'
import { rotationView } from './rotation'
import { teamDpsReport } from './teamDpsReport'

const member = (
  key: string,
  damage: number,
  extra: Partial<AgentRunMember> = {}
): AgentRunMember =>
  ({
    key,
    optimized: true,
    dps: damage / 20,
    damage,
    sharePercent: 25,
    weapon: 'DullBlade R1',
    sets: '4pc HeartOfTheFurnace',
    mainStats: 'atk_ / atk_ / critRate_',
    energyRecharge: 120,
    ...extra,
  }) as AgentRunMember

let id = 0
function run(
  keys: string[],
  dps: number,
  extra: Partial<AgentRun> & { cons?: Record<string, number> } = {}
): AgentRun {
  const { cons = {}, ...rest } = extra
  id++
  return {
    runId: `r${id}`,
    db: 1,
    teamId: 'team_a',
    teamName: 'Team A',
    label: `Run ${id}`,
    foundAt: new Date(Date.UTC(2026, 11, 5, 12, id)).toISOString(),
    savedAt: id,
    search: 'full',
    settings: {
      optimize: keys,
      optimizeWeapons: true,
      useOtherCharacters: true,
      energy: 'auto',
    },
    constellations: Object.fromEntries(keys.map((k) => [k, cons[k] ?? 0])),
    dps,
    damage: dps * 20,
    rotationSeconds: 20,
    members: keys.map((key, i) => member(key, (dps * 20 * (4 - i)) / 10)),
    ...rest,
  } as AgentRun
}

const catalog = reportCatalog({
  character: (key) => ({ Anastasya: 'Anastasya' })[key],
  weapon: () => undefined,
  set: (key) =>
    ({ HeartOfTheFurnace: 'Heart of the Furnace' })[key as 'HeartOfTheFurnace'],
})

const ana = ['Anastasya', 'Alyosha', 'Diona', 'Sucrose']

describe('run quality', () => {
  it('ranks only Full search runs with every member’s artifacts', () => {
    expect(qualityOf(runIssues(run(ana, 100)))).toBe('standard')
    expect(qualityOf(runIssues(run(ana, 100, { search: 'quick' })))).toBe(
      'exploratory'
    )
    const missing = run(ana, 100)
    missing.members[1] = member('Alyosha', 10, {
      sets: 'no set bonus',
      mainStats: '- / - / -',
    })
    expect(runIssues(missing)).toContain('missingPieces')
    expect(qualityOf(runIssues(missing))).toBe('invalid')
    const manual = run(ana, 100)
    manual.settings = { ...manual.settings, energy: 'manual' }
    expect(qualityOf(runIssues(manual))).toBe('nonStandard')
    const t9 = run(ana, 100, {
      talents: { Anastasya: [10, 9, 10], Alyosha: [10, 10, 10] },
    })
    expect(runIssues(t9)).toEqual(['talentsBelowTen'])
  })

  it('tells apart runs found with other talents', () => {
    const t9 = run(ana, 100, { talents: { Anastasya: [9, 9, 9] } })
    const t10 = run(ana, 110, { talents: { Anastasya: [10, 10, 10] } })
    const model = teamReportModel([t9, t10])
    expect(model.scenarios).toHaveLength(2)
    expect(model.builds).toHaveLength(1)
    expect(model.builds[0].best.run).toBe(t10)
  })
})

describe('teamReportModel', () => {
  it('folds runs of one question into a scenario, keeping its best run', () => {
    const a = run(ana, 200_000)
    const b = run(ana, 190_000)
    const model = teamReportModel([a, b])
    expect(model.scenarios).toHaveLength(1)
    expect(model.scenarios[0].run).toBe(a)
    expect(model.scenarios[0].spreadPercent).toBeCloseTo(5)
    expect(model.repeats).toBe(1)
  })

  it('prefers a house-standard run to a higher exploratory one', () => {
    const quick = run(ana, 250_000, { search: 'quick' })
    const full = run(ana, 200_000)
    const model = teamReportModel([quick, full])
    expect(model.builds[0].best.run).toBe(full)
    expect(model.builds[0].rank).toBe(1)
  })

  it('ranks builds, leaves the exploratory ones unranked, and finds the best for each cost', () => {
    const cheap = run(['Alyosha', 'Diona', 'Sucrose', 'Bennett'], 150_000, {
      teamId: 'team_b',
    })
    const c0 = run(ana, 200_000, { teamId: 'team_c' })
    const c2 = run(ana, 300_000, { teamId: 'team_c', cons: { Anastasya: 2 } })
    const worse = run(['Anastasya', 'Diona', 'Sucrose', 'Bennett'], 180_000, {
      teamId: 'team_d',
    })
    const quick = run(
      ['Anastasya', 'Xiangling', 'Sucrose', 'Bennett'],
      400_000,
      {
        teamId: 'team_e',
        search: 'quick',
      }
    )
    const model = teamReportModel([cheap, c0, c2, worse, quick])
    expect(model.builds.map((b) => b.best.run)).toEqual([
      c2,
      c0,
      worse,
      cheap,
      quick,
    ])
    expect(model.builds.map((b) => b.rank)).toEqual([1, 2, 3, 4, 0])
    expect(model.builds.map((b) => b.best.cost)).toEqual([3, 1, 1, 0, 1])
    // (cost 0: 150k; cost 1: 200k; cost 3: 300k; the 180k build is beaten at its cost)
    expect(model.frontier.map((b) => b.best.run)).toEqual([cheap, c0, c2])
  })

  it('lists members by the damage they deal', () => {
    const r = run(ana, 100_000)
    r.members[3].damage = 9e9
    expect(teamReportModel([r]).builds[0].keys[0]).toBe('Sucrose')
  })
})

const comparison = (
  id: string,
  foundAt: string,
  extra: Partial<AgentComparison> = {}
): AgentComparison => ({
  id,
  db: 1,
  teamId: 'team_c',
  teamName: 'Team C',
  foundAt,
  keys: ['Anastasya', 'Alyosha'] as AgentComparison['keys'],
  signatures: ['Silverdawn', null],
  base: { cons: [0, 6], sig: [0, 0], dps: 100 },
  pulls: 2,
  byBudget: [
    {
      pulls: 1,
      paths: [
        { cons: [1, 6], sig: [0, 0], cost: 1, dps: 120 },
        { cons: [0, 6], sig: [1, 0], cost: 1, dps: 110 },
      ],
    },
    {
      pulls: 2,
      paths: [
        { cons: [0, 6], sig: [2, 0], cost: 2, dps: 150 },
        { cons: [2, 6], sig: [0, 0], cost: 2, dps: 145 },
        { cons: [1, 6], sig: [1, 0], cost: 2, dps: 140 },
      ],
    },
  ],
  singles: [
    { cons: { 1: { dps: 120 }, 2: { dps: 145 } }, sig: { 1: { dps: 110 } } },
    { cons: {}, sig: {} },
  ],
  ...extra,
})

describe('pullPlans', () => {
  it('keeps the latest comparison of a starting point and orders pulls one at a time', () => {
    const plans = pullPlans(
      [
        comparison('i1', '2026-12-05T10:00:00Z'),
        comparison('i2', '2026-12-05T11:00:00Z'),
      ],
      [],
      1
    )
    expect(plans).toHaveLength(1)
    const [plan] = plans
    expect(plan.id).toBe('i2')
    expect(plan.replaces).toEqual(['i1'])
    // (the ladder keeps C1, so its second step is C2 or C1 + R1, not the budget's best R2)
    expect(plan.steps.map((s) => s.dps)).toEqual([120, 145])
    expect(plan.steps.map((s) => Math.round(s.addsPercent))).toEqual([20, 25])
    expect(plan.steps[1].changes).toEqual([
      { key: 'Anastasya', kind: 'cons', from: 1, to: 2 },
    ])
    expect(plan.budgets.map((b) => b.onLadder)).toEqual([true, false])
    expect(plan.bestPerPull?.dps).toBe(150)
    expect(plan.singles[0].items.map((i) => `${i.kind}${i.level}`)).toEqual([
      'cons1',
      'cons2',
      'sig1',
    ])
  })
})

describe('pullPriorities', () => {
  it('stops at the copies worth the most per pull, constellations and signature together', () => {
    const [priority, ...rest] = pullPriorities(
      [comparison('i1', '2026-12-05T10:00:00Z')],
      [],
      1
    )
    // (Alyosha has no copies measured)
    expect(rest).toEqual([])
    expect(priority.key).toBe('Anastasya')
    // (C1 alone adds 20%, C2 45%: 22.5% a pull, so C2 is the stop and C1 is passed through)
    expect(priority.main.cons.map((v) => [v.level, v.stop])).toEqual([
      [1, false],
      [2, true],
    ])
    expect(
      priority.order.map((step) => [
        step.kind,
        step.level,
        step.pulls,
        Math.round(step.addsPercent),
      ])
    ).toEqual([
      ['cons', 2, 2, 45],
      ['sig', 1, 1, 10],
    ])
  })

  it('keeps a character to the one asked for', () => {
    expect(
      pullPriorities(
        [comparison('i1', '2026-12-05T10:00:00Z')],
        [],
        1,
        'Alyosha'
      )
    ).toEqual([])
  })
})

describe('rotationView', () => {
  it('reads who acts by name or nickname, groups, optional actions and the loop', () => {
    const members = ['Mitya', 'Alyosha', 'Anastasya'].map((key) => ({
      key,
      name: key,
    }))
    const { steps, loopsTo } = rotationView(
      'Mitya E -> Alyosha E Q? -> Tsaritsa hE Q 3[N5 D] E -> Mitya',
      members
    )
    expect(steps.map((s) => s.key)).toEqual(['Mitya', 'Alyosha', 'Anastasya'])
    expect(loopsTo).toBe('Mitya')
    expect(steps[1].actions.map((a) => [a.text, a.kind, a.optional])).toEqual([
      ['E', 'skill', false],
      ['Q?', 'burst', true],
    ])
    const group = steps[2].actions[2]
    expect(group.times).toBe(3)
    expect(group.items?.map((a) => [a.text, a.kind])).toEqual([
      ['N5', 'attack'],
      ['D', 'move'],
    ])
  })
})

describe('the pages', () => {
  it('escape what the runs say and give every team its own view', () => {
    const r = run(['<img src=x onerror=alert(1)>', ...ana.slice(1)], 200_000, {
      label: 'Bench P7: Furnace on Alyosha',
      teamName: 'Stand-alone TC',
      rotation: 'Alyosha E -> <svg onload=alert(1)> Q -> Alyosha',
    })
    const html = teamDpsReport(teamReportModel([r]), catalog)
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<svg onload')
    expect(html).toContain('&lt;svg')
    // (labels and team names are not shown: the sheet is the team itself)
    expect(html).not.toContain('Bench P7')
    expect(html).not.toContain('Stand-alone')
    expect(html).toContain('id="overview"')
    expect(html).toContain(`id="${teamReportModel([r]).builds[0].id}"`)
  })

  it('show the rotation and each member’s Energy Recharge against what it needs', () => {
    const r = run(ana, 200_000, {
      rotation: 'Anastasya E Q -> Alyosha E -> Anastasya',
    })
    r.members[0] = member('Anastasya', 9e5, {
      energyRecharge: 150,
      energyNeeded: 140,
    })
    const html = teamDpsReport(teamReportModel([r]), catalog)
    expect(html).toContain('<h2>Rotation</h2>')
    expect(html).toContain('needs 140%')
  })

  it('show a character’s priority, with only that character when asked', () => {
    const html = pullPriorityReport(
      [comparison('i1', '2026-12-05T10:00:00Z')],
      { runs: [], db: 1, character: 'Anastasya' },
      catalog
    )
    expect(html).toContain('id="pull-anastasya"')
    expect(html).not.toContain('id="overview"')
    expect(html).toContain('C1 to C2 · 2 pulls')
  })

  it('write each picture once, and only pictures', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    const sheet = new IconSheet({
      character: { Anastasya: png, Alyosha: 'javascript:alert(1)' },
    })
    expect(sheet.cls('character', 'Anastasya')).toBe('i0')
    expect(sheet.cls('character', 'Anastasya')).toBe('i0')
    expect(sheet.cls('character', 'Alyosha')).toBeUndefined()
    expect(sheet.css()).toBe(`.i0{background-image:url("${png}")}`)
  })
})
