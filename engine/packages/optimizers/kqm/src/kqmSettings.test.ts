import { describe, expect, it } from 'vitest'
import { hasFreeConstellation, isLimitedFiveStar } from './kqmSettings'

describe('hasFreeConstellation', () => {
  it('a 5★ of the free constellation event has one', () => {
    expect(hasFreeConstellation('YaeMiko')).toBe(true)
    expect(hasFreeConstellation('HuTao')).toBe(true)
  })
  it('another limited 5★, a standard 5★ or a 4★ has none', () => {
    expect(hasFreeConstellation('Anastasya')).toBe(false)
    expect(hasFreeConstellation('Qiqi')).toBe(false)
    expect(hasFreeConstellation('Alyosha')).toBe(false)
  })
})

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
