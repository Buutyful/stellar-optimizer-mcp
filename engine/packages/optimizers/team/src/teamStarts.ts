import { notEmpty, objKeyMap } from '@genshin-optimizer/common/util'
import type { TeamOptMember } from '@genshin-optimizer/engine/team'
import { canWield, isWeaponExcludedFor } from '@genshin-optimizer/engine/team'
import type {
  ArtifactSlotKey,
  CharacterKey,
} from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type { OptimizeTeamRequest } from './solve'
import type {
  TeamOptEvaluation,
  TeamOptStart,
  TeamOptWarmStart,
} from './solveTypes'
import type { TeamSetup } from './teamSetup'
import type { TeamState } from './teamState'
import { beatOf, copyState, teamOptPool } from './teamState'

type StartRequest = Pick<
  OptimizeTeamRequest,
  'database' | 'teamOpt' | 'weaponFilter'
>

/**
 * A run's start: the members' own builds (`setup.state`), or the warm start that beats them most
 * (as `warmStartState` resolves it), written into `setup.state`. A tie keeps the members' own, so
 * runs stay deterministic. `setup.start` and `worn` stay the members' own.
 *
 * A warm start meets every optimized member's minimums: an earlier run's builds can miss one once
 * the inventory changed (a weapon gone), and a run that starts below a minimum gives up damage to
 * reach it, so it would end below its start. The members' own builds can miss one too (members
 * who wear nothing), which is why `worsened` alone does not rule such a start out.
 */
export function chooseTeamStart(
  setup: TeamSetup,
  worsened: (before: TeamOptEvaluation, after: TeamOptEvaluation) => boolean,
  request: StartRequest,
  warmStarts: readonly TeamOptWarmStart[]
): TeamOptStart {
  const { before, breaksSetRules, evaluateIn, order, shownIn, state } = setup
  const cold = copyState(state)
  const meetsMinimums = (evaluation: TeamOptEvaluation) =>
    order.every((m) => !evaluation.unmet[m.characterKey]?.length)
  let best:
    | {
        warm: TeamOptWarmStart
        next: TeamState
        evaluation: TeamOptEvaluation
      }
    | undefined
  for (const warm of warmStarts) {
    const next = warmStartState(setup, request, warm)
    if (!givenIn(order, cold, next).length) continue
    const evaluation = evaluateIn(next)
    if (
      !evaluation ||
      !meetsMinimums(evaluation) ||
      worsened(before, evaluation) ||
      breaksSetRules(cold, next) ||
      !(evaluation.total >= beatOf((best?.evaluation ?? before).total))
    )
      continue
    best = { warm, next, evaluation }
  }
  if (!best)
    return { kind: 'cold', value: shownIn(cold, before).total, members: {} }
  const { warm, next, evaluation } = best
  state.builds = next.builds
  state.weaponIds = next.weaponIds
  return {
    kind: 'warm',
    label: warm.label,
    value: shownIn(next, evaluation).total,
    members: Object.fromEntries(
      givenIn(order, cold, next).flatMap((key) =>
        warm.sources[key] ? [[key, warm.sources[key]]] : []
      )
    ),
  }
}

/** The optimized members whose build or weapon in `next` is not their own in `cold` */
function givenIn(order: TeamOptMember[], cold: TeamState, next: TeamState) {
  return order
    .map((m) => m.characterKey)
    .filter(
      (key) =>
        cold.weaponIds[key] !== next.weaponIds[key] ||
        allArtifactSlotKeys.some(
          (slot) => cold.builds[key]?.[slot] !== next.builds[key]?.[slot]
        )
    )
}

/**
 * `warm`'s team as a run can start from it, the members walked in `order` (the first takes a piece
 * two want). A member keeps a piece of `warm` that is still there, in its pool and not taken, else
 * its own piece for the slot when free, and its whole own build when `warm`'s breaks the set rules
 * its own keeps. It keeps a weapon of `warm` it may take that is not taken (unless weapons are
 * shared), else its own; one whose own was taken takes one given up, else every member keeps its
 * own weapon. Members the run keeps as they are keep their builds and weapons.
 */
export function warmStartState(
  setup: TeamSetup,
  { database, teamOpt, weaponFilter }: StartRequest,
  warm: TeamOptWarmStart
): TeamState {
  const { keepsSetRules, members, optConfigs, order, state, teamLocations } =
    setup
  const cold = state
  const next = copyState(cold)
  const fixed = members.filter((m) => !order.includes(m))
  const taken = new Set<string>(
    fixed
      .flatMap((m) => Object.values(cold.builds[m.characterKey] ?? {}))
      .filter(notEmpty)
  )
  const inPool = (member: TeamOptMember, id: string, slot: ArtifactSlotKey) => {
    const art = database.arts.get(id)
    const optConfig = optConfigs[member.characterKey]
    return (
      !!art &&
      art.slotKey === slot &&
      !!optConfig &&
      teamOptPool([art], member, optConfig, teamOpt, teamLocations, new Set())
        .length > 0
    )
  }
  const keeps = (key: CharacterKey, build: Partial<Build>) =>
    keepsSetRules(
      key,
      Object.values(build)
        .map((id) => (id ? database.arts.get(id) : undefined))
        .filter(notEmpty)
    )
  for (const member of order) {
    const key = member.characterKey
    const own: Partial<Build> = cold.builds[key] ?? {}
    const free = (id: string | undefined) => !!id && !taken.has(id)
    const ownFree = objKeyMap(allArtifactSlotKeys, (slot) =>
      free(own[slot]) ? own[slot] : undefined
    )
    const wanted = warm.builds[key]
    const warmBuild =
      wanted &&
      objKeyMap(allArtifactSlotKeys, (slot) => {
        const id = wanted[slot]
        return id && free(id) && inPool(member, id, slot) ? id : ownFree[slot]
      })
    const build =
      warmBuild && (keeps(key, warmBuild) || !keeps(key, own))
        ? warmBuild
        : ownFree
    next.builds[key] = build
    for (const id of Object.values(build)) if (id) taken.add(id)
  }

  const mayTake = (member: TeamOptMember, id: string) => {
    if (id === cold.weaponIds[member.characterKey]) return true
    const weapon = database.weapons.get(id)
    const allowed = weaponFilter?.[member.characterKey]
    return (
      teamOpt.optimizeWeapons &&
      !!weapon &&
      canWield(member.characterKey, weapon) &&
      !isWeaponExcludedFor(member.characterKey, weapon, teamOpt) &&
      (!allowed || allowed.has(id))
    )
  }
  const held = new Set(
    fixed.map((m) => cold.weaponIds[m.characterKey]).filter(notEmpty)
  )
  const isFree = (id: string) => !!teamOpt.shareWeapons || !held.has(id)
  const without: TeamOptMember[] = []
  for (const member of order) {
    const key = member.characterKey
    const own = cold.weaponIds[key]
    const wanted = warm.weapons[key]
    const pick = [wanted && mayTake(member, wanted) ? wanted : undefined, own]
      .filter(notEmpty)
      .find(isFree)
    if (pick) {
      next.weaponIds[key] = pick
      held.add(pick)
    } else if (own) without.push(member)
  }
  for (const member of without) {
    // (equipping a teammate's weapon gives it this one's)
    const given = order
      .map((m) => cold.weaponIds[m.characterKey])
      .find((id) => !!id && isFree(id) && mayTake(member, id))
    if (!given) {
      next.weaponIds = { ...cold.weaponIds }
      break
    }
    next.weaponIds[member.characterKey] = given
    held.add(given)
  }
  return next
}

type Build = Record<ArtifactSlotKey, string | undefined>
