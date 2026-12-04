import { syncEnergyCalculator } from '@genshin-optimizer/engine/energy'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { TeamOpt, TeamOptEnergyCalculator } from '@genshin-optimizer/gi/db'
import { defaultTeamOptKqm } from '@genshin-optimizer/gi/db'

export type Encounter = 'abyss' | 'stygian'

/** The ER calculator's enemy particles in the Spiral Abyss (its default) */
const ABYSS_PARTICLES = 9

/** The encounter a tab's ER calculator counts: a Stygian boss drops no Energy particles */
export const calculatorEncounter = (
  calculator: TeamOptEnergyCalculator | undefined
): Encounter => (calculator?.enemyParticles === 0 ? 'stygian' : 'abyss')

/**
 * Sets the tab's ER calculator (the KQM tab's own with `kqm`) to the encounter's enemy particles,
 * made from its defaults if it has none yet. Back in the Abyss a number set by hand stays.
 */
export function setEncounter(
  teamOpt: TeamOpt,
  kqm: boolean,
  keys: CharacterKey[],
  encounter: Encounter
) {
  const host = kqm ? (teamOpt.kqm ??= { ...defaultTeamOptKqm }) : teamOpt
  const current =
    host.energyCalculator ??
    syncEnergyCalculator(
      keys,
      undefined,
      teamOpt.rotationTime ?? 20,
      teamOpt.onField ?? keys[0]
    )
  host.energyCalculator = {
    ...current,
    enemyParticles:
      encounter === 'stygian' ? 0 : current.enemyParticles || ABYSS_PARTICLES,
  }
}
