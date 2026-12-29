import { teamOptMembers } from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { applySavedRotationAsync } from '../TeamOptimize/rotationReplay'
import {
  rotationIdOf,
  savedTimingOf,
  saveRotationTiming,
} from '../TeamOptimize/rotationStore'
import type { AgentContext } from './common'

const has = (keys: readonly CharacterKey[], element: 'cryo' | 'electro') =>
  keys.filter((key) => getCharEle(key) === element).length >= 2

const hasCryoResonance = (keys: readonly CharacterKey[]) =>
  keys.length === 4 && has(keys, 'cryo')

/**
 * Teams whose Cryo Resonance is not counted unless asked for: two Electro members use up the Cryo
 * aura it needs, and the simulator still finds it up on about half the hits
 */
export const losesCryoResonance = (keys: readonly CharacterKey[]) =>
  hasCryoResonance(keys) && has(keys, 'electro')

/** Whether a team's rotation counts Cryo Resonance; undefined: the team has none */
export function cryoResonanceOf(database: ArtCharDatabase, teamId: string) {
  const keys = teamOptMembers(database, teamId).map((m) => m.characterKey)
  if (!hasCryoResonance(keys)) return undefined
  return savedTimingOf(database, rotationIdOf(teamId)).noCryoResonance
    ? 'not counted'
    : 'counted while the enemy has a Cryo aura'
}

/** Counts Cryo Resonance in a team's rotations or leaves it out, and plays them again */
export async function setCryoResonance(
  { database, gender, i18n }: AgentContext,
  teamId: string,
  counted: boolean
) {
  for (const kqm of [false, true]) {
    const rotationId = rotationIdOf(teamId, kqm)
    const { noCryoResonance, ...timing } = savedTimingOf(database, rotationId)
    if (counted === !noCryoResonance) continue
    saveRotationTiming(
      database,
      rotationId,
      counted ? timing : { ...timing, noCryoResonance: true }
    )
    await applySavedRotationAsync(database, teamId, { kqm, i18n, gender })
  }
}
