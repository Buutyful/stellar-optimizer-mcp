import type { RotationEnergy } from '@genshin-optimizer/engine/energy'
import type {
  CharacterOverride,
  KqmPlayed,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'

export type InventoryPlayed = KqmPlayed & { energy?: RotationEnergy }
type Cons = Partial<Record<CharacterKey, number>>

/** The members at these constellations */
export const charactersAt = (cons: Cons) =>
  Object.fromEntries(
    Object.entries(cons).map(([ck, constellation]) => [ck, { constellation }])
  ) as Partial<Record<CharacterKey, CharacterOverride>>

const PLAY_CACHE_MAX = 128
/**
 * Plays by what they share (team, rotation, gear) and the constellations played: for one database
 * snapshot, as the gear in the key is known by its ids
 */
export type InventoryPlays = Map<
  string,
  { played: InventoryPlayed | undefined; same: string }
>

/** What two plays must share to be the same rotation: its attacks, its time and its Energy */
const sameKey = (played: InventoryPlayed | undefined) =>
  played
    ? JSON.stringify([
        played.attacks,
        played.rotationTime ?? null,
        played.exactTime ?? null,
        played.energyRotationTime ?? null,
        played.energy ?? null,
      ])
    : ''

function cachedPlay(
  plays: InventoryPlays,
  scope: string,
  cons: Cons,
  play: (cons: Cons) => InventoryPlayed | undefined
) {
  const key = `${scope}|${JSON.stringify(Object.entries(cons).sort())}`
  const known = plays.get(key)
  if (known) return known
  const played = play(cons)
  const entry = { played, same: sameKey(played) }
  plays.set(key, entry)
  if (plays.size > PLAY_CACHE_MAX)
    plays.delete(plays.keys().next().value as string)
  return entry
}

/**
 * The rotation played with only the constellations that change it. Each raised constellation is
 * played alone once (cached): one that plays as the base does only changes the damage formulas, so
 * the formulas take it on the hits played without it.
 */
export function inventoryPlay(
  scope: string,
  cons: Cons,
  play: (cons: Cons) => InventoryPlayed | undefined,
  plays: InventoryPlays
): {
  /** The constellations that change the rotation, which `played` played */
  changing: Cons
  /** The rotation with `changing`; none when no constellation changes it */
  played: InventoryPlayed | undefined
  /** The rotation with no constellation raised */
  base: InventoryPlayed | undefined
} {
  const base = cachedPlay(plays, scope, {}, play)
  if (!base.played) {
    const all = cachedPlay(plays, scope, cons, play)
    return { changing: cons, played: all.played, base: undefined }
  }
  const alone = (Object.entries(cons) as [CharacterKey, number][])
    .map(([key, level]) => ({
      key,
      level,
      ...cachedPlay(plays, scope, { [key]: level }, play),
    }))
    .filter(({ same }) => same !== base.same)
  const changing = Object.fromEntries(
    alone.map(({ key, level }) => [key, level])
  ) as Cons
  if (alone.length <= 1)
    return { changing, played: alone[0]?.played, base: base.played }
  // (the ones that move a hit or the time are played together; each other one adds its buffs)
  const line = timeline(base.played)
  const moving = Object.fromEntries(
    alone
      .filter(({ played }) => !played || timeline(played) !== line)
      .map(({ key, level }) => [key, level])
  ) as Cons
  const anchor = Object.keys(moving).length
    ? cachedPlay(plays, scope, moving, play).played
    : base.played
  if (!anchor)
    return {
      changing,
      played: cachedPlay(plays, scope, changing, play).played,
      base: base.played,
    }
  const buffs = alone.filter(({ key }) => !(key in moving))
  const played = !buffs.length
    ? anchor
    : buffs.length === 1
      ? cachedPlay(plays, scope, changing, play).played
      : (overlay(
          anchor,
          buffs.map(
            ({ key, level }) =>
              cachedPlay(plays, scope, { ...moving, [key]: level }, play).played
          )
        ) ?? cachedPlay(plays, scope, changing, play).played)
  return { changing, played, base: base.played }
}

/** A hit's fields that say which buffs cover it and by how much, not when it hits */
const BUFF_FIELDS = new Set([
  'states',
  'limits',
  'statSnapshots',
  'reactionContributorStates',
  'bonusStats',
  'talentMultiplier',
])

const text = (value: unknown) => JSON.stringify(value)

/** The rotation's timeline: its hits without the buffs on them, and its times */
const timeline = (played: InventoryPlayed) =>
  text([
    Object.entries(played.attacks ?? {})
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, hits]) => [
        key,
        hits?.map((hit) =>
          Object.entries(hit).filter(([field]) => !BUFF_FIELDS.has(field))
        ),
      ]),
    played.rotationTime ?? null,
    played.exactTime ?? null,
    played.energyRotationTime ?? null,
  ])

