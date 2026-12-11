import type { AgentRun } from '@genshin-optimizer/gi/ui'
import { describe, expect, it } from 'vitest'
import { freeConstellationMember, runCost } from './runCost'

function team(
  members: [key: string, constellation: number, weapon?: string][]
): Pick<AgentRun, 'members' | 'constellations'> {
  return {
    members: members.map(([key, , weapon]) => ({
      key,
      weapon: weapon ?? 'FavoniusSword R5',
    })),
    constellations: Object.fromEntries(members.map(([key, c]) => [key, c])),
  } as Pick<AgentRun, 'members' | 'constellations'>
}

describe('runCost', () => {
  it('counts each limited 5★ as 1 + its constellation and a signature at its refinement', () => {
    const run = team([
      ['Anastasya', 2, 'Silverdawn R1'],
      ['Odette', 0],
      ['Alyosha', 6],
      ['Qiqi', 2],
    ])
    expect(runCost(run)).toBe(5)
  })
  it('gives the free constellation event’s C1 for nothing', () => {
    const run = team([
      ['Anastasya', 0],
      ['YaeMiko', 1],
      ['Danica', 0],
      ['Odette', 0],
    ])
    expect(freeConstellationMember(run)).toBe('YaeMiko')
    expect(runCost(run)).toBe(4)
    expect(runCost(team([['YaeMiko', 0]]))).toBe(1)
    expect(runCost(team([['YaeMiko', 2]]))).toBe(2)
  })
  it('gives one free constellation per team', () => {
    const run = team([
      ['YaeMiko', 1],
      ['HuTao', 1],
    ])
    expect(runCost(run)).toBe(3)
  })
})
