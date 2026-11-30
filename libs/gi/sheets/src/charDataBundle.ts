import type {
  ArtCharDatabase,
  ICachedArtifact,
  ICachedCharacter,
  ICachedWeapon,
} from '@genshin-optimizer/gi/db'
import { getCharStat } from '@genshin-optimizer/gi/stats'
import type { CharInfo, Data } from '@genshin-optimizer/gi/wr'
import {
  common,
  dataObjForArtifact,
  dataObjForCharacterNew,
  dataObjForWeapon,
  mergeData,
} from '@genshin-optimizer/gi/wr'
import { allArtifactData } from './Artifacts'
import { getCharSheet } from './Characters'
import type { CharacterSheet } from './Characters/CharacterSheet'
import { reactionData } from './Reaction'
import { resonanceData } from './Resonance'
import { displayDataMap, getWeaponSheet } from './Weapons'
import type { WeaponSheet } from './Weapons/WeaponSheet'

export type CharBundle = {
  character: ICachedCharacter
  weapon: ICachedWeapon
  characterSheet: CharacterSheet
  weaponSheet: WeaponSheet
  data: Data[]
}

/**
 * A character's and a weapon's sheet data merged with every artifact set's (the same static
 * sheets each time: merged once per pair, not for every team calculation). Not mutated by its
 * users (the custom-target path, which writes to it, merges its own).
 */
const sheetDataCache = new WeakMap<Data, WeakMap<Data, Data>>()
function sheetDataOf(characterData: Data, weaponData: Data): Data {
  let byWeapon = sheetDataCache.get(characterData)
  if (!byWeapon) {
    byWeapon = new WeakMap()
    sheetDataCache.set(characterData, byWeapon)
  }
  let merged = byWeapon.get(weaponData)
  if (!merged) {
    merged = mergeData([characterData, weaponData, allArtifactData])
    byWeapon.set(weaponData, merged)
  }
  return merged
}

export function getCharDataBundle(
  database: ArtCharDatabase,
  useCustom = false,
  mainStatAssumptionLevel: number,
  charInfo: CharInfo,
  weapon: ICachedWeapon,
  artifacts: ICachedArtifact[] | Data
): CharBundle | undefined {
  const character = database.chars.get(charInfo.key)!
  const characterSheet = getCharSheet(charInfo.key, database.gender)
  if (!characterSheet) return undefined
  const weaponSheet = getWeaponSheet(weapon.key)
  if (!weaponSheet) return undefined

  const weaponSheetsDataOfType =
    displayDataMap[getCharStat(charInfo.key).weaponType]

  const weaponSheetsData = useCustom
    ? (() => {
        // display is included in WeaponSheet.getAllDataOfType
        const { display, ...restWeaponSheetData } = weaponSheet.data
        return mergeData([restWeaponSheetData, weaponSheetsDataOfType])
      })()
    : weaponSheet.data

  const sheetData = useCustom
    ? mergeData([characterSheet.data, weaponSheetsData, allArtifactData])
    : sheetDataOf(characterSheet.data, weaponSheet.data)
  const artifactData = Array.isArray(artifacts)
    ? artifacts.map((a) => dataObjForArtifact(a, mainStatAssumptionLevel))
    : [artifacts]
  const data = [
    ...artifactData,
    dataObjForCharacterNew(charInfo, useCustom ? sheetData : undefined),
    dataObjForWeapon(weapon),
    sheetData,
    common, // NEED TO PUT THIS AT THE END
    resonanceData,
    reactionData,
  ]
  return { character, weapon, characterSheet, weaponSheet, data }
}
