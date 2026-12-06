/**
 * Ayaka wears Noblesse Oblige and Shenhe Gladiator's Finale, the pieces otherwise alike, and a
 * spare sword: Gladiator's on Ayaka and Noblesse on Shenhe is better, and neither member's own
 * step finds it (`teamOptSetSwap.test.ts`). `bruteForce` solves a member as the solver does.
 */
import { SandboxStorage } from '@genshin-optimizer/common/database'
import type {
  ArtifactSetKey,
  ArtifactSlotKey,
  CharacterKey,
  MainStatKey,
  SubstatKey,
} from '@genshin-optimizer/gi/consts'
import {
  allArtifactSlotKeys,
  charKeyToLocCharKey,
} from '@genshin-optimizer/gi/consts'
import type {
  ArtSetExclusion,
  ICachedArtifact,
  LoadoutDatum,
  TeamOpt,
  TeamOptAttack,
} from '@genshin-optimizer/gi/db'
import { ArtCharDatabase, initTeamOpt } from '@genshin-optimizer/gi/db'
import type { OptNode } from '@genshin-optimizer/gi/wr'
import { precompute } from '@genshin-optimizer/gi/wr'
import { teamOptArtValues } from '../../evaluate'
import { meetsSetRules } from '../../setRules'
import type { TeamOptSolver } from '../../solveTypes'

export const ayaka: CharacterKey = 'KamisatoAyaka'
export const shenhe: CharacterKey = 'Shenhe'
export const noblesse: ArtifactSetKey = 'NoblesseOblige'
export const gladiators: ArtifactSetKey = 'GladiatorsFinale'
const mains: Record<ArtifactSlotKey, MainStatKey> = {
  flower: 'hp',
  plume: 'atk',
  sands: 'atk_',
  goblet: 'cryo_dmg_',
  circlet: 'critDMG_',
}
const substats: { key: SubstatKey; value: number }[] = [
  { key: 'critRate_', value: 10.5 },
  { key: 'critDMG_', value: 21 },
  { key: 'atk_', value: 5.8 },
  { key: 'eleMas', value: 23 },
  { key: 'def_', value: 7.3 },
]

export function team(ayakaExclusion?: ArtSetExclusion) {
  const database = new ArtCharDatabase(1, new SandboxStorage({}))
  const weapons: Record<string, string> = {}
  for (const [key, weapon] of [
    [ayaka, 'MistsplitterReforged'],
    [shenhe, 'CalamityQueller'],
  ] as const) {
    database.chars.set(key, {
      key,
      level: 90,
      ascension: 6,
      talent: { auto: 9, skill: 9, burst: 9 },
      constellation: 0,
    })
    weapons[key] = database.weapons.new({
      key: weapon,
      level: 90,
      ascension: 6,
      refinement: 1,
      location: charKeyToLocCharKey(key),
      lock: false,
    })
  }
  const spareSword = database.weapons.new({
    key: 'FavoniusSword',
    level: 90,
    ascension: 6,
    refinement: 1,
    location: '',
    lock: false,
  })
  const pieces = {} as Record<ArtifactSetKey, Record<ArtifactSlotKey, string>>
  for (const [setKey, wearer] of [
    [noblesse, ayaka],
    [gladiators, shenhe],
  ] as const) {
    pieces[setKey] = {} as Record<ArtifactSlotKey, string>
    for (const slotKey of allArtifactSlotKeys)
      pieces[setKey][slotKey] = database.arts.new({
        setKey,
        slotKey,
        level: 20,
        rarity: 5,
        mainStatKey: mains[slotKey],
        location: charKeyToLocCharKey(wearer),
        lock: false,
        substats: substats.filter((s) => s.key !== mains[slotKey]).slice(0, 4),
      })
  }
  const ayakaId = database.teamChars.new(ayaka, {
    conditional: {
      KamisatoAyaka: { afterBurst: 'on' },
      NoblesseOblige: { set4: 'on' },
    },
  })
  const shenheId = database.teamChars.new(shenhe, {
    conditional: {
      Shenhe: { quill: 'quill', burst: 'burst' },
      NoblesseOblige: { set4: 'on' },
    },
  })
  if (ayakaExclusion)
    database.optConfigs.set(database.teamChars.get(ayakaId)!.optConfigId, {
      artSetExclusion: ayakaExclusion,
    })
  const teamId = database.teams.new({
    loadoutData: [
      { teamCharId: ayakaId },
      { teamCharId: shenheId },
    ] as LoadoutDatum[],
  })
  return { database, teamId, weapons, spareSword, pieces }
}

const attack = (path: string[], hits: number): TeamOptAttack => ({
  path,
  hits,
  hitMode: 'avgHit',
})

export const baseTeamOpt: TeamOpt = {
  ...initTeamOpt(),
  attacks: {
    [ayaka]: [attack(['burst', 'cutting'], 19), attack(['normal', '0'], 30)],
    [shenhe]: [attack(['skill', 'press'], 2)],
  },
  fullSearch: true,
}

function evalAt(nodes: OptNode[], arts: ICachedArtifact[]): number[] {
  const compute = precompute(nodes, {}, (r) => r.path[1], arts.length)
  return compute(arts.map((a) => ({ values: teamOptArtValues(a, 0) })) as never)
}
export const bruteForce: TeamOptSolver = async ({
  arts,
  objective,
  constraints,
  exclusion,
}) => {
  const bySlot = allArtifactSlotKeys.map((s) =>
    arts.filter((a) => a.slotKey === s)
  )
  const nodes = [objective, ...constraints.map((c) => c.value)]
  let best: { value: number; artifactIds: string[] } | undefined
  const rec = (i: number, picked: ICachedArtifact[]) => {
    if (i === bySlot.length) {
      if (!meetsSetRules(picked, exclusion)) return
      const [value, ...cons] = evalAt(nodes, picked)
      if (constraints.some((c, j) => !(cons[j] >= c.min))) return
      if (!best || value > best.value)
        best = { value, artifactIds: picked.map((a) => a.id) }
      return
    }
    for (const art of bySlot[i]) rec(i + 1, [...picked, art])
  }
  rec(0, [])
  return best
}
