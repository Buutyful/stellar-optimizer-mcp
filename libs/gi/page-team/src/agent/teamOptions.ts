import type { TeamOptMember } from '@genshin-optimizer/engine/team'
import {
  canWield,
  isDefaultTeamOptWeapon,
  isWeaponExcludedFor,
  isWeaponGloballyExcluded,
  teamOptMembers,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ArtSetExclusion,
  ICachedWeapon,
  TeamOpt,
} from '@genshin-optimizer/gi/db'
import {
  allArtifactSetExclusionKeys,
  forcedSet,
  initTeamOpt,
  isSetRule,
} from '@genshin-optimizer/gi/db'
import { setOptConfigEr } from '../TeamOptimize/TeamEnergy'
import type { Args, Command } from './common'
import {
  AgentCommandError,
  requireTeam,
  resolveCharacter,
  resolveMembers,
} from './common'
import { energyBreakdown, rotationSummary } from './energyBreakdown'
import { agentWeaponIds, resolveWeaponKey, weaponLabel } from './weapons'

export const ER_PATH = JSON.stringify(['basic', 'enerRech_'])
/** Every character's Energy Recharge: a minimum at or below it is none */
const BASE_ER = 100
/** Allowed weapons listed per member, at most */
const CHOICES_SHOWN = 12

/** The team's members in order, with their own optimizer settings */
export function teamMembers(database: ArtCharDatabase, teamId: string) {
  return (database.teams.get(teamId)?.loadoutData ?? []).flatMap((datum) => {
    const teamChar = datum && database.teamChars.get(datum.teamCharId)
    return teamChar
      ? [{ key: teamChar.key, optConfigId: teamChar.optConfigId }]
      : []
  })
}

/** The artifact sets a member may wear: one set's 4 pieces in every build, else none */
const SET_KEYS = allArtifactSetExclusionKeys.filter((key) => !isSetRule(key))

function onlySet(setKey: string): ArtSetExclusion {
  // (every other set off; the mixed-pieces limit follows: `forcedSet`)
  return Object.fromEntries(
    SET_KEYS.filter((key) => key !== setKey).map((key) => [key, [2, 4]])
  )
}

function setKeyOf(name: string) {
  const wanted = name.replace(/[^a-z0-9]/gi, '').toLowerCase()
  const key = SET_KEYS.find((key) => key.toLowerCase() === wanted)
  if (!key)
    throw new AgentCommandError(
      `requireSet: "${name}" is not an artifact set key (e.g. "HeartOfTheFurnace", "MarechausseeHunter")`
    )
  return key
}

/** A member's set rules: the one set it must wear, none, or rules set by hand on the page */
export function setRules(database: ArtCharDatabase, optConfigId: string) {
  const exclusion = database.optConfigs.get(optConfigId)?.artSetExclusion ?? {}
  const only = forcedSet(exclusion)
  if (only) return `4pc ${only}`
  return Object.values(exclusion).some((counts) => counts?.length)
    ? 'set by hand on the page'
    : 'any sets'
}

type WeaponSettings = Pick<
  TeamOpt,
  'excludedWeapons' | 'includedWeapons' | 'excludedWeaponMembers'
>

/** The weapons a member wields that it may be given (its type, not left out for it) */
function allowedWeapons(
  database: ArtCharDatabase,
  key: CharacterKey,
  settings: WeaponSettings
) {
  return database.weapons.values.filter(
    (weapon) =>
      canWield(key, weapon) && !isWeaponExcludedFor(key, weapon, settings)
  )
}

/** What weapon a member may end up with, as the run will see it */
export function weaponChoice(
  database: ArtCharDatabase,
  teamOpt: TeamOpt,
  member: TeamOptMember,
  hypothetical = agentWeaponIds(database)
) {
  if (member.isTc) return 'its TC build’s weapon (kept)'
  const current = database.weapons.get(member.weaponId)
  const own = current ? weaponLabel(current) : 'none'
  if (teamOpt.keep.includes(member.characterKey))
    return `its own (${own}): its build is kept`
  if (!teamOpt.optimizeWeapons)
    return `its own (${own}): optimizeWeapons is off`
  const allowed = allowedWeapons(database, member.characterKey, teamOpt)
  if (!allowed.length)
    return `its own (${own}): no other weapon is allowed for it`
  if (allowed.length === 1 && allowed[0].id === member.weaponId)
    return `its own only (${own})`
  const label = (weapon: ICachedWeapon) =>
    `${weaponLabel(weapon)} [${weapon.id}]${weapon.location ? ` on ${weapon.location}` : ''}${hypothetical.has(weapon.id) ? ' (hypothetical)' : ''}`
  return {
    allowed: allowed.length,
    own,
    ownAllowed: allowed.some((weapon) => weapon.id === member.weaponId),
    choices: allowed.slice(0, CHOICES_SHOWN).map(label),
    ...(allowed.length > CHOICES_SHOWN
      ? { more: allowed.length - CHOICES_SHOWN }
      : {}),
  }
}

