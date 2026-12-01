import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { describe, expect, it } from 'vitest'
import {
  beatsInvestResult,
  type InvestResult,
  TALENT_SIM_KITS,
} from '../investment'

const result = (team: number, unmet?: boolean): InvestResult => ({
  team,
  seconds: 20,
  members: {},
  builds: {},
  ...(unmet && { unmet }),
})

describe('an auto-adapted rotation for an investment', () => {
  it('is adopted over the best so far, not over the base rotation', () => {
    const base = result(2000, true)
    const feasible = result(1800)
    // (both meet the requirements the base misses: the second is adopted only if better)
    expect(beatsInvestResult(feasible, base)).toBe(true)
    expect(beatsInvestResult(result(1700), feasible)).toBe(false)
    expect(beatsInvestResult(result(1900), feasible)).toBe(true)
    // (one that misses them never replaces one that meets them, whatever its damage)
    expect(beatsInvestResult(result(2500, true), feasible)).toBe(false)
    // (alike: 0.2% more damage per second)
    expect(beatsInvestResult(result(2003), result(2000))).toBe(false)
    expect(beatsInvestResult(result(2005), result(2000))).toBe(true)
  })
})

describe('kits whose simulation reads a talent level', () => {
  it('are all replayed for C3 and C5 (their levels change how they play)', () => {
    const kits = join(__dirname, '../../../../sim/src/kits')
    const reading = readdirSync(kits)
      .filter((f) => f.endsWith('.ts') && f !== 'common.ts')
      .filter((f) =>
        /(skill|burst|auto)Index/.test(readFileSync(join(kits, f), 'utf8'))
      )
      .map((f) => f.replace(/\.ts$/, '') as CharacterKey)
    expect(reading.length).toBeGreaterThan(1)
    expect(reading.filter((k) => !TALENT_SIM_KITS.has(k))).toEqual([])
  })
})
