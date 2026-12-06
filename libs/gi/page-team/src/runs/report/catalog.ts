import { isLimitedFiveStar } from '@genshin-optimizer/engine/optimizers/kqm'
import {
  type CharacterKey,
  signatureWeapons,
} from '@genshin-optimizer/gi/consts'
import { getCharEle, getCharStat } from '@genshin-optimizer/gi/stats'

/** What a report says about a character */
export interface ReportCharacter {
  key: string
  name: string
  /** Lower case, as the game data has it (cryo, electro…) */
  element: string
  rarity: number
  /** A limited 5★: its constellations count as pulls */
  limited: boolean
  /** Its signature weapon's key, when it has one */
  signature?: string
}

/** Names and facts a report shows, from the site's data (or the English files, for a script) */
export interface ReportCatalog {
  character(key: string): ReportCharacter
  weapon(key: string): string
  set(key: string): string
}

/** Display names; undefined: the key is shown split into words */
export interface ReportNames {
  character(key: string): string | undefined
  weapon(key: string): string | undefined
  set(key: string): string | undefined
}

/** "KaedeharaKazuha" → "Kaedehara Kazuha" */
export const keyWords = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')

const capital = (word: string) =>
  word ? word[0].toUpperCase() + word.slice(1) : word

export function reportCatalog(names: ReportNames): ReportCatalog {
  const characters = new Map<string, ReportCharacter>()
  return {
    character(key) {
      const known = characters.get(key)
      if (known) return known
      let stat: ReturnType<typeof getCharStat> | undefined
      let element = ''
      try {
        stat = getCharStat(key as CharacterKey)
        element = getCharEle(key as CharacterKey)
      } catch {
        stat = undefined
      }
      const character: ReportCharacter = {
        key,
        // (each Traveler by element: the names file has one per gender)
        name: key.startsWith('Traveler')
          ? `Traveler (${capital(element) || keyWords(key.slice(8))})`
          : (names.character(key) ?? keyWords(key)),
        element,
        rarity: stat?.rarity ?? 0,
        limited: stat ? isLimitedFiveStar(key as CharacterKey) : false,
        signature: signatureWeapons[key as CharacterKey],
      }
      characters.set(key, character)
      return character
    },
    weapon: (key) => names.weapon(key) ?? keyWords(key),
    set: (key) => names.set(key) ?? keyWords(key),
  }
}
