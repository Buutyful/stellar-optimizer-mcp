import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { describe, expect, it } from 'vitest'
import type { InventoryPlayed } from '../inventoryPlay'
import { inventoryPlay } from '../inventoryPlay'

type Cons = Partial<Record<CharacterKey, number>>

// (Furina C1 adds a buff; Bennett C1 another; Kazuha C1 turns Furina's buff off; Xiangling C1 adds a hit)
function fakeTeam() {
  const played: string[] = []
  const play = (cons: Cons): InventoryPlayed => {
    played.push(JSON.stringify(Object.entries(cons).sort()))
    const states = [
      ...(cons.Furina
        ? [
            {
              owner: 'Furina',
              path: ['Furina', 'c1'],
              value: cons.KaedeharaKazuha ? 'off' : 'on',
            },
          ]
        : []),
      ...(cons.KaedeharaKazuha && !cons.Furina
        ? [{ owner: 'Furina', path: ['Furina', 'c1'], value: 'off' }]
        : []),
      ...(cons.Bennett
        ? [{ owner: 'Bennett', path: ['Bennett', 'c1'], value: 'on' }]
        : []),
    ] as { owner: CharacterKey; path: string[]; value: string }[]
    return {
      attacks: {
        Furina: [
          {
            path: ['skill', 'dmg'],
            hits: cons.Xiangling ? 2 : 1,
            hitMode: 'avgHit',
            ...(states.length ? { states } : {}),
          },
        ],
      },
      rotationTime: 20,
    }
  }
  return { played, play }
}

const statesOf = (played: InventoryPlayed | undefined) =>
  played?.attacks.Furina?.[0].states
    ?.map((s) => `${s.path.join('.')}=${s.value}`)
    .sort()

describe('inventoryPlay', () => {
  it('adds constellations that only buff to the hits played without them, playing nothing more', () => {
    const { played, play } = fakeTeam()
    const parts = inventoryPlay(
      't1',
      { Furina: 1, Bennett: 1 },
      play,
      new Map()
    )
    expect(statesOf(parts.played)).toEqual(['Bennett.c1=on', 'Furina.c1=on'])
    expect(played).toEqual(['[]', '[["Furina",1]]', '[["Bennett",1]]'])
  })

  it('plays two constellations that change the same buff together', () => {
    const { played, play } = fakeTeam()
    const parts = inventoryPlay(
      't2',
      { Furina: 1, KaedeharaKazuha: 1 },
      play,
      new Map()
    )
    expect(statesOf(parts.played)).toEqual(['Furina.c1=off'])
    expect(played).toContain('[["Furina",1],["KaedeharaKazuha",1]]')
  })

  it('plays the one that adds a hit, and adds the buffs of the others to that play', () => {
    const { played, play } = fakeTeam()
    const parts = inventoryPlay(
      't3',
      { Xiangling: 1, Furina: 1, Bennett: 1 },
      play,
      new Map()
    )
    expect(parts.played?.attacks.Furina?.[0].hits).toBe(2)
    expect(statesOf(parts.played)).toEqual(['Bennett.c1=on', 'Furina.c1=on'])
    expect(played).not.toContain('[["Bennett",1],["Furina",1],["Xiangling",1]]')
  })

  it('plays nothing raised again for a constellation that changes nothing', () => {
    const { played, play } = fakeTeam()
    const plays = new Map()
    inventoryPlay('t4', { Furina: 1 }, play, plays)
    const parts = inventoryPlay('t4', { Furina: 1, Chongyun: 2 }, play, plays)
    expect(parts.changing).toEqual({ Furina: 1 })
    expect(played).toHaveLength(3)
  })
})
