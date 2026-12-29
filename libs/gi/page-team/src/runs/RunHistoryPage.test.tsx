// @vitest-environment jsdom

import {
  type AgentComparison,
  type AgentComparisonPath,
  type AgentRun,
  exportAgentRuns,
  saveAgentRuns,
} from '@genshin-optimizer/gi/ui'
import { createTheme, ThemeProvider } from '@mui/material'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RunHistoryPage from './RunHistoryPage'

const mockDatabase = {
  dbIndex: 1,
  teams: {
    get: (id: string) =>
      id === 'team_a' ? { name: 'Stand-alone' } : undefined,
  },
}
vi.mock('@genshin-optimizer/gi/db-ui', () => ({
  useDatabase: () => mockDatabase,
  useDBMeta: () => ({ gender: 'F' }),
}))
const mockDownloadJson = vi.hoisted(() => vi.fn())
vi.mock('@genshin-optimizer/common/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  downloadJson: mockDownloadJson,
}))
vi.mock('../TeamOptimize/MemberAvatar', () => ({
  MemberAvatar: ({ characterKey }: { characterKey: string }) => (
    <span data-avatar={characterKey} />
  ),
}))
vi.mock('@genshin-optimizer/gi/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CharacterName: ({ characterKey }: { characterKey: string }) => (
    <>{characterKey}</>
  ),
  WeaponName: ({ weaponKey }: { weaponKey: string }) => <>{weaponKey}</>,
  ArtifactSetName: ({ setKey }: { setKey: string }) => <>{setKey}</>,
}))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, options?: string | Record<string, unknown>) => {
      let text =
        typeof options === 'string'
          ? options
          : String(options?.['defaultValue'] ?? key.split('.').at(-1))
      if (typeof options === 'object') {
        for (const [k, v] of Object.entries(options))
          text = text.replaceAll(`{{${k}}}`, String(v))
      }
      return text
    },
  }),
}))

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
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const run = (
  runId: string,
  teamId: string,
  dps: number,
  label?: string,
  db = 1
): AgentRun => ({
  runId,
  db,
  teamId,
  teamName: teamId === 'team_a' ? 'Stand-alone (old name)' : 'Old test',
  ...(label ? { label } : {}),
  foundAt: '2026-12-05T13:24:31.792Z',
  search: 'quick',
  settings: {
    optimize: ['Anastasya', 'Fischl'],
    optimizeWeapons: true,
    useOtherCharacters: false,
    energy: 'auto',
  },
  constellations: { Anastasya: 0, Fischl: 6 },
  dps,
  damage: dps * 18,
  rotationSeconds: 18,
  members: [
    {
      key: 'Anastasya',
      optimized: true,
      dps: dps * 0.6,
      damage: dps * 18 * 0.6,
      sharePercent: 60,
      weapon: 'ThunderingPulse R1',
      sets: '4pc DisenchantmentInDeepShadow',
      mainStats: 'atk_ / eleMas / critRate_',
      energyRecharge: 127.2,
    },
    {
      key: 'Fischl',
      optimized: false,
      dps: dps * 0.4,
      damage: dps * 18 * 0.4,
      sharePercent: 40,
      weapon: 'AmosBow R1 (hypothetical)',
      sets: 'no set bonus',
      mainStats: 'atk_ / - / critDMG_',
    },
  ],
})

const theme = createTheme({ palette: { mode: 'dark' } })
const renderPage = () =>
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter>
        <RunHistoryPage />
      </MemoryRouter>
    </ThemeProvider>
  )

const rowLabels = () =>
  screen
    .getAllByRole('button', { expanded: false })
    .map((row) => row.textContent ?? '')

