import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type { ICachedArtifact } from '@genshin-optimizer/gi/db'
import { dynRead } from '@genshin-optimizer/gi/wr'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fast from '../fastSearch'
import {
  clearTeamOptSolveMemo,
  exportSolveMemo,
  importSolveMemo,
  rememberSolve,
  solveMemo,
} from '../solveMemo'
import type { TeamOptSolveInput } from '../solveTypes'
import { createTeamSolver } from '../teamSolver'

afterEach(clearTeamOptSolveMemo)

const input: TeamOptSolveInput = {
  characterKey: 'Amber',
  arts: allArtifactSlotKeys.flatMap((slotKey) =>
    [4.7, 5.8, 9.9].map(
      (value, i) =>
        ({
          id: `${slotKey}${i}`,
          slotKey,
          setKey: 'GladiatorsFinale',
          rarity: 5,
          level: 20,
          mainStatKey: 'hp',
          substats: [{ key: 'atk_', value, accurateValue: value }],
        }) as unknown as ICachedArtifact
    )
  ),
  objective: dynRead('atk_'),
  constraints: [],
  exclusion: {},
  mainStatAssumptionLevel: 0,
}

/** A new worker's solve, and how often it had to look for builds */
async function run() {
  const searches = vi.spyOn(fast, 'fastSearch')
  const best = await createTeamSolver(async () => undefined)(input)
  const count = searches.mock.calls.length
  searches.mockRestore()
  return { best, count }
}

describe('solves kept across workers', () => {
  it('exports the solves kept since the last export, once', () => {
    rememberSolve('a', { best: { value: 1, artifactIds: ['x'] } })
    rememberSolve('b', { below: 5 })
    expect(exportSolveMemo()).toEqual([
      ['a', { best: { value: 1, artifactIds: ['x'] } }],
      ['b', { below: 5 }],
    ])
    expect(exportSolveMemo()).toEqual([])
  })
  it('imports a best build over a bound, and the lowest bound', () => {
    rememberSolve('best', { best: { value: 1, artifactIds: ['x'] } })
    rememberSolve('bound', { below: 5 })
    exportSolveMemo()
    importSolveMemo([
      ['best', { below: 0 }],
      ['bound', { below: 3 }],
      ['new', { best: { value: 2, artifactIds: ['y'] } }],
    ])
    expect(solveMemo.get('best')).toEqual({
      best: { value: 1, artifactIds: ['x'] },
    })
    expect(solveMemo.get('bound')).toEqual({ below: 3 })
    importSolveMemo([['bound', { below: 4 }]])
    expect(solveMemo.get('bound')).toEqual({ below: 3 })
    expect(solveMemo.get('new')).toEqual({
      best: { value: 2, artifactIds: ['y'] },
    })
    // (what an import brings is no new solve)
    expect(exportSolveMemo()).toEqual([])
  })
  it("answers a new worker's solve with an earlier worker's", async () => {
    const first = await run()
    expect(first.count).toBeGreaterThan(0)
    expect(first.best?.artifactIds).toEqual(
      allArtifactSlotKeys.map((slotKey) => `${slotKey}2`)
    )
    const kept = exportSolveMemo()
    expect(kept).toHaveLength(1)
    clearTeamOptSolveMemo()
    importSolveMemo(kept)
    const again = await run()
    expect(again.count).toBe(0)
    expect(again.best).toEqual(first.best)
  })
})
