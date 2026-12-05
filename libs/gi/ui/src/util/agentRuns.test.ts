// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AgentComparison,
  type AgentComparisonPath,
  type AgentRun,
  agentRunsOf,
  comparisonChanges,
  comparisonLadder,
  exportAgentRuns,
  importAgentRuns,
  loadAgentRuns,
  MAX_AGENT_RUNS,
  readRunMainStats,
  readRunSets,
  readRunWeapon,
  runMainStatsText,
  runSetsText,
  runWeaponText,
  saveAgentRuns,
  useAgentHistory,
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

  it('show the runs and comparisons the agent adds while the page is open', () => {
    saveAgentRuns({ next: 2, runs: [run('r1')] })
    const { result } = renderHook(() => useAgentHistory(1))
    expect(result.current.runs.map((r) => r.runId)).toEqual(['r1'])
    expect(result.current.comparisons).toEqual([])
    act(() =>
      saveAgentRuns({
        next: 3,
        runs: [run('r1'), run('r2')],
        nextComparison: 3,
        comparisons: [comparison('i1'), comparison('i2'), comparison('i9', 2)],
      })
    )
    expect(result.current.runs.map((r) => r.runId)).toEqual(['r2', 'r1'])
    expect(result.current.comparisons.map((c) => c.id)).toEqual(['i2', 'i1'])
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

// (Anastasya and Odette at C0, each without her signature)
function comparison(
  id = 'i1',
  db = 1,
  byBudget: AgentComparison['byBudget'] = []
): AgentComparison {
  return {
    id,
    db,
    teamId: 'team_a',
    foundAt: '2026-12-05T13:30:00.000Z',
    keys: ['Anastasya', 'Odette'],
    signatures: ['SilvershowerHeartstrings', null],
    base: { cons: [0, 0], sig: [0, 0], dps: 1000 },
    pulls: byBudget.length,
    byBudget,
    singles: [
      { cons: {}, sig: {} },
      { cons: {}, sig: {} },
    ],
  }
}

describe('an Investment comparison', () => {
  it('is followed one pull at a time: each step keeps the pulls before it', () => {
    const ladder = comparisonLadder(
      comparison('i1', 1, [
        { pulls: 1, paths: [path([0, 1], [0, 0], 1200)] },
        // (Ana C2 beats Odette C2, but drops Odette's pull)
        {
          pulls: 2,
          paths: [path([2, 0], [0, 0], 1500), path([0, 2], [0, 0], 1450)],
        },
        // (the best that keeps them misses a requirement: one that meets them first)
        {
          pulls: 3,
          paths: [path([1, 2], [0, 0], 1700, true), path([0, 2], [1, 0], 1600)],
        },
        { pulls: 4, paths: [path([4, 0], [0, 0], 2000)] },
      ])
    )
    expect(ladder.map((step) => step.dps)).toEqual([1200, 1450, 1600])
  })

  it('says what a path adds, member by member', () => {
    const changes = comparisonChanges(
      comparison(),
      { cons: [0, 1], sig: [0, 0] },
      { cons: [2, 1], sig: [1, 0] }
    )
    expect(changes).toEqual([
      { key: 'Anastasya', kind: 'cons', from: 0, to: 2 },
      {
        key: 'Anastasya',
        kind: 'sig',
        weapon: 'SilvershowerHeartstrings',
        from: 0,
        to: 1,
      },
    ])
  })
})

describe('the history as a JSON file', () => {
  const found = (runId: string, minute: number, dps = 1000): AgentRun => ({
    ...run(runId),
    foundAt: `2026-12-05T13:${String(minute).padStart(2, '0')}:00.000Z`,
    dps,
  })

  it('comes back whole in an empty browser, with the same ids', () => {
    const kept = {
      next: 3,
      runs: [found('r1', 1), found('r2', 2, 1200)],
      nextComparison: 2,
      comparisons: [comparison('i1')],
    }
    const { stored, added, addedComparisons } = importAgentRuns(
      { next: 1, runs: [] },
      exportAgentRuns(kept)
    )
    expect([added, addedComparisons]).toEqual([2, 1])
    expect(stored).toEqual(kept)
  })

  it('adds only what is missing, renumbering an id taken here', () => {
    const here = {
      next: 3,
      runs: [found('r1', 1), found('r2', 2, 1200)],
      nextComparison: 2,
      comparisons: [comparison('i1')],
    }
    // (another browser: the same r1, and its own r2 and i1)
    const file = exportAgentRuns({
      next: 3,
      runs: [found('r1', 1), found('r2', 3, 1500)],
      nextComparison: 2,
      comparisons: [{ ...comparison('i1'), pulls: 4 }],
    })
    const { stored, added, addedComparisons } = importAgentRuns(here, file)
    expect([added, addedComparisons]).toEqual([1, 1])
    expect(stored.runs.map((r) => [r.runId, r.dps])).toEqual([
      ['r1', 1000],
      ['r2', 1200],
      ['r3', 1500],
    ])
    expect(stored.comparisons?.map((c) => [c.id, c.pulls])).toEqual([
      ['i1', 0],
      ['i2', 4],
    ])
    expect([stored.next, stored.nextComparison]).toEqual([4, 3])
    expect(importAgentRuns(stored, file)).toMatchObject({
      added: 0,
      addedComparisons: 0,
    })
  })

  it('keeps the latest found when the file brings more than is kept', () => {
    const file = exportAgentRuns({
      next: MAX_AGENT_RUNS + 1,
      runs: Array.from({ length: MAX_AGENT_RUNS }, (_, i) =>
        found(`r${i + 1}`, 10, 1000 + i)
      ),
    })
    const { stored } = importAgentRuns(
      { next: 2, runs: [found('r1', 1, 1)] },
      file
    )
    expect(stored.runs).toHaveLength(MAX_AGENT_RUNS)
    expect(stored.runs.some((r) => r.dps === 1)).toBe(false)
  })

  it('refuses a file that is not an exported history', () => {
    const empty = { next: 1, runs: [] }
    expect(() => importAgentRuns(empty, 'not json')).toThrow(/Not a JSON file/)
    expect(() => importAgentRuns(empty, '{"runs": []}')).toThrow(
      /Not an exported Run history/
    )
  })
})