const CONFLICT = Symbol('conflict')
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
/** A buff's own key in a list of buffs (`owner` and `path`), when every entry has one */
const buffKey = (value: unknown) =>
  isObject(value) && 'owner' in value && 'path' in value
    ? text([value['owner'], value['path']])
    : undefined

/** Both changes `a` and `b` made from `base`; CONFLICT when they change the same thing */
function merge(base: unknown, a: unknown, b: unknown): unknown {
  if (text(a) === text(base)) return b
  if (text(b) === text(base) || text(a) === text(b)) return a
  // (a hit with no buffs has no list of them)
  if (base === undefined && Array.isArray(a) && Array.isArray(b))
    return merge([], a, b)
  if (base === undefined && isObject(a) && isObject(b)) return merge({}, a, b)
  if (Array.isArray(base) && Array.isArray(a) && Array.isArray(b)) {
    const lists = [base, a, b]
    if (lists.every((list) => list.every((entry) => buffKey(entry)))) {
      const byKey = lists.map(
        (list) => new Map(list.map((entry) => [buffKey(entry), entry]))
      )
      const out: unknown[] = []
      for (const key of new Set(byKey.flatMap((map) => [...map.keys()]))) {
        const merged = merge(
          byKey[0].get(key),
          byKey[1].get(key),
          byKey[2].get(key)
        )
        if (merged === CONFLICT) return CONFLICT
        if (merged !== undefined) out.push(merged)
      }
      return out
    }
    if (a.length !== base.length || b.length !== base.length) return CONFLICT
    const out: unknown[] = []
    for (let i = 0; i < base.length; i++) {
      const merged = merge(base[i], a[i], b[i])
      if (merged === CONFLICT) return CONFLICT
      out.push(merged)
    }
    return out
  }
  if (isObject(base) && isObject(a) && isObject(b)) {
    const out: Record<string, unknown> = {}
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const merged = merge(base[key], a[key], b[key])
      if (merged === CONFLICT) return CONFLICT
      if (merged !== undefined) out[key] = merged
    }
    return out
  }
  return CONFLICT
}

/**
 * Several constellations' plays as one: each one's buffs on the base's hits, when none moves a hit
 * or the rotation's time, and no two change the same buff or the same Energy (else: undefined)
 */
function overlay(
  base: InventoryPlayed,
  plays: (InventoryPlayed | undefined)[]
): InventoryPlayed | undefined {
  const line = timeline(base)
  if (plays.some((played) => !played || timeline(played) !== line))
    return undefined
  let attacks: unknown = base.attacks
  let energy: unknown = base.energy
  for (const played of plays as InventoryPlayed[]) {
    attacks = merge(base.attacks, attacks, played.attacks)
    energy = merge(base.energy, energy, played.energy)
    if (attacks === CONFLICT || energy === CONFLICT) return undefined
  }
  return {
    ...base,
    attacks: attacks as InventoryPlayed['attacks'],
    energy: energy as InventoryPlayed['energy'],
  }
}
