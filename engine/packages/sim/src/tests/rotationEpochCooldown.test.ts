import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { describe, expect, it } from 'vitest'
import { parseRotation } from '../parse'
import { simulateRotation } from '../simulate'

const play = (members: CharacterKey[], text: string) =>
  simulateRotation({
    rotation: parseRotation(
      text,
      members.map((characterKey) => ({ characterKey, name: characterKey }))
    ),
    members,
    elements: Object.fromEntries(
      members.map((m) => [m, getCharEle(m)])
    ) as never,
    constellations: {},
    repeats: 1,
    keep: 'all',
  })

describe('a Skill cooldown a kit keeps under its own key (Kazuha’s)', () => {
  it('is shortened by Anemo Resonance, as any other Skill’s', () => {
    const second = (teammate: CharacterKey) => {
      const sim = play(
        ['KaedeharaKazuha', teammate],
        'KaedeharaKazuha E -> KaedeharaKazuha E'
      )
      const skills = sim.actions.filter(
        (a) => a.characterKey === 'KaedeharaKazuha' && a.text === 'E'
      )
      return skills[1].start - skills[0].start
    }
    // (his press cooldown is 6 s: 5% less with a second Anemo member)
    expect(second('Bennett') - second('Sucrose')).toBe(18)
  })
})