/** Each member's own minimum Energy Recharge (percent), as Manual energy uses it */
export function manualMinimums(database: ArtCharDatabase, teamId: string) {
  return Object.fromEntries(
    teamMembers(database, teamId).map(({ key, optConfigId }) => [
      key,
      database.optConfigs
        .get(optConfigId)
        ?.statFilters[ER_PATH]?.find((f) => !f.disabled)?.value ?? BASE_ER,
    ])
  ) as Partial<Record<CharacterKey, number>>
}

export function optionsSummary(database: ArtCharDatabase, teamId: string) {
  const teamOpt = database.teams.get(teamId)?.teamOpt ?? initTeamOpt()
  const members = teamMembers(database, teamId)
  const optMembers = teamOptMembers(database, teamId)
  const manual = teamOpt.energySource === 'manual'
  const hypothetical = agentWeaponIds(database)
  return {
    teamId,
    members: members.map((m) => m.key),
    optimize: members
      .map((m) => m.key)
      .filter((key) => !teamOpt.keep.includes(key)),
    kept: teamOpt.keep,
    search: teamOpt.fullSearch ? 'full' : 'quick',
    optimizeWeapons: teamOpt.optimizeWeapons,
    weapons: Object.fromEntries(
      optMembers.map((member) => [
        member.characterKey,
        weaponChoice(database, teamOpt, member, hypothetical),
      ])
    ),
    useOtherCharacters: teamOpt.useOtherChars,
    minArtifactLevel: teamOpt.levelLow,
    energy: manual ? 'manual' : 'auto',
    minEnergyRecharge: manual
      ? manualMinimums(database, teamId)
      : 'worked out from the rotation for the weapons each build holds (energyBreakdown: with the weapons held now)',
    sets: Object.fromEntries(
      members.map(({ key, optConfigId }) => [
        key,
        setRules(database, optConfigId),
      ])
    ),
    rotation: rotationSummary(database, teamId, teamOpt),
    energyBreakdown: energyBreakdown(database, teamId, teamOpt),
  }
}

function readBoolean(args: Args, name: string): boolean | undefined {
  const value = args[name]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean')
    throw new AgentCommandError(`${name}: expected true or false`)
  return value
}

type WeaponRule = 'own' | 'any' | { only: string[] } | { exclude: string[] }

const WEAPON_RULE_HELP =
  '"own" (keep its weapon), "any" (every weapon allowed for the team), {"exclude": [...]} (those but the ones named) or {"only": [...]} (only the ones named, even one the team leaves out), with weapon ids from list_weapons or weapon keys (every copy)'

function readWeaponRule(name: string, value: unknown): WeaponRule {
  if (value === 'own' || value === 'any') return value
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
    const kind = entries[0]?.[0]
    const list: unknown = entries[0]?.[1]
    if (
      entries.length === 1 &&
      (kind === 'only' || kind === 'exclude') &&
      Array.isArray(list) &&
      list.every((ref) => typeof ref === 'string')
    )
      return kind === 'only'
        ? { only: list as string[] }
        : { exclude: list as string[] }
  }
  throw new AgentCommandError(`memberWeapons.${name}: ${WEAPON_RULE_HELP}`)
}

/** Weapons named by id, or by key (every copy) */
function weaponMatcher(database: ArtCharDatabase, refs: string[]) {
  const ids = new Set<string>()
  const keys = new Set<string>()
  for (const ref of refs) {
    if (database.weapons.get(ref)) ids.add(ref)
    else keys.add(resolveWeaponKey(ref))
  }
  return (weapon: ICachedWeapon) => ids.has(weapon.id) || keys.has(weapon.key)
}

