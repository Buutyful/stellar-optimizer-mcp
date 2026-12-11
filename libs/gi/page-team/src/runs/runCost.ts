import {
  hasFreeConstellation,
  isLimitedFiveStar,
} from '@genshin-optimizer/engine/optimizers/kqm'
import {
  type CharacterKey,
  signatureWeapons,
} from '@genshin-optimizer/gi/consts'
import { type AgentRun, readRunWeapon } from '@genshin-optimizer/gi/ui'

type CostedRun = Pick<AgentRun, 'members' | 'constellations'>

/** (a key the game data does not know, from an imported file, costs nothing) */
function limitedFiveStar(key: string) {
  try {
    return isLimitedFiveStar(key as CharacterKey)
  } catch {
    return false
  }
}

/**
 * The member whose first constellation the free constellation event gives (Yae Miko C1, for
 * one): the first member of the event's list with a constellation. The event gives one, so a
 * team has one at most.
 */
export function freeConstellationMember(run: CostedRun) {
  return run.members.find(
    ({ key }) =>
      (run.constellations[key] ?? 0) > 0 &&
      hasFreeConstellation(key as CharacterKey)
  )?.key
}

/**
 * The team's cost as the run played it, in pulls: each limited 5★ is 1 + its constellation, less
 * the free constellation event's one (freeConstellationMember), and a limited member's signature
 * weapon its refinement, whoever wields it. Standard and free 5★, 4★ and every other weapon cost
 * nothing.
 */
export function runCost(run: CostedRun) {
  const limited = run.members
    .map(({ key }) => key)
    .filter((key) => limitedFiveStar(key))
  const signatures = new Set<string>(
    limited.flatMap((key) => signatureWeapons[key] ?? [])
  )
  let cost = 0
  for (const key of limited) cost += 1 + (run.constellations[key] ?? 0)
  if (freeConstellationMember(run)) cost -= 1
  for (const { weapon } of run.members) {
    const held = readRunWeapon(weapon)
    if (held && signatures.has(held.key)) cost += held.refinement
  }
  return cost
}
