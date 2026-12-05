import { isDefaultTeamOptWeapon } from '@genshin-optimizer/engine/team'
import type {
  AscensionKey,
  WeaponKey,
  WeaponTypeKey,
} from '@genshin-optimizer/gi/consts'
import {
  allWeaponKeys,
  allWeaponTypeKeys,
  ascensionMaxLevel,
} from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, ICachedWeapon } from '@genshin-optimizer/gi/db'
import { getCharWeaponType, getWeaponStat } from '@genshin-optimizer/gi/stats'
import type { Command } from './common'
import {
  AgentCommandError,
  optionalText,
  resolveCharacter,
  wholeNumber,
} from './common'

/**
 * Weapons for the agent: the inventory's, and hypothetical ones it adds for a what-if ("with an
 * R1 Staff of Homa") and removes again. The ones it added are remembered per database, so they can
 * be removed without touching the player's own weapons.
 */
const ROW_LIMIT = 150

const registryKey = (database: ArtCharDatabase) =>
  `agentWeapons_${database.dbIndex}`

/** The weapons the agent added (still in the database) */
export function agentWeaponIds(database: ArtCharDatabase): Set<string> {
  let ids: unknown
  try {
    ids = JSON.parse(localStorage.getItem(registryKey(database)) ?? '[]')
  } catch {
    ids = []
  }
  return new Set(
    (Array.isArray(ids) ? ids : []).filter(
      (id): id is string => typeof id === 'string' && !!database.weapons.get(id)
    )
  )
}

function saveAgentWeaponIds(database: ArtCharDatabase, ids: Set<string>) {
  try {
    if (ids.size)
      localStorage.setItem(registryKey(database), JSON.stringify([...ids]))
    else localStorage.removeItem(registryKey(database))
  } catch {
    // (storage full or off: the weapon is still there, only not marked hypothetical)
  }
}

const normalName = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]/g, '')
const weaponKeyByName = new Map(
  allWeaponKeys.map((key) => [normalName(key), key])
)

/** A weapon key from its key or name, written loosely ("staff of homa", "StaffOfHoma") */
export function resolveWeaponKey(name: unknown): WeaponKey {
  const wanted = typeof name === 'string' ? normalName(name) : ''
  const exact = weaponKeyByName.get(wanted)
  if (exact) return exact
  const close = wanted
    ? allWeaponKeys.filter((key) => normalName(key).includes(wanted))
    : []
  if (close.length === 1) return close[0]
  throw new AgentCommandError(
    `Unknown weapon "${String(name)}"${
      close.length ? `: did you mean ${close.slice(0, 6).join(', ')}?` : ''
    }. Use weapon keys, e.g. "StaffOfHoma".`
  )
}

/** Who holds a weapon or artifact: a character, or nobody (the inventory) */
export const holder = (location: string) => location || 'inventory'

export const weaponLabel = (weapon: ICachedWeapon) =>
  `${weapon.key} R${weapon.refinement} Lv${weapon.level}`

export function weaponRow(weapon: ICachedWeapon, hypothetical: Set<string>) {
  const stat = getWeaponStat(weapon.key)
  return {
    id: weapon.id,
    key: weapon.key,
    type: stat?.weaponType,
    rarity: stat?.rarity,
    level: weapon.level,
    refinement: weapon.refinement,
    heldBy: holder(weapon.location),
    ...(weapon.lock ? { locked: true } : {}),
    ...(hypothetical.has(weapon.id) ? { hypothetical: true } : {}),
  }
}

