// @vitest-environment jsdom

import { type AgentRun, saveAgentRuns } from '@genshin-optimizer/gi/ui'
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
})
