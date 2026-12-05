// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AgentRun,
  agentRunsOf,
  loadAgentRuns,
  readRunMainStats,
  readRunSets,
  readRunWeapon,
  runMainStatsText,
  runSetsText,
  runWeaponText,
  saveAgentRuns,
  useAgentRuns,
} from './agentRuns'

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

const run = (runId: string, db = 1): AgentRun => ({
  runId,
  db,
  teamId: 'team_a',
  search: 'quick',
  settings: {},
  constellations: {},
  dps: 1000,
  damage: 18000,
  rotationSeconds: 18,
  members: [],
})

describe('a run’s gear as text', () => {
  it('reads back the weapon it wrote, hypothetical or not', () => {
    for (const weapon of [
      { key: 'ThunderingPulse', refinement: 1, hypothetical: false },
      { key: 'SilvershowerHeartstrings', refinement: 5, hypothetical: true },
    ])
      expect(readRunWeapon(runWeaponText(weapon))).toEqual(weapon)
    expect(readRunWeapon(null)).toBeUndefined()
  })

  it('reads back the set bonuses, 4 pieces first, and none', () => {
    const text = runSetsText({
      ShimenawasReminiscence: 2,
      DisenchantmentInDeepShadow: 4,
      WanderersTroupe: 1,
    })
    expect(text).toBe(
      '4pc DisenchantmentInDeepShadow + 2pc ShimenawasReminiscence'
    )
    expect(readRunSets(text)).toEqual([
      { key: 'DisenchantmentInDeepShadow', pieces: 4 },
      { key: 'ShimenawasReminiscence', pieces: 2 },
    ])
    expect(readRunSets(runSetsText({ WanderersTroupe: 1 }))).toEqual([])
  })

  it('reads back the main stats, a missing piece as undefined', () => {
    const text = runMainStatsText({ sands: 'atk_', circlet: 'critRate_' })
    expect(text).toBe('atk_ / - / critRate_')
    expect(readRunMainStats(text)).toEqual(['atk_', undefined, 'critRate_'])
  })
})

describe('the kept runs', () => {
  it('are a database’s, newest first (r10 after r9)', () => {
    saveAgentRuns({ next: 11, runs: [run('r9'), run('r10'), run('r2', 2)] })
    expect(agentRunsOf(loadAgentRuns(), 1).map((r) => r.runId)).toEqual([
      'r10',
      'r9',
    ])
  })

  it('show the runs the agent adds while the page is open', () => {
    saveAgentRuns({ next: 2, runs: [run('r1')] })
    const { result } = renderHook(() => useAgentRuns(1))
    expect(result.current.map((r) => r.runId)).toEqual(['r1'])
    act(() => saveAgentRuns({ next: 3, runs: [run('r1'), run('r2')] }))
    expect(result.current.map((r) => r.runId)).toEqual(['r2', 'r1'])
  })
})
