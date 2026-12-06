import { isLimitedFiveStar } from '@genshin-optimizer/engine/optimizers/kqm'
import {
  type CharacterKey,
  signatureWeapons,
} from '@genshin-optimizer/gi/consts'
import { type AgentRun, readRunWeapon } from '@genshin-optimizer/gi/ui'

/**
 * The team's cost as the run played it, in pulls: each limited 5★ is 1 + its constellation, and
 * a limited member's signature weapon its refinement, whoever wields it. Standard and free 5★,
 * 4★ and every other weapon cost nothing.
 */
/** (a key the game data does not know, from an imported file, costs nothing) */
function limitedFiveStar(key: string) {
  try {
    return isLimitedFiveStar(key as CharacterKey)
  } catch {
    return false
  }
}

export function runCost(run: Pick<AgentRun, 'members' | 'constellations'>) {
  const limited = run.members
    .map(({ key }) => key)
    .filter((key) => limitedFiveStar(key))
  const signatures = new Set<string>(
    limited.flatMap((key) => signatureWeapons[key] ?? [])
  )
  let cost = 0
  for (const key of limited) cost += 1 + (run.constellations[key] ?? 0)
  for (const { weapon } of run.members) {
    const held = readRunWeapon(weapon)
    if (held && signatures.has(held.key)) cost += held.refinement
  }
  return cost
}
