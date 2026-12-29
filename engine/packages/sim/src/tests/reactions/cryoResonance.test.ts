import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { describe, expect, it } from 'vitest'
import { parseRotation, simulateRotation } from '../../index'

const members: CharacterKey[] = ['Anastasya', 'Alyosha', 'Danica', 'Odette']
const text =
  'Alyosha E Q -> Danica Q -> Odette E E -> Anastasya hE Q 2[N5 D] E E E -> Alyosha'

function play(noCryoResonance?: boolean) {
  const sim = simulateRotation({
    rotation: parseRotation(
      text,
      members.map((characterKey) => ({ characterKey, name: characterKey }))
    ),
    members,
    elements: Object.fromEntries(members.map((k) => [k, getCharEle(k)])),
    constellations: {},
    gear: { Anastasya: { sets: { BlizzardStrayer: 4 } } },
    noCryoResonance,
  })
  const values = (path: string) =>
    sim.hits.map(
      (hit) => hit.states?.find((s) => s.path.join('.') === path)?.value
    )
  return { sim, values }
}

describe('Cryo Resonance left out of a rotation', () => {
  it('is on for hits on a Cryo aura unless it is left out', () => {
    expect(play().values('resonance.ShatteringIce')).toContain('on')
    const { values } = play(true)
    expect(new Set(values('resonance.ShatteringIce'))).not.toContain('on')
  })

  it('changes nothing else: the hits, their times and Blizzard Strayer’s state', () => {
    const counted = play()
    const left = play(true)
    const hits = ({ sim }: ReturnType<typeof play>) =>
      sim.hits.map(({ t, characterKey, path, reaction }) => [
        t,
        characterKey,
        path,
        reaction,
      ])
    expect(hits(left)).toEqual(hits(counted))
    expect(left.values('BlizzardStrayer.state')).toEqual(
      counted.values('BlizzardStrayer.state')
    )
    expect(left.values('BlizzardStrayer.state')).toContain('cryo')
  })
})
