import type { ArtifactSetKey } from '@genshin-optimizer/gi/consts'
import type { ArtSetExclusion } from '@genshin-optimizer/gi/db'
import { describe, expect, it } from 'vitest'
import { meetsSetRules } from './setRules'

// (team_options requireSet: every other set and rainbow builds turned off)
const onlyFurnace: ArtSetExclusion = {
  rainbow: [2, 4],
  NoblesseOblige: [2, 4],
  EmblemOfSeveredFate: [2, 4],
}
const pieces = (...setKeys: ArtifactSetKey[]) =>
  setKeys.map((setKey) => ({ setKey }))

describe('meetsSetRules', () => {
  it('a forced 4-piece is not met by an empty or partial build', () => {
    expect(meetsSetRules([], onlyFurnace)).toBe(false)
    expect(
      meetsSetRules(
        pieces('HeartOfTheFurnace', 'HeartOfTheFurnace'),
        onlyFurnace
      )
    ).toBe(false)
  })
  it('a forced 4-piece is met by four pieces, with the fifth slot mixed or empty', () => {
    const four: ArtifactSetKey[] = Array(4).fill('HeartOfTheFurnace')
    expect(meetsSetRules(pieces(...four), onlyFurnace)).toBe(true)
    expect(meetsSetRules(pieces(...four, 'NoblesseOblige'), onlyFurnace)).toBe(
      true
    )
    expect(
      meetsSetRules(
        pieces(...four.slice(1), 'NoblesseOblige', 'EmblemOfSeveredFate'),
        onlyFurnace
      )
    ).toBe(false)
  })
  it('without rules, or with set rules alone, empty slots are fine', () => {
    expect(meetsSetRules([], undefined)).toBe(true)
    expect(meetsSetRules([], { NoblesseOblige: [4] })).toBe(true)
  })
})