/**
 * Sets which weapons of its type a member may be given, in the team's weapon chooser settings
 * (`excludedWeaponMembers`, per weapon the members left out). A weapon the chooser leaves out for
 * the whole team (unticked, or below 4★/Lv. 70) that the rule names for a member (its own, or
 * one of "only") is ticked for that member only: the other wielders keep it left out.
 */
function applyWeaponRule(
  database: ArtCharDatabase,
  settings: WeaponSettings,
  member: TeamOptMember,
  team: TeamOptMember[],
  rule: WeaponRule
) {
  const key = member.characterKey
  if (member.isTc)
    throw new AgentCommandError(
      `${key} plays a TC build: its weapon is kept as it is`
    )
  const weapons = database.weapons.values.filter((weapon) =>
    canWield(key, weapon)
  )
  let allowed: (weapon: ICachedWeapon) => boolean
  if (rule === 'own') allowed = (weapon) => weapon.id === member.weaponId
  else if (rule === 'any') allowed = () => true
  else {
    const named = weaponMatcher(
      database,
      'only' in rule ? rule.only : rule.exclude
    )
    allowed = 'only' in rule ? named : (weapon) => !named(weapon)
    if ('only' in rule && !weapons.some(named))
      throw new AgentCommandError(
        `memberWeapons.${key}: none of ${rule.only.join(', ')} is a weapon ${key} can wield in the inventory (add_weapon adds a hypothetical one)`
      )
  }
  // (only a weapon the rule names, its own or one of "only", is ticked when the chooser leaves it
  // out for the team: "any" and "exclude" are the team's allowed weapons, all or but some)
  const names = rule === 'own' || (typeof rule === 'object' && 'only' in rule)
  const leftOut = { ...settings.excludedWeaponMembers }
  for (const weapon of weapons) {
    const members = new Set(leftOut[weapon.id] ?? [])
    if (allowed(weapon)) {
      members.delete(key)
      if (names && isWeaponGloballyExcluded(weapon, settings)) {
        settings.excludedWeapons = settings.excludedWeapons.filter(
          (id) => id !== weapon.id
        )
        if (!isDefaultTeamOptWeapon(weapon))
          settings.includedWeapons = [
            ...new Set([...(settings.includedWeapons ?? []), weapon.id]),
          ]
        for (const other of team)
          if (
            other.characterKey !== key &&
            canWield(other.characterKey, weapon)
          )
            members.add(other.characterKey)
      }
    } else members.add(key)
    if (members.size) leftOut[weapon.id] = [...members]
    else delete leftOut[weapon.id]
  }
  settings.excludedWeaponMembers = leftOut
}

