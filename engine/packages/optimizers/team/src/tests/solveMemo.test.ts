import { afterEach, describe, expect, it } from 'vitest'
import { optimizeTeam } from '../solve'
import {
  clearTeamOptSolveMemo,
  exportSolveMemo,
  importSolveMemo,
  rememberSolve,
  solveMemo,
} from '../solveMemo'
import type { TeamOptResult, TeamOptSolver } from '../solveTypes'
import { baseTeamOpt, bruteForce, team } from './fixtures/ayakaShenhe'

afterEach(clearTeamOptSolveMemo)

async function run() {
  let solves = 0
  const counting: TeamOptSolver = (input) => {
    solves++
    return bruteForce(input)
  }
  const { database, teamId } = team()
  const result = (await optimizeTeam({
    database,
    teamId,
    gender: 'F',
    teamOpt: baseTeamOpt,
    solve: counting,
    skipRankings: true,
  })) as TeamOptResult
  return { result, solves }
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
  it("answers a new worker's run with an earlier worker's solves", async () => {
    const first = await run()
    expect(first.solves).toBeGreaterThan(0)
    const kept = exportSolveMemo()
    expect(kept.length).toBeGreaterThan(0)
    clearTeamOptSolveMemo()
    importSolveMemo(kept)
    const again = await run()
    expect(again.solves).toBe(0)
    expect(again.result.after.total).toBeCloseTo(first.result.after.total, 6)
    expect(again.result.builds).toEqual(first.result.builds)
  }, 120_000)
})