export const listWeapons: Command = ({ database }, args) => {
  const memberName = optionalText(args, 'member')
  const typeName = optionalText(args, 'type')
  if (typeName && !(allWeaponTypeKeys as readonly string[]).includes(typeName))
    throw new AgentCommandError(`type: one of ${allWeaponTypeKeys.join(', ')}`)
  const type: WeaponTypeKey | undefined = memberName
    ? getCharWeaponType(resolveCharacter(memberName))
    : (typeName as WeaponTypeKey | undefined)
  const key =
    args['key'] === undefined ? undefined : resolveWeaponKey(args['key'])
  const minRarity =
    args['minRarity'] === undefined
      ? 4
      : wholeNumber(args['minRarity'], 'minRarity', 1, 5)
  const hypothetical = agentWeaponIds(database)
  const onlyHypothetical = args['hypotheticalOnly'] === true
  const rows = database.weapons.values
    .filter((weapon) => {
      const stat = getWeaponStat(weapon.key)
      if (!stat) return false
      if (onlyHypothetical) return hypothetical.has(weapon.id)
      return (
        (!type || stat.weaponType === type) &&
        (!key || weapon.key === key) &&
        (key || stat.rarity >= minRarity)
      )
    })
    .map((weapon) => weaponRow(weapon, hypothetical))
    .sort(
      (a, b) =>
        (b.rarity ?? 0) - (a.rarity ?? 0) ||
        a.key.localeCompare(b.key) ||
        b.level - a.level ||
        b.refinement - a.refinement
    )
  return {
    ...(type ? { type } : {}),
    ...(key || onlyHypothetical ? {} : { minRarity }),
    count: rows.length,
    weapons: rows.slice(0, ROW_LIMIT),
    ...(rows.length > ROW_LIMIT
      ? {
          more: rows.length - ROW_LIMIT,
          note: 'Narrow it with member, type or key',
        }
      : {}),
  }
}

/** Adds a hypothetical weapon to the inventory (unequipped), for what-ifs */
export const addWeapon: Command = ({ database }, args) => {
  const key = resolveWeaponKey(args['key'])
  const stat = getWeaponStat(key)
  const level =
    args['level'] === undefined
      ? 90
      : wholeNumber(args['level'], 'level', 1, 90)
  const refinement = (
    stat.rarity <= 2 || args['refinement'] === undefined
      ? 1
      : wholeNumber(args['refinement'], 'refinement', 1, 5)
  ) as ICachedWeapon['refinement']
  const ascension = ascensionMaxLevel.findIndex(
    (max) => level <= max
  ) as AscensionKey
  const id = database.weapons.new({
    key,
    level,
    ascension,
    refinement,
    location: '',
    lock: false,
  })
  const weapon = database.weapons.get(id)
  if (!weapon) throw new AgentCommandError('The weapon could not be added')
  const ids = agentWeaponIds(database)
  ids.add(id)
  saveAgentWeaponIds(database, ids)
  return {
    ...weaponRow(weapon, ids),
    teamOptimize: isDefaultTeamOptWeapon(weapon)
      ? 'Allowed in Team optimize weapon choice by default (4★+ at Lv. 70+): a run with optimizeWeapons on can give it to a member who wields its type'
      : 'Not allowed in Team optimize weapon choice by default (below 4★ or Lv. 70): allow it for a member with team_options memberWeapons',
    note: 'Hypothetical: nothing is equipped. remove_weapon takes it away again',
  }
}

/** Removes a weapon from the inventory: one the agent added, or the player's own with confirm */
export const removeWeapon: Command = ({ database }, args) => {
  const ids = agentWeaponIds(database)
  const all = args['allHypothetical'] === true
  const weaponId = optionalText(args, 'weaponId')
  if (!all && !weaponId)
    throw new AgentCommandError('Give weaponId, or allHypothetical: true')
  const targets = all ? [...ids] : [weaponId as string]
  const removed: ReturnType<typeof weaponRow>[] = []
  const kept: { id: string; why: string }[] = []
  for (const id of targets) {
    const weapon = database.weapons.get(id)
    if (!weapon) {
      kept.push({ id, why: 'no such weapon (list_weapons gives the ids)' })
      continue
    }
    const row = weaponRow(weapon, ids)
    if (!ids.has(id) && args['confirm'] !== true) {
      kept.push({
        id,
        why: `${weaponLabel(weapon)} is the user's own weapon, not one the agent added: ask the user, then call again with confirm: true`,
      })
      continue
    }
    if (weapon.location) {
      kept.push({
        id,
        why: `${weaponLabel(weapon)} is equipped on ${weapon.location}: it can be removed once that character holds another weapon (the agent never changes equipment)`,
      })
      continue
    }
    if (!database.weapons.remove(id)) {
      kept.push({ id, why: 'the database did not remove it' })
      continue
    }
    ids.delete(id)
    removed.push(row)
  }
  saveAgentWeaponIds(database, ids)
  if (!removed.length && kept.length === 1 && !all)
    throw new AgentCommandError(kept[0].why)
  return { removed, ...(kept.length ? { notRemoved: kept } : {}) }
}
