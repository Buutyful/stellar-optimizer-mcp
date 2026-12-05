import { describe, expect, it } from 'vitest'
import { isLimitedFiveStar } from './kqmSettings'

describe('isLimitedFiveStar', () => {
  it('a limited banner 5★ is', () => {
    expect(isLimitedFiveStar('Mitya')).toBe(true)
    expect(isLimitedFiveStar('Anastasya')).toBe(true)
    expect(isLimitedFiveStar('Furina')).toBe(true)
  })
  it('a 4★, a standard 5★, the Traveler or Aloy is not', () => {
    expect(isLimitedFiveStar('Alyosha')).toBe(false)
    expect(isLimitedFiveStar('Valeriy')).toBe(false)
    expect(isLimitedFiveStar('Diluc')).toBe(false)
    expect(isLimitedFiveStar('Tighnari')).toBe(false)
    expect(isLimitedFiveStar('TravelerCryo')).toBe(false)
    expect(isLimitedFiveStar('Aloy')).toBe(false)
  })
})
