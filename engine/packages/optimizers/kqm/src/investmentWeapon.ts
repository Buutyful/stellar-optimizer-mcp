import {
  isCalcEnergyWeapon,
  isFavonius,
} from '@genshin-optimizer/engine/energy'
import {
  isSacrificialWeapon,
  WEAPON_MODULES,
} from '@genshin-optimizer/engine/sim'
import type { CharacterKey, WeaponKey } from '@genshin-optimizer/gi/consts'
import { signatureWeapons } from '@genshin-optimizer/gi/consts'
import type { TeamOptKqm } from '@genshin-optimizer/gi/db'

const SIM_WEAPONS = new Set<string>(WEAPON_MODULES.map((m) => m.weapon))

/**
 * True if switching between `oldKey` and `newKey` could alter rotation simulation or team ER:
 * another refinement of the same weapon too (a Sacrificial weapon's cooldown, Song of Broken
 * Pines' ATK SPD, a Favonius weapon's chance)
 */
export function weaponAffectsSimulation(
  oldKey: WeaponKey | undefined,
  newKey: WeaponKey | undefined,
  oldRefinement?: number,
  newRefinement?: number
) {
  if (oldKey === newKey && oldRefinement === newRefinement) return false
  for (const key of [oldKey, newKey]) {
    if (!key) continue
    if (
      SIM_WEAPONS.has(key) ||
      key === 'PrototypeAmber' ||
      key === 'FinaleOfTheDeep' ||
      isSacrificialWeapon(key) ||
      isFavonius(key) ||
      isCalcEnergyWeapon(key)
    )
      return true
  }
  return false
}

/** An investment job's weapons pulled in place of signatures */
export interface InvestmentPull {
  /** The 5★ each member's pulls refine instead of its signature (`investmentWeapon`) */
  pullWeapons?: Partial<Record<CharacterKey, WeaponKey>>
}

/** The weapon a member's pulls refine: the one chosen for it, else its signature */
export const investmentWeapon = (
  characterKey: CharacterKey,
  pullWeapons?: Partial<Record<CharacterKey, WeaponKey>>
): WeaponKey | undefined =>
  pullWeapons?.[characterKey] ?? signatureWeapons[characterKey]

/**
 * KQM's settings with the refinements pulled: a member's signature at its refinement, or a member
 * pulling another 5★ (`pullWeapons`) locked to that weapon at its refinement
 */
export function investmentKqm(
  kqm: TeamOptKqm,
  signatures?: Partial<Record<CharacterKey, number>>,
  pullWeapons?: Partial<Record<CharacterKey, WeaponKey>>
): TeamOptKqm {
  if (!signatures) return kqm
  const signature = { ...kqm.signature }
  let lockedWeapons = kqm.lockedWeapons
  for (const [ck, refinement] of Object.entries(signatures) as [
    CharacterKey,
    number,
  ][]) {
    const key = investmentWeapon(ck, pullWeapons)
    if (!key || key === signatureWeapons[ck] || !refinement) {
      signature[ck] = refinement
      continue
    }
    delete signature[ck]
    lockedWeapons = { ...lockedWeapons, [ck]: [{ key, refinement }] }
  }
  return {
    ...kqm,
    signature,
    ...(lockedWeapons && { lockedWeapons }),
  }
}
