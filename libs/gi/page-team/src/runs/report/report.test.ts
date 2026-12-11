import type {
  AgentComparison,
  AgentRun,
  AgentRunMember,
} from '@genshin-optimizer/gi/ui'
import { describe, expect, it } from 'vitest'
import { builderLineups } from './builder'
import { builderReport } from './builderReport'
import { reportCatalog } from './catalog'
import { IconSheet } from './icons'
import {
  modelComparisons,
  qualityOf,
  roleOf,
  runIssues,
  teamReportModel,
} from './model'
import { comparedTeams, pullPath } from './path'
import { pullPlans } from './plans'
import { pullPriorities } from './priority'
import { pullPriorityReport } from './pullPriorityReport'
import { burstsLeftOut, openerView, rotationView } from './rotation'
import { LEVEL_PERCENT, takeaways } from './takeaways'
import { takeawaysReport } from './takeawaysReport'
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

  it('keeps a character’s role: DPS where it deals the most damage, Support where another does', () => {
    const carry = run(ana, 100_000, { teamId: 'dps' })
    const support = run(['Sucrose', 'Anastasya', 'Alyosha', 'Diona'], 90_000, {
      teamId: 'support',
    })
    expect(roleOf(carry, 'Anastasya')).toBe('DPS')
    expect(roleOf(support, 'Anastasya')).toBe('Support')
    expect(roleOf(support, 'Qiqi')).toBeUndefined()
    const runs = [carry, support]
    const asSupport = teamReportModel(runs, {
      character: 'Anastasya',
      role: 'Support',
    })
    expect(asSupport.runs).toEqual([support])
    expect(asSupport.role).toBe('Support')
    const asDps = teamReportModel(runs, { character: 'Anastasya', role: 'dps' })
    expect(asDps.runs).toEqual([carry])
    expect(asDps.role).toBe('DPS')
    // (other text only names the sheet, and a role needs a character)
    for (const options of [
      { character: 'Anastasya', role: 'Hypercarry' },
      { role: 'Support' },
    ]) {
      const all = teamReportModel(runs, options)
      expect(all.runs).toEqual(runs)
      expect(all.role).toBeUndefined()
    }
    // (an Investment comparison counts for the role of the run it started from)
    const from = (r: AgentRun, id: string) =>
      comparison(id, '2026-12-05T10:00:00Z', {
        teamId: r.teamId,
        resultSavedAt: r.savedAt,
      })
    const comparisons = [from(carry, 'i1'), from(support, 'i2')]
    expect(modelComparisons(asSupport, comparisons).map((c) => c.id)).toEqual([
      'i2',
    ])
    expect(
      modelComparisons(teamReportModel(runs), comparisons).map((c) => c.id)
    ).toEqual(['i1', 'i2'])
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

describe('the rotation drawn', () => {
  const members = ['Odette', 'Anastasya', 'YaeMiko', 'Danica'].map((key) => ({
    key,
    name: key,
  }))
  const body =
    'Odette E E -> YaeMiko E E E -> Danica Q -> Tsaritsa hE Q 2[N3 D] 2[N3 E] 2[N3 D] N2'
  const loop = `${body} -> Odette`

  it('puts in what a kit plays by itself: Danica’s Entry Skill at her swap-in', () => {
    const danica = rotationView(loop, members).steps.find(
      (s) => s.key === 'Danica'
    )
    expect(danica?.actions.map((a) => [a.text, !!a.automatic])).toEqual([
      ['E', true],
      ['Q', false],
    ])
    // (written, the Skill is hers to press)
    const [pressed] = rotationView(
      'Danica E Q -> Odette E -> Danica',
      members
    ).steps
    expect(pressed.actions.map((a) => [a.text, !!a.automatic])).toEqual([
      ['E', false],
      ['Q', false],
    ])
  })

  it('puts in Anastasya’s Triumph when a support loop leaves right after her Burst', () => {
    const support = 'Odette E E -> Tsaritsa tE Q -> Danica Q -> Odette'
    const ana = (view: ReturnType<typeof rotationView>) =>
      view.steps
        .find((s) => s.key === 'Anastasya')
        ?.actions.map((a) => [a.text, !!a.automatic])
    expect(ana(rotationView(support, members))).toEqual([
      ['E', true],
      ['tE', false],
      ['Q', false],
    ])
    // (a loop that stays on the field after her Burst spends it on a written Skill)
    expect(ana(rotationView(loop, members))?.some(([, auto]) => auto)).toBe(
      false
    )
    // (the first rotation has no Love Sealing before it)
    const opener = openerView(
      'Tsaritsa tE Q -> Odette E E -> Danica Q',
      support,
      members
    )
    expect(opener?.whole).toBe(true)
    expect(ana(opener as ReturnType<typeof rotationView>)).toEqual([
      ['tE', false],
      ['Q', false],
    ])
  })

  it('shows what the first rotation plays before the loop', () => {
    expect(openerView(`Danica E -> ${body}`, loop, members)).toMatchObject({
      whole: false,
      steps: [{ key: 'Danica', actions: [{ text: 'E' }] }],
    })
    expect(openerView('Odette E -> Danica Q', loop, members)?.whole).toBe(true)
    expect(openerView(body, loop, members)).toBeUndefined()
  })

  it('names the Bursts the loop leaves out, with the sources’ reason', () => {
    const left = burstsLeftOut(rotationView(loop, members))
    expect(left.map((l) => l.key)).toEqual(['Odette', 'YaeMiko'])
    expect(left[0].why).toContain('KQM')
  })
})

/** The free team, then Odette, Danica, and Anastasya's C1 and C2 measured from their team */
function pathData() {
  const runs = [
    run(['Anastasya', 'Alyosha', 'Beidou', 'Qiqi'], 100_000, {
      teamId: 't0',
      cons: { Alyosha: 6, Beidou: 6, Qiqi: 2 },
    }),
    run(['Anastasya', 'Odette', 'Alyosha', 'Qiqi'], 130_000, { teamId: 't1' }),
    run(['Anastasya', 'YaeMiko', 'Alyosha', 'Qiqi'], 125_000, {
      teamId: 't2',
      cons: { YaeMiko: 1 },
    }),
    run(['Anastasya', 'Odette', 'Danica', 'Alyosha'], 170_000, {
      teamId: 't3',
    }),
  ]
  const model = teamReportModel(runs, { character: 'Anastasya' })
  const comparisons = [
    comparison('i1', '2026-12-05T10:00:00Z', {
      teamId: 't3',
      keys: ['Anastasya', 'Odette', 'Danica'] as AgentComparison['keys'],
      signatures: ['Silverdawn', null, null],
      base: { cons: [0, 0, 0], sig: [0, 0, 0], dps: 170_000 },
      byBudget: [
        {
          pulls: 2,
          paths: [{ cons: [2, 0, 0], sig: [0, 0, 0], cost: 2, dps: 250_000 }],
        },
      ],
      singles: [
        { cons: { 1: { dps: 185_000 } }, sig: {} },
        { cons: {}, sig: {} },
        { cons: {}, sig: {} },
      ],
    }),
    // (a standard 5★'s constellation is no pull: it never makes a team free)
    comparison('i2', '2026-12-05T11:00:00Z', {
      teamId: 't0',
      keys: ['Anastasya', 'Qiqi'] as AgentComparison['keys'],
      signatures: ['Silverdawn', null],
      base: { cons: [0, 2], sig: [0, 0], dps: 100_000 },
      byBudget: [],
      singles: [
        { cons: {}, sig: {} },
        { cons: { 3: { dps: 101_000 } }, sig: {} },
      ],
    }),
  ]
  return { model, comparisons }
}

describe('pullPath', () => {
  it('ranks new characters and copies together, the most per pull first', () => {
    const { model, comparisons } = pathData()
    const path = pullPath(model, comparisons)
    expect(path?.start.team.dps).toBe(100_000)
    expect(path?.start.pulls).toBe(1)
    expect(
      path?.steps.map((s) => [s.key, s.from, s.to, s.pulls, s.total])
    ).toEqual([
      ['Odette', -1, 0, 1, 2],
      ['Danica', -1, 0, 1, 3],
      // (C2 adds 47% for two pulls, more per pull than C1's 8.8%)
      ['Anastasya', 0, 2, 2, 5],
    ])
    expect(Math.round(path?.steps[2].perPull ?? 0)).toBe(24)
    // (Yae Miko C1 is one pull: the event's constellation is free)
    expect(
      path?.steps[0].alternatives.find((a) => a.key === 'YaeMiko')
    ).toMatchObject({ to: 1, pulls: 1 })
    expect(path?.end).toBe('measured')
  })

  it('takes a new 5★ straight to C2 in one step, three pulls', () => {
    // (Mitya C0 adds nothing to the free team: only C2 is worth pulling)
    const runs = [
      run(['Anastasya', 'Alyosha', 'Qiqi'], 100_000, { teamId: 'f' }),
      run(['Anastasya', 'Mitya', 'Alyosha', 'Qiqi'], 100_500, {
        teamId: 'm',
      }),
      run(['Anastasya', 'Mitya', 'Alyosha', 'Qiqi'], 160_000, {
        teamId: 'm',
        constellations: { Anastasya: 0, Mitya: 2, Alyosha: 6, Qiqi: 2 },
      }),
    ]
    const path = pullPath(teamReportModel(runs, { character: 'Anastasya' }), [])
    expect(path?.steps.map((s) => [s.key, s.from, s.to, s.pulls])).toEqual([
      ['Mitya', -1, 2, 3],
    ])
  })

  it('counts the copies of a team whose free member holds its signature from the start', () => {
    // (the Traveler's Exaiphanes Blade is free: R5 in the team and in every path)
    const traveler = comparison('i3', '2026-12-05T12:00:00Z', {
      teamId: 't4',
      keys: ['Anastasya', 'TravelerCryo'] as AgentComparison['keys'],
      signatures: ['Silverdawn', 'ExaiphanesBlade'],
      base: { cons: [0, 6], sig: [0, 5], dps: 150_000 },
      byBudget: [
        {
          pulls: 2,
          paths: [{ cons: [2, 6], sig: [0, 5], cost: 2, dps: 190_000 }],
        },
      ],
      singles: [
        { cons: { 1: { dps: 160_000 } }, sig: {} },
        { cons: {}, sig: {} },
      ],
    })
    const teams = comparedTeams({ runs: [], db: 1, character: 'Anastasya' }, [
      traveler,
    ])
    expect(
      teams.map((t) => [t.constellations['Anastasya'], t.dps]).sort()
    ).toEqual([
      [1, 160_000],
      [2, 190_000],
    ])
    expect(teams.every((t) => !t.needs.has('w:ExaiphanesBlade'))).toBe(true)
  })
})

describe('the pages', () => {
  it('lead a character’s pull priority with its pull path, then its own copies', () => {
    const { model, comparisons } = pathData()
    const html = pullPriorityReport(comparisons, model, catalog)
    expect(html).toContain('<h2>Pull path</h2>')
    expect(html).toContain('Other pulls at this step')
    expect(html.indexOf('<h2>Pull path</h2>')).toBeLessThan(
      html.indexOf('own copies')
    )
  })

  it('call the first team free only when it needs no other limited 5★', () => {
    const { model, comparisons } = pathData()
    const free = pullPriorityReport(comparisons, model, catalog)
    expect(free).toContain('Free team')
    expect(free).not.toContain('Cheapest team')
    // (every Odette team here has Anastasya: its first team costs her too)
    const runs = [
      run(['Anastasya', 'Odette', 'Alyosha', 'Qiqi'], 130_000, {
        teamId: 't1',
      }),
      run(['Anastasya', 'Odette', 'Danica', 'Alyosha'], 170_000, {
        teamId: 't3',
      }),
    ]
    const support = pullPriorityReport(
      [],
      teamReportModel(runs, { character: 'Odette' }),
      catalog
    )
    expect(support).toContain('Cheapest team')
    expect(support).toContain('cheapest team')
    expect(support).not.toContain('Free team')
  })

  it('draw the opener, what plays by itself and the Bursts left out', () => {
    const r = run(['Anastasya', 'Odette', 'YaeMiko', 'Danica'], 300_000, {
      rotation:
        'Odette E E -> YaeMiko E E E -> Danica Q -> Tsaritsa hE Q 2[N3 D] 2[N3 E] 2[N3 D] N2 -> Odette',
      opener:
        'Danica E -> Odette E E -> YaeMiko E E E -> Danica Q -> Tsaritsa hE Q 2[N3 D] 2[N3 E] 2[N3 D] N2',
    })
    const html = teamDpsReport(teamReportModel([r]), catalog)
    expect(html).toContain('First rotation only')
    expect(html).toContain('act skill auto')
    expect(html).toContain('Entry Skill: plays by itself')
    expect(html).toContain('Odette: no Burst, a long animation')
  })

  it('say what the numbers rest on: the role, the artifacts, the rotations', () => {
    const basis = {
      role: 'DPS',
      artifacts: 'KQM Standards roll values',
    }
    const model = teamReportModel(
      [run(['Anastasya', 'Odette', 'YaeMiko', 'Danica'], 300_000)],
      { character: 'Anastasya' }
    )
    const html = teamDpsReport(model, catalog, basis)
    expect(html).toContain('<h1>Anastasya DPS teams</h1>')
    expect(html).toContain(
      '<span class="tag"><b>Artifacts</b>KQM Standards roll values</span>'
    )
    expect(html).toContain('How these numbers are made')
    expect(html).toContain(
      '<dt>Gear</dt><dd>Artifacts at KQM Standards roll values. Each member wears the best weapon and artifacts found for it, from the same pieces for every team</dd>'
    )
    expect(html).toContain(
      "<dt>Rotations</dt><dd>Each team's sheet draws the rotation it plays</dd>"
    )
    expect(html).not.toContain('inventory')
    expect(html).toContain('<meta name="sheetman:role" content="DPS">')
    expect(html).toContain(
      '<meta name="sheetman:character" content="Anastasya">'
    )
    const { model: pathModel, comparisons } = pathData()
    const pulls = pullPriorityReport(comparisons, pathModel, catalog, basis)
    expect(pulls).toContain('<h1>Anastasya DPS</h1>')
    expect(pulls).toContain('<b>Artifacts</b>KQM Standards roll values')
    expect(pulls).toContain(
      '<meta name="sheetman:sheet" content="pull-priority">'
    )
  })

  it('list every team tested: each run of a team, and the copies only comparisons measured', () => {
    const { model, comparisons } = pathData()
    const other = run(['Anastasya', 'Odette', 'Danica', 'Alyosha'], 160_000, {
      teamId: 't3',
      rotation: 'Odette E -> Danica Q -> Tsaritsa hE Q',
    })
    const tested = teamReportModel([...model.runs, other], {
      character: 'Anastasya',
    })
    const html = teamDpsReport(tested, catalog, { comparisons })
    expect(html).toContain('<h1>Every team tested</h1>')
    // (4 teams, a second run of one, and Anastasya C1 and C2 measured from it: Qiqi C3 is no pull)
    expect(html).toContain('Every team tested · 7 →')
    expect(html.match(/data-source="run"/g)).toHaveLength(5)
    expect(html.match(/data-source="copies"/g)).toHaveLength(2)
    expect(html).toContain('<span class="copies">Anastasya C2</span>')
    expect(html).toContain('id="alyosha0-anastasya0-danica0-odette0-v2"')
    expect(html).toContain('<h2>Tested on this team</h2>')
    expect(html).toContain('−5.9% vs this team&#39;s best')
    // (without comparisons or other runs, there is nothing more to list)
    expect(teamDpsReport(model, catalog)).not.toContain('Every team tested')
  })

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

  it('mark a copy in another team that misses its Energy Recharge, with no heat', () => {
    const missing = comparison('i9', '2026-12-05T12:00:00Z', {
      teamId: 'team_d',
      keys: ['Anastasya', 'Diona'] as AgentComparison['keys'],
      singles: [
        { cons: { 1: { dps: 110 } }, sig: { 1: { dps: 160, unmet: true } } },
        { cons: {}, sig: {} },
      ],
    })
    const html = pullPriorityReport(
      [comparison('i1', '2026-12-05T10:00:00Z'), missing],
      { runs: [], db: 1, character: 'Anastasya' },
      catalog
    )
    expect(html).toContain('<h2>In other teams</h2>')
    expect(html).toMatch(
      /<td class="cell unmet" style="--h:0\.00" data-tip="R1\n\+60\.0% · 160 DPS\nMisses its Energy Recharge target">\+60\.0<\/td>/
    )
    expect(html).toContain(
      '</table></div><div class="legend"><span><i style="--c:repeating-linear-gradient'
    )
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

describe('takeaways', () => {
  const at = (minute: number) =>
    new Date(Date.UTC(2026, 11, 7, 12, minute)).toISOString()
  /** Each member's set as worn and as asked for (DIDS for the ones not named) */
  const withSets = (r: AgentRun, sets: Record<string, string>) => {
    const worn = (key: string) => sets[key] ?? '4pc DisenchantmentInDeepShadow'
    r.members = r.members.map((m) => ({ ...m, sets: worn(m.key) }))
    r.settings = {
      ...r.settings,
      sets: Object.fromEntries(r.members.map((m) => [m.key, worn(m.key)])),
    }
    return r
  }
  const needing = (r: AgentRun, needed: number) => {
    r.members = r.members.map((m) =>
      m.key === 'Anastasya' ? { ...m, energyNeeded: needed } : m
    )
    return r
  }
  const measured = () => {
    const base = run(ana, 100, {
      teamId: 'team_c',
      foundAt: at(1),
      savedAt: 5001,
    })
    base.members[0].sharePercent = 80
    const compared = comparison('i1', at(2), {
      resultSavedAt: 5001,
      singles: [
        {
          cons: { 1: { dps: 120 }, 2: { dps: 145 } },
          sig: { 1: { dps: 103 }, 2: { dps: 98, unmet: true } },
        },
        { cons: {}, sig: {} },
      ],
    })
    return { base, compared }
  }

  it('reads each copy in every team, with the character’s share and the ones that miss a minimum', () => {
    const { base, compared } = measured()
    const data = takeaways([base], [compared], {
      db: 1,
      character: 'Anastasya',
    })
    const row = (kind: 'cons' | 'sig', level: number) =>
      data.copies.find(
        (r) => r.key === 'Anastasya' && r.kind === kind && r.level === level
      )
    expect(row('cons', 1)?.points[0]).toMatchObject({
      role: 'DPS',
      share: 80,
      unmet: false,
    })
    expect(row('cons', 2)?.pulls).toBe(2)
    expect(row('cons', 2)?.points[0].gainPercent).toBeCloseTo(45)
    expect(row('sig', 1)?.weapon).toBe('Silverdawn')
    expect(row('sig', 2)?.points[0].unmet).toBe(true)
  })

  it('leaves out a teammate’s signature: that question belongs on the teammate’s sheet', () => {
    const { base } = measured()
    const compared = comparison('i2', at(2), {
      resultSavedAt: 5001,
      signatures: ['Silverdawn', 'WhitelakeFrostfeather'],
      base: { cons: [0, 0], sig: [0, 0], dps: 100 },
      singles: [
        { cons: { 1: { dps: 120 } }, sig: { 1: { dps: 103 } } },
        { cons: { 1: { dps: 108 } }, sig: { 1: { dps: 104 } } },
      ],
    } as Partial<AgentComparison>)
    const data = takeaways([base], [compared], {
      db: 1,
      character: 'Anastasya',
    })
    const rows = data.copies.map((r) => `${r.key} ${r.kind}${r.level}`)
    expect(rows).toContain('Anastasya sig1')
    expect(rows).toContain('Alyosha cons1')
    expect(rows).not.toContain('Alyosha sig1')
  })

  it('sets the signature beside the next constellation of the same comparison, and keeps two Full runs over a comparison', () => {
    const team = ['Anastasya', 'Alyosha', 'Diona', 'Sucrose']
    const mates = { Alyosha: 6, Diona: 6, Sucrose: 6 }
    const low = run(team, 100, { teamId: 'team_c', savedAt: 7001, cons: mates })
    const high = run(team, 150, {
      teamId: 'team_c1',
      cons: { ...mates, Anastasya: 1 },
    })
    const compared = comparison('i3', at(2), {
      keys: team as AgentComparison['keys'],
      signatures: ['Silverdawn', null, null, null],
      resultSavedAt: 7001,
      base: { cons: [0, 6, 6, 6], sig: [0, 0, 0, 0], dps: 100 },
      singles: [
        { cons: { 1: { dps: 120 } }, sig: { 1: { dps: 104 } } },
        { cons: {}, sig: {} },
        { cons: {}, sig: {} },
        { cons: {}, sig: {} },
      ],
    })
    const data = takeaways([low, high], [compared], {
      db: 1,
      character: 'Anastasya',
    })
    const c1 = data.copies.find((r) => r.kind === 'cons' && r.level === 1)
    // (the Full runs' +50%, not the comparison's refit +20%)
    expect(c1?.points.map((p) => Math.round(p.gainPercent))).toEqual([50])
    const html = takeawaysReport(data, catalog, {})
    expect(html).toContain('<h3>Constellations before the signature</h3>')
    expect(html).toContain(
      'Side by side in the same 1 team, every other member unchanged, as DPS: Anastasya C1 adds <b>+20.0%</b>'
    )
    expect(html).not.toMatch(/undefined|NaN|Infinity/)
  })

  it('reads what the character’s own constellation does to its Energy Recharge needs', () => {
    const sucrose = ['Anastasya', 'Alyosha', 'Diona', 'Sucrose']
    const bennett = ['Anastasya', 'Alyosha', 'Diona', 'Bennett']
    const data = takeaways(
      [
        needing(run(sucrose, 100, { teamId: 'n0' }), 160),
        needing(
          run(sucrose, 130, { teamId: 'n1', cons: { Anastasya: 1 } }),
          120
        ),
        needing(run(bennett, 100, { teamId: 'm0' }), 140),
        needing(
          run(bennett, 125, { teamId: 'm1', cons: { Anastasya: 1 } }),
          125
        ),
      ],
      [],
      { db: 1, character: 'Anastasya' }
    )
    expect(
      data.ownEnergy
        .map((p) => [p.from, p.level, p.before, p.after])
        .sort((a, b) => b[2] - a[2])
    ).toEqual([
      [0, 1, 160, 120],
      [0, 1, 140, 125],
    ])
    const html = takeawaysReport(data, catalog, {})
    expect(html).toContain(
      '<h3>At C1, Anastasya needs less Energy Recharge</h3>'
    )
    expect(html).toContain('150% → 123%')
    expect(html).toMatch(
      /<b>160% → 120%<\/b> beside Alyosha C0 · Diona C0 · Sucrose C0; <b>140% → 125%<\/b>/
    )
    expect(html).not.toMatch(/undefined|NaN|Infinity/)
  })

  it('reads the Energy Recharge change from runs with the same weapons, not from the best runs alone', () => {
    const keys = ['Anastasya', 'Alyosha', 'Diona', 'Sucrose']
    const holding = (r: AgentRun, needed: number, dionaWeapon: string) => {
      r.members = r.members.map((m) =>
        m.key === 'Anastasya'
          ? { ...m, energyNeeded: needed }
          : m.key === 'Diona'
            ? { ...m, weapon: dionaWeapon }
            : m
      )
      return r
    }
    const lowRuns = [
      // (the best C0 run: Diona on Favonius)
      holding(run(keys, 100, { teamId: 'f0' }), 170, 'FavoniusWarbow R5'),
      // (the same question asked again with Diona's weapon held by hand: a sample, not its answer)
      holding(run(keys, 98, { teamId: 'f0' }), 186, 'BreezeborneRefrain R5'),
    ]
    const best = holding(
      run(keys, 140, { teamId: 'b1', cons: { Anastasya: 1 } }),
      150,
      'BreezeborneRefrain R5'
    )
    // (another rotation, same weapons: not the same play)
    const other = holding(
      run(keys, 120, {
        teamId: 'o0',
        rotation: 'Anastasya E Q',
      }),
      140,
      'BreezeborneRefrain R5'
    )
    const data = takeaways([...lowRuns, best, other], [], {
      db: 1,
      character: 'Anastasya',
    })
    expect(data.ownEnergy.map((p) => [p.before, p.after])).toEqual([[186, 150]])
    const html = takeawaysReport(data, catalog, {})
    expect(html).toContain(
      'The same line-up, rotation and weapons at C0 and at C1, as DPS: <b>186% → 150%</b>'
    )
    // (no pair with the same weapons: left out)
    const unpaired = takeaways([lowRuns[0], best], [], {
      db: 1,
      character: 'Anastasya',
    })
    expect(unpaired.ownEnergy).toEqual([])
  })

  it('pairs line-ups that differ in one member, the one that adds more first', () => {
    const sucrose = run(ana, 100, { teamId: 't1' })
    const bennett = run(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 110, {
      teamId: 't2',
    })
    // (another constellation of Anastasya: not the same three members)
    const c2 = run(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 120, {
      teamId: 't3',
      cons: { Anastasya: 2 },
    })
    const data = takeaways([sucrose, bennett, c2], [], {
      db: 1,
      character: 'Anastasya',
    })
    expect(data.swaps).toHaveLength(1)
    const [swap] = data.swaps
    expect([swap.add.key, swap.drop.key]).toEqual(['Bennett', 'Sucrose'])
    expect(swap.contexts[0].gainPercent).toBeCloseTo(10)
    expect(swap.contexts[0].shared).toEqual(['Anastasya', 'Alyosha', 'Diona'])
    expect(swap.contexts[0]).toMatchObject({ role: 'DPS', withoutRole: 'DPS' })
  })

  it('keeps a swap that changes the character’s role, with the role on each side', () => {
    const sucrose = run(ana, 100, { teamId: 'x1' })
    // Xiangling deals the most damage: Anastasya supports
    const xiangling = run(['Xiangling', 'Anastasya', 'Alyosha', 'Diona'], 110, {
      teamId: 'x2',
    })
    const data = takeaways([sucrose, xiangling], [], {
      db: 1,
      character: 'Anastasya',
    })
    expect(data.swaps).toHaveLength(1)
    const [swap] = data.swaps
    expect([swap.add.key, swap.drop.key]).toEqual(['Xiangling', 'Sucrose'])
    expect(swap.contexts[0]).toMatchObject({
      role: 'Support',
      withoutRole: 'DPS',
    })
  })

  it('names the weapon the character holds most in each role, and each line-up’s rotation length', () => {
    const jade = (r: AgentRun) => {
      r.members[0] = { ...r.members[0], weapon: 'JadeVista R5 (hypothetical)' }
      return r
    }
    const data = takeaways(
      [
        jade(run(ana, 100, { teamId: 'w1' })),
        jade(
          run(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 110, {
            teamId: 'w2',
            rotationSeconds: 22,
          })
        ),
        run(['Anastasya', 'Alyosha', 'Qiqi', 'Bennett'], 90, { teamId: 'w3' }),
      ],
      [],
      { db: 1, character: 'Anastasya' }
    )
    expect(data.weapons).toEqual([
      {
        role: 'DPS',
        key: 'JadeVista',
        refinement: 5,
        hypothetical: true,
        teams: 2,
        of: 3,
      },
    ])
    expect(data.rotations.map((r) => r.seconds).sort()).toEqual([20, 20, 22])
  })

  it('compares who holds a team-buff set in the same line-up and rotation, a small gap level', () => {
    const furnace = '4pc HeartOfTheFurnace'
    const data = takeaways(
      [
        withSets(run(ana, 100), { Diona: furnace }),
        withSets(run(ana, 104), { Alyosha: furnace }),
        withSets(run(ana, 104.2), { Sucrose: furnace }),
      ],
      [],
      { db: 1, character: 'Anastasya' }
    )
    const tests = data.holders.filter((t) => t.set === 'HeartOfTheFurnace')
    expect(tests.map((t) => [t.winner.key, t.loser.key])).toEqual([
      ['Sucrose', 'Diona'],
      ['Sucrose', 'Alyosha'],
    ])
    expect(tests[0].marginPercent).toBeCloseTo(4.2)
    expect(tests[1].marginPercent).toBeLessThan(LEVEL_PERCENT)
  })

  it('splits the Energy Recharge needs by the teammate that changes them the most', () => {
    const team = (keys: string[], needed: number, teamId: string) =>
      needing(run(keys, 100, { teamId }), needed)
    const data = takeaways(
      [
        team(['Anastasya', 'Alyosha', 'Diona', 'Sucrose'], 100, 'e1'),
        team(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 105, 'e2'),
        team(['Anastasya', 'Xiangling', 'Diona', 'Sucrose'], 130, 'e3'),
        team(['Anastasya', 'Xiangling', 'Diona', 'Bennett'], 140, 'e4'),
      ],
      [],
      { db: 1, character: 'Anastasya' }
    )
    expect(
      data.energy.map((row) => [
        row.role,
        row.teammate,
        row.points.map((p) => p.needed).sort(),
      ])
    ).toEqual([
      ['DPS', { key: 'Alyosha', present: true }, [100, 105]],
      ['DPS', { key: 'Alyosha', present: false }, [130, 140]],
    ])
  })

  it('keeps only what was found since the date given', () => {
    const old = run(ana, 100, { foundAt: '2026-12-01T00:00:00Z', teamId: 's1' })
    const fresh = run(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 110, {
      foundAt: '2026-12-07T00:00:00Z',
      teamId: 's2',
    })
    const data = takeaways([old, fresh], [], {
      db: 1,
      character: 'Anastasya',
      since: '2026-12-06T00:00:00Z',
    })
    expect(data.counts.lineups).toBe(1)
    expect(data.swaps).toHaveLength(0)
  })

  it('draw the findings and their charts, with the Takeaways tab beside the other sheets', () => {
    const { base, compared } = measured()
    const data = takeaways(
      [base, run(['Anastasya', 'Alyosha', 'Diona', 'Bennett'], 110)],
      [compared],
      { db: 1, character: 'Anastasya', exportedAt: at(3) }
    )
    const html = takeawaysReport(data, catalog, {
      artifacts: 'KQM Standards roll values',
      siblings: [{ href: 'team-dps.html', label: 'Team DPS' }],
    })
    expect(html).toContain(
      '<a class="tab" href="team-dps.html">Team DPS</a><span class="tab on" aria-current="page">Takeaways</span>'
    )
    expect(html).toContain('<ol class="flist"')
    expect(html).toContain('<h3>Constellations before the signature</h3>')
    expect(html).not.toContain('tk-cards')
    expect(html).toContain('What the numbers assume')
    expect(html).toContain('The rotations last <b>20.0 s</b> as DPS')
    // the weapon each signature refinement replaced
    expect(html).toMatch(/in place of Dull ?Blade R1/)
    expect(html).toContain('What each copy adds, team by team')
    expect(html).toContain('class="dot dps miss"')
    expect(html).toContain('Which teammate')
    expect(html).not.toMatch(/undefined|NaN|Infinity/)
  })

  it('reads the character’s own constellations from runs of one line-up, and lists the teammate swaps', () => {
    const team = ['Anastasya', 'Alyosha', 'Diona', 'Sucrose']
    const runs = [
      run(team, 100, { teamId: 'c0' }),
      run(team, 130, { teamId: 'c1', cons: { Anastasya: 1 } }),
      run(team, 160, { teamId: 'c2', cons: { Anastasya: 2 } }),
      // (another member's constellation too: not the same team)
      run(team, 400, { teamId: 'c2q', cons: { Anastasya: 2, Diona: 2 } }),
    ]
    const swaps = ['Bennett', 'Xilonen', 'Kaeya'].flatMap((mate, i) => [
      run(['Anastasya', 'Alyosha', mate, 'Sucrose'], 100 + i, {
        teamId: `${mate}a`,
      }),
      run(['Anastasya', 'Alyosha', mate, 'Qiqi'], 110 + i, {
        teamId: `${mate}b`,
      }),
    ])
    const data = takeaways([...runs, ...swaps], [], {
      db: 1,
      character: 'Anastasya',
    })
    const own = (level: number) =>
      data.copies.find(
        (r) =>
          r.key === 'Anastasya' &&
          r.kind === 'cons' &&
          r.from === 0 &&
          r.level === level
      )
    expect(own(1)?.points).toHaveLength(1)
    expect(own(1)?.points[0].gainPercent).toBeCloseTo(30)
    expect(own(2)?.points).toHaveLength(1)
    expect(own(2)?.points[0].gainPercent).toBeCloseTo(60)
    expect(data.counts.comparisons).toBe(0)
    const html = takeawaysReport(data, catalog, {})
    expect(html).toContain('Anastasya C2 adds +60% as DPS')
    expect(html).toContain('Who to play beside Anastasya')
    expect(html).toMatch(
      /Qiqi C\d for Sucrose C\d <b>\+[\d.]+% to \+[\d.]+%<\/b> \(3 teams\)/
    )
    expect(html).not.toMatch(/undefined|NaN|Infinity/)
  })
})

describe('the Team builder', () => {
  function builderData() {
    const keys = ['Anastasya', 'Odette', 'Danica', 'Alyosha']
    const cons = { Alyosha: 6 }
    // (the comparison started from an older run of the team, 6.25% under its best)
    const older = run(keys, 160_000, { teamId: 't3', cons })
    const runs = [
      older,
      run(keys, 170_000, { teamId: 't3', cons }),
      run(keys, 240_000, {
        teamId: 't3',
        constellations: { Anastasya: 2, Odette: 0, Danica: 0, Alyosha: 6 },
      }),
      run(['Anastasya', 'Alyosha', 'Beidou', 'Qiqi'], 100_000, {
        teamId: 't0',
        cons: { Alyosha: 6, Beidou: 6, Qiqi: 2 },
      }),
    ]
    const model = teamReportModel(runs, { character: 'Anastasya' })
    const comparisons = [
      comparison('i1', '2026-12-05T13:00:00Z', {
        teamId: 't3',
        resultSavedAt: older.savedAt,
        keys: ['Anastasya', 'Odette', 'Danica'] as AgentComparison['keys'],
        signatures: ['Silverdawn', null, null],
        base: { cons: [0, 0, 0], sig: [0, 0, 0], dps: 160_000 },
        byBudget: [
          {
            pulls: 2,
            paths: [{ cons: [2, 0, 0], sig: [0, 0, 0], cost: 2, dps: 250_000 }],
          },
        ],
        singles: [
          {
            cons: {
              1: { dps: 176_000, energyLowered: { Anastasya: [150, 120] } },
            },
            sig: { 1: { dps: 168_000 } },
          },
          { cons: {}, sig: {} },
          { cons: {}, sig: {} },
        ],
      }),
    ]
    return { model, comparisons }
  }

  it('starts each line-up at its cheapest run, a run standing over an estimate of the same copies', () => {
    const { model, comparisons } = builderData()
    const lineups = builderLineups(model, comparisons)
    expect(lineups.map((l) => l.keys)).toEqual([
      ['Anastasya', 'Odette', 'Danica', 'Alyosha'],
      ['Anastasya', 'Alyosha', 'Beidou', 'Qiqi'],
    ])
    const [team] = lineups
    expect(team.copies.map((c) => c.key)).toEqual([
      'Anastasya',
      'Odette',
      'Danica',
    ])
    expect(team.copies[0]).toMatchObject({ signature: 'Silverdawn' })
    expect(team.options[team.base]).toMatchObject({
      pulls: 3,
      dps: 170_000,
      measured: true,
    })
    const at = (needs: Record<string, number>) =>
      team.options.find(
        (o) =>
          JSON.stringify(Object.entries(o.needs).sort()) ===
          JSON.stringify(
            Object.entries({
              'c:Anastasya': 0,
              'c:Odette': 0,
              'c:Danica': 0,
              ...needs,
            }).sort()
          )
      )
    // (the run at C2 stands for it, not the comparison’s 250,000)
    expect(at({ 'c:Anastasya': 2 })).toMatchObject({
      dps: 240_000,
      measured: true,
      pulls: 5,
    })
    // (an estimate keeps its gain over the run it started from: 176,000 / 160,000 of 170,000)
    expect(at({ 'c:Anastasya': 1 })).toMatchObject({
      dps: 187_000,
      measured: false,
      pulls: 4,
      energyLowered: [['Anastasya', 150, 120]],
    })
    expect(at({ 'w:Silverdawn': 1 })).toMatchObject({
      dps: 178_500,
      measured: false,
      pulls: 4,
    })
  })

  it('writes the page with every line-up’s options for its script, and links the other sheets', () => {
    const { model, comparisons } = builderData()
    const html = builderReport(model, comparisons, catalog, {
      siblings: [{ href: 'team-dps.html', label: 'Team DPS' }],
    })
    const json = html.match(
      /<script type="application\/json" id="bdata">([^<]*)<\/script>/
    )?.[1]
    const data = JSON.parse(json ?? 'null')
    expect(data.lineups).toHaveLength(2)
    expect(data.lineups[0].options[data.lineups[0].base]).toMatchObject({
      p: 3,
      d: 170_000,
      m: 1,
    })
    expect(data.names['w:Silverdawn']).toBe('Silverdawn')
    expect(html).toContain('<template id="bicons">')
    expect(html).toContain('data-icon="w:Silverdawn"')
    expect(html).toContain('href="team-dps.html"')
    expect(html).toContain(
      '<meta name="sheetman:sheet" content="team-builder">'
    )
    expect(html).not.toMatch(/undefined|NaN|Infinity/)
  })
})