describe('the Run history page', () => {
  it('lists the database’s runs newest first, each against the best one', () => {
    saveAgentRuns({
      next: 11,
      runs: [
        run('r2', 'team_a', 207455, 'Full team'),
        run('r7', 'team_b', 90297, 'Ana only'),
        run('r10', 'team_b', 100000),
        run('r3', 'team_a', 500000, 'Other account', 2),
      ],
    })
    renderPage()
    const rows = rowLabels()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatch(/^Run r10r10 · Old test/)
    expect(rows[1]).toMatch(/Ana only/)
    expect(rows[1]).toMatch(/−56\.5% vs best/)
    // (the team's name now, not the one it had then)
    expect(rows[2]).toMatch(/Full team.*Stand-alone ·.*207,455DPSBest/)
  })

  it('shows one team’s runs, and opens a run’s gear and settings', () => {
    saveAgentRuns({
      next: 8,
      runs: [
        run('r2', 'team_a', 207455, 'Full team'),
        run('r7', 'team_b', 90297, 'Ana only'),
      ],
    })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /^Old test/ }))
    expect(rowLabels()).toHaveLength(1)
    // (alone, it is its own best)
    expect(rowLabels()[0]).toMatch(/Best$/)
    fireEvent.click(screen.getByRole('button', { name: /Ana only/ }))
    const details = screen.getByRole('button', { expanded: true })
      .nextElementSibling as HTMLElement
    const text = details.textContent ?? ''
    expect(text).toMatch(/AnastasyaC0/)
    expect(text).toMatch(/ThunderingPulse R1/)
    expect(text).toMatch(/4× DisenchantmentInDeepShadow/)
    expect(text).toMatch(/127\.2%/)
    expect(text).toMatch(/FischlC6Build kept/)
    expect(text).toMatch(/AmosBow R1Hypothetical/)
    expect(text).toMatch(/No set bonus/)
    expect(text).toMatch(
      /Weapons chosen · Energy Recharge from the rotation · 18 s rotation · Builds kept: 1/
    )
    // (its team was deleted since)
    expect(within(details).getByText('Team deleted')).toBeTruthy()
  })

  it('links to the run’s team, and shows the runs the agent adds', () => {
    saveAgentRuns({ next: 3, runs: [run('r2', 'team_a', 207455, 'Full team')] })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Full team/ }))
    expect(
      screen.getByRole('link', { name: /Open team/ }).getAttribute('href')
    ).toBe('/teams/team_a/optimize')
    act(() =>
      saveAgentRuns({
        next: 4,
        runs: [
          run('r2', 'team_a', 207455, 'Full team'),
          run('r3', 'team_a', 297390, 'Odette C2'),
        ],
      })
    )
    expect(screen.getByRole('button', { name: /Odette C2/ })).toBeTruthy()
  })

  it('says when there is no run yet', () => {
    renderPage()
    expect(screen.getByText('No runs yet')).toBeTruthy()
  })

  it('exports the history as a JSON file and imports one back, adding what is missing', async () => {
    saveAgentRuns({ next: 3, runs: [run('r2', 'team_a', 207455, 'Full team')] })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))
    const [name, json] = mockDownloadJson.mock.calls[0]
    expect(name).toMatch(/^stellar-run-history-\d{4}-\d{2}-\d{2}\.json$/)
    expect(JSON.parse(json).runs.map((r: AgentRun) => r.runId)).toEqual(['r2'])

    // (jsdom's File has no text())
    const file = (text: string, fileName = 'history.json') => ({
      name: fileName,
      text: async () => text,
    })
    const input = screen.getByTestId('run-history-file')
    fireEvent.change(input, {
      target: {
        files: [
          file(
            exportAgentRuns({
              next: 3,
              runs: [
                run('r2', 'team_a', 207455, 'Full team'),
                run('r1', 'team_a', 297390, 'Odette C2'),
              ],
            })
          ),
        ],
      },
    })
    expect(
      await screen.findByText('Imported: 1 runs and 0 comparisons added.')
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: /Odette C2/ })).toBeTruthy()

    fireEvent.change(input, { target: { files: [file('nope', 'bad.json')] } })
    expect(
      await screen.findByText('Could not import bad.json: Not a JSON file.')
    ).toBeTruthy()
  })
})

