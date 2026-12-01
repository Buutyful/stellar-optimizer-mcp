import { describe, expect, it } from 'vitest'
import { weaponScreen } from '../kqmSearchSizes'

const weapon = (key: string) => ({ key, refinement: 1 })
const score = (total: number, deficit = 0) => ({ total, deficit })

describe("Quick's weapon screen", () => {
  it("ranks a weapon by its best build found, not by the current artifacts' score with it", () => {
    // (an ER weapon first on the current artifacts; the other misses the ER they were built for)
    const screened = [
      { weapon: weapon('Favonius'), score: score(100) },
      { weapon: weapon('Primordial'), score: score(120, 0.2) },
    ]
    const found = [
      { build: { weapon: weapon('Primordial') }, score: score(130) },
      { build: { weapon: weapon('Favonius') }, score: score(105) },
      undefined,
    ]
    expect(weaponScreen(screened, found)).toEqual([
      { weapon: weapon('Primordial'), score: score(130) },
      { weapon: weapon('Favonius'), score: score(105) },
    ])
  })
  it('keeps the current score when no build found beats it', () => {
    const screened = [{ weapon: weapon('A'), score: score(100) }]
    expect(
      weaponScreen(screened, [
        { build: { weapon: weapon('A') }, score: score(90) },
      ])
    ).toEqual(screened)
  })
})