/** Reads the team's Optimize gear settings, and changes those given */
export const teamOptions: Command = ({ database }, args) => {
  const teamId = requireTeam(database, args)
  const members = teamMembers(database, teamId)
  const keys = members.map((m) => m.key)
  const notMember = (key: CharacterKey) => {
    if (!keys.includes(key))
      throw new AgentCommandError(`${key} is not in this team`)
  }
  const current = database.teams.get(teamId)?.teamOpt ?? initTeamOpt()
  const patch: Partial<TeamOpt> = {}
  if (args['optimize'] !== undefined) {
    const optimize = resolveMembers(args['optimize'])
    optimize.forEach(notMember)
    patch.keep = keys.filter((key) => !optimize.includes(key))
  }
  const optimizeWeapons = readBoolean(args, 'optimizeWeapons')
  if (optimizeWeapons !== undefined) patch.optimizeWeapons = optimizeWeapons
  const useOtherChars = readBoolean(args, 'useOtherCharacters')
  if (useOtherChars !== undefined) patch.useOtherChars = useOtherChars
  const minLevel = args['minArtifactLevel']
  if (minLevel !== undefined) {
    if (
      typeof minLevel !== 'number' ||
      !Number.isInteger(minLevel) ||
      minLevel < 0 ||
      minLevel > 20
    )
      throw new AgentCommandError(
        'minArtifactLevel: a whole number from 0 to 20 (16 lets in 4★ pieces at their maximum level)'
      )
    patch.levelLow = minLevel
    patch.levelHigh = Math.max(current.levelHigh, minLevel)
  }
  const search = args['search']
  if (search !== undefined) {
    if (search !== 'quick' && search !== 'full')
      throw new AgentCommandError('search: "quick" or "full"')
    patch.fullSearch = search === 'full'
  }
  const memberWeapons = args['memberWeapons']
  if (memberWeapons !== undefined) {
    if (typeof memberWeapons !== 'object' || memberWeapons === null)
      throw new AgentCommandError(
        `memberWeapons: an object of member to ${WEAPON_RULE_HELP}`
      )
    const team = teamOptMembers(database, teamId)
    const settings: WeaponSettings = {
      excludedWeapons: [...current.excludedWeapons],
      includedWeapons: current.includedWeapons && [...current.includedWeapons],
      excludedWeaponMembers: current.excludedWeaponMembers && {
        ...current.excludedWeaponMembers,
      },
    }
    for (const [name, value] of Object.entries(memberWeapons)) {
      const key = resolveCharacter(name)
      notMember(key)
      const member = team.find((m) => m.characterKey === key)
      if (!member) throw new AgentCommandError(`${key} is not in this team`)
      applyWeaponRule(
        database,
        settings,
        member,
        team,
        readWeaponRule(name, value)
      )
    }
    patch.excludedWeapons = settings.excludedWeapons
    patch.includedWeapons = settings.includedWeapons?.length
      ? settings.includedWeapons
      : undefined
    patch.excludedWeaponMembers =
      settings.excludedWeaponMembers &&
      Object.keys(settings.excludedWeaponMembers).length
        ? settings.excludedWeaponMembers
        : undefined
  }
  const energy = args['energy']
  if (energy !== undefined && energy !== 'auto' && energy !== 'manual')
    throw new AgentCommandError('energy: "auto" or "manual"')
  const minimums = args['minEnergyRecharge']
  let erUpdates: [string, number | undefined][] = []
  if (minimums !== undefined) {
    if (typeof minimums !== 'object' || minimums === null)
      throw new AgentCommandError(
        'minEnergyRecharge: an object of member to percent, e.g. {"Mitya": 160}'
      )
    if (energy === 'auto')
      throw new AgentCommandError(
        'minEnergyRecharge needs energy "manual" (auto works the minimums out itself)'
      )
    erUpdates = Object.entries(minimums).map(([name, value]) => {
      const key = resolveCharacter(name)
      notMember(key)
      if (typeof value !== 'number' || !(value >= 0 && value <= 1000))
        throw new AgentCommandError(
          `minEnergyRecharge.${name}: a percent such as 160`
        )
      const { optConfigId } = members.find((m) => m.key === key)!
      return [optConfigId, value > BASE_ER ? value : undefined]
    })
    patch.energySource = 'manual'
  }
  if (energy !== undefined)
    patch.energySource = energy === 'auto' ? 'calculator' : 'manual'
  const required = args['requireSet']
  if (
    required !== undefined &&
    (typeof required !== 'object' || required === null)
  )
    throw new AgentCommandError(
      'requireSet: an object of member to set key or null, e.g. {"Danica": "HeartOfTheFurnace"}'
    )
  const setUpdates = Object.entries(required ?? {}).map(([name, value]) => {
    const key = resolveCharacter(name)
    notMember(key)
    if (value !== null && typeof value !== 'string')
      throw new AgentCommandError(
        `requireSet.${name}: a set key, or null to allow any sets`
      )
    const { optConfigId } = members.find((m) => m.key === key)!
    return [
      optConfigId,
      value === null ? {} : onlySet(setKeyOf(value)),
    ] as const
  })
  for (const [optConfigId, value] of erUpdates)
    setOptConfigEr(database, optConfigId, value)
  for (const [optConfigId, artSetExclusion] of setUpdates)
    database.optConfigs.set(optConfigId, { artSetExclusion })
  if (Object.keys(patch).length) {
    const next: TeamOpt = { ...current, ...patch }
    // (absent, not undefined, as the page leaves them)
    for (const name of [
      'fullSearch',
      'includedWeapons',
      'excludedWeaponMembers',
    ] as const)
      if (!next[name]) delete next[name]
    database.teams.set(teamId, { teamOpt: next })
  }
  return optionsSummary(database, teamId)
}