const path = (
  cons: number[],
  sig: number[],
  dps: number,
  unmet = false
): AgentComparisonPath => ({
  cons,
  sig,
  cost: cons.reduce((a, b) => a + b, 0) + sig.reduce((a, b) => a + b, 0),
  dps,
  ...(unmet ? { unmet } : {}),
})

// (Anastasya and Odette at C0, from run r2's result)
const comparison: AgentComparison = {
  id: 'i1',
  db: 1,
  teamId: 'team_a',
  foundAt: '2026-12-05T14:00:00.000Z',
  resultSavedAt: 42,
  keys: ['Anastasya', 'Odette'],
  signatures: ['Silverdawn', 'WhitelakeFrostfeather'],
  base: { cons: [0, 0], sig: [0, 0], dps: 1000 },
  pulls: 3,
  byBudget: [
    { pulls: 1, paths: [path([0, 1], [0, 0], 1200)] },
    {
      pulls: 2,
      paths: [path([2, 0], [0, 0], 1500), path([0, 2], [0, 0], 1450)],
    },
    {
      pulls: 3,
      paths: [path([1, 2], [0, 0], 1700, true), path([0, 2], [1, 0], 1600)],
    },
  ],
  singles: [
    { cons: { 1: { dps: 1100 }, 2: { dps: 1400 } }, sig: { 1: { dps: 1080 } } },
    { cons: { 1: { dps: 1200 } }, sig: {} },
  ],
}

describe('an Investment comparison in the Run history', () => {
  it('shows what its pulls reach, from its run, one pull at a time or the best for each budget', () => {
    saveAgentRuns({
      next: 3,
      runs: [{ ...run('r2', 'team_a', 1000, 'Full team'), savedAt: 42 }],
      nextComparison: 2,
      comparisons: [comparison],
    })
    renderPage()
    const row = screen.getByRole('button', { name: /Investment comparison/ })
    const text = row.textContent ?? ''
    expect(text.startsWith('Investment comparison, up to 3 pulls')).toBe(true)
    expect(text).toContain('i1 · Stand-alone · ')
    expect(text).toContain(' · from r2')
    expect(text).toContain('1,600DPS+60.0% with 3 pulls')
    // (newest first: after the run it compares from)
    expect(rowLabels()[0]).toBe(text)
    fireEvent.click(row)
    const details = () => row.nextElementSibling?.textContent ?? ''
    expect(details()).toContain('Base 1,000 DPS · Anastasya C0, Odette C0')
    // (one pull at a time: Odette C1, C2, then Silverdawn R1, each step keeping the one before)
    expect(details()).toContain('1OdetteC0→C11,200+20.0%+20.0%')
    expect(details()).toContain('2OdetteC1→C21,450+45.0%+25.0%')
    expect(details()).toContain('3SilverdawnR11,600+60.0%+15.0%')
    expect(details()).not.toContain('Past')
    fireEvent.click(screen.getByRole('radio', { name: 'Best for each budget' }))
    // (Ana C2 is the best 2 pulls, and the best per pull; 3 pulls' best meets the requirements)
    expect(details()).toContain(
      '2AnastasyaC0→C2Best per pullor OdetteC0→C2 1,450 (+45.0%)1,500+50.0%+25.0%'
    )
    expect(details()).toContain(
      'or AnastasyaC0→C1+OdetteC0→C2 1,700 (+70.0%)1,600'
    )
    fireEvent.click(
      screen.getByRole('button', { name: /Each pull on its own/ })
    )
    expect(details()).toContain('AnastasyaC1 +10.0%C2 +40.0%SilverdawnR1 +8.0%')
  })
})

