import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { initTeamOpt } from '@genshin-optimizer/gi/db'
import { describe, expect, it } from 'vitest'
import { calculatorEncounter, setEncounter } from './encounter'

const keys: CharacterKey[] = ['Anastasya', 'Danica', 'Alyosha', 'Odette']

describe('the encounter: Spiral Abyss or Stygian Onslaught (a player request)', () => {
  it('is the Abyss by default (9 enemy particles), Stygian with none', () => {
    const teamOpt = initTeamOpt()
    expect(calculatorEncounter(teamOpt.energyCalculator)).toBe('abyss')
    setEncounter(teamOpt, false, keys, 'stygian')
    expect(teamOpt.energyCalculator?.enemyParticles).toBe(0)
    expect(calculatorEncounter(teamOpt.energyCalculator)).toBe('stygian')
    // (made from the defaults: every member, the field time shared out)
    expect(Object.keys(teamOpt.energyCalculator!.members)).toEqual(keys)
    setEncounter(teamOpt, false, keys, 'abyss')
    expect(teamOpt.energyCalculator?.enemyParticles).toBe(9)
  })

  it('changes only the tab’s own calculator, and keeps the rest of it', () => {
    const teamOpt = initTeamOpt()
    setEncounter(teamOpt, false, keys, 'abyss')
    teamOpt.energyCalculator!.clearTime = 120
    setEncounter(teamOpt, true, keys, 'stygian')
    expect(teamOpt.kqm?.energyCalculator?.enemyParticles).toBe(0)
    expect(teamOpt.energyCalculator?.enemyParticles).toBe(9)
    setEncounter(teamOpt, false, keys, 'stygian')
    expect(teamOpt.energyCalculator?.clearTime).toBe(120)
  })

  it('back in the Abyss keeps a number set by hand', () => {
    const teamOpt = initTeamOpt()
    setEncounter(teamOpt, false, keys, 'abyss')
    teamOpt.energyCalculator!.enemyParticles = 5
    setEncounter(teamOpt, false, keys, 'abyss')
    expect(teamOpt.energyCalculator?.enemyParticles).toBe(5)
  })
})