describe('the Run history by character', () => {
  const withMembers = (base: AgentRun, keys: string[]): AgentRun => ({
    ...base,
    members: keys.map((key, i) => ({
      ...base.members[Math.min(i, base.members.length - 1)],
      key: key as AgentRun['members'][number]['key'],
    })),
  })

  it('shows the teams with every character picked, their teams and costs only', () => {
    saveAgentRuns({
      next: 12,
      runs: [
        { ...run('r2', 'team_a', 207455, 'Full team'), savedAt: 42 },
        withMembers(run('r7', 'team_b', 90297, 'Odette team'), [
          'Anastasya',
          'Odette',
        ]),
        withMembers(run('r9', 'team_c', 120000, 'Mitya team'), [
          'Mitya',
          'Odette',
        ]),
      ],
      nextComparison: 2,
      comparisons: [comparison],
    })
    renderPage()
    const picker = screen.getByRole('group', { name: 'Teams with' })
    // (the comparison counts its run's team: Anastasya and Fischl, not the members it compared)
    expect(
      within(picker)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['Anyone', 'Anastasya3', 'Fischl2', 'Odette2', 'Mitya1'])
    expect(rowLabels()).toHaveLength(4)

    fireEvent.click(within(picker).getByRole('button', { name: /^Odette/ }))
    expect(rowLabels().map((row) => row.split(/r\d/)[0])).toEqual([
      'Mitya team',
      'Odette team',
    ])
    // (only the teams with Odette, both named "Old test")
    expect(screen.getAllByRole('button', { name: /^Old test/ })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /^Stand-alone/ })).toBeNull()

    fireEvent.click(within(picker).getByRole('button', { name: /^Anastasya/ }))
    expect(rowLabels()).toHaveLength(1)
    expect(rowLabels()[0]).toMatch(/^Odette team/)

    fireEvent.click(within(picker).getByRole('button', { name: /^Mitya/ }))
    expect(screen.getByText('No team with all these characters')).toBeTruthy()

    fireEvent.click(within(picker).getByRole('button', { name: 'Anyone' }))
    expect(rowLabels()).toHaveLength(4)
  })
})

describe('the Run history by team cost', () => {
  // (Anastasya C2 with her Silverdawn R1: 3 + 1; Fischl is a 4★)
  const withSignature = (runId: string, teamId: string, dps: number) => {
    const base = run(runId, teamId, dps, 'Ana C2 R1')
    return {
      ...base,
      constellations: { Anastasya: 2, Fischl: 6 },
      members: base.members.map((member) =>
        member.key === 'Anastasya'
          ? { ...member, weapon: 'Silverdawn R1' }
          : member
      ),
    }
  }

  it('shows each run’s cost, and a cost’s runs only, highest DPS first', () => {
    saveAgentRuns({
      next: 11,
      runs: [
        run('r2', 'team_a', 207455, 'Full team'),
        run('r7', 'team_b', 90297, 'Ana only'),
        withSignature('r9', 'team_b', 300000),
        run('r10', 'team_a', 250000, 'Newest'),
      ],
      nextComparison: 2,
      comparisons: [comparison],
    })
    renderPage()
    expect(rowLabels()[0]).toMatch(/Investment comparison/)
    expect(
      screen.getByRole('button', { name: /Ana C2 R1/ }).textContent
    ).toMatch(/Quick search · cost 4/)
    const costs = screen.getByRole('group', { name: 'Team cost' })
    expect(
      within(costs)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['Any', '1', '4'])
    fireEvent.click(within(costs).getByRole('button', { name: '1' }))
    // (no comparison, and by DPS, not by date)
    const rows = rowLabels()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatch(/^Newest/)
    expect(rows[1]).toMatch(/^Full team/)
    expect(rows[2]).toMatch(/^Ana only/)
    fireEvent.click(within(costs).getByRole('button', { name: '4' }))
    expect(rowLabels()).toHaveLength(1)
    expect(rowLabels()[0]).toMatch(/^Ana C2 R1.*Best$/)
    fireEvent.click(within(costs).getByRole('button', { name: 'Any' }))
    expect(rowLabels()).toHaveLength(5)
  })
})
