import { notEmpty, objKeyMap } from '@genshin-optimizer/common/util'
import type {
  BonusStats,
  RunAttackState,
  TeamOptMember,
} from '@genshin-optimizer/engine/team'
import {
  canWield,
  hasEnergyRequirement,
  isErFilter,
  isWeaponExcludedFor,
  teamEnergyNeeds,
  teamOptUntickedWeapons,
  teamOptWeaponCandidates,
} from '@genshin-optimizer/engine/team'
import type {
  ArtifactSetKey,
  ArtifactSlotKey,
  CharacterKey,
  GenderKey,
} from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ICachedArtifact,
  ICachedWeapon,
  TeamOpt,
} from '@genshin-optimizer/gi/db'
import { optimizerGpuSupported, yieldTask } from '@genshin-optimizer/gi/solver'
import { constant, dynRead, greaterEq, sum } from '@genshin-optimizer/gi/wr'
import { teamOptArtValues } from './evaluate'
import { yieldBetweenSteps } from './pageTurns'
import { quickPool, seedBuild } from './prefilter'
import {
  allowedSetCounts,
  meetsSetRules,
  wearablePairs,
  wearableSets,
} from './setRules'
import type {
  TeamOptAlternative,
  TeamOptBuilds,
  TeamOptGearComparison,
  TeamOptMemberOptions,
  TeamOptOption,
  TeamOptPick,
  TeamOptPickView,
  TeamOptResult,
  TeamOptSession,
  TeamOptSetChoice,
  TeamOptSetPair,
  TeamOptSetRanker,
  TeamOptShortfall,
  TeamOptSolveInput,
  TeamOptSolver,
  TeamOptStep,
} from './solveTypes'
import {
  TeamOptCancelled,
  TeamOptRequirementsUnmet,
  TeamOptSetRulesUnmet,
  teamOptSetKey,
} from './solveTypes'
import type { Problem } from './teamSetup'
import { createTeamSetup } from './teamSetup'
import type { TeamState } from './teamState'
import {
  beatOf,
  buildsOf,
  bySlot,
  copyState,
  MIN_GAIN,
  teamOptPool,
} from './teamState'
import { createTeamSteps } from './teamSteps'

/**
 * A member's weapons solved at once, on the GPU: each solve mostly waits (its worker preparing the
 * problem, the browser compiling its shader), so the next ones overlap that instead of queuing
 */
const PARALLEL_SOLVES = 3

/**
 * Quick searches a member's weapon in full when a climb with it from the member's build (one slot
 * changed at a time) reaches within this share of the best weapon's climb, or ranks among the
 * first `SCREEN_KEEP`; only for pools of at least this many builds (smaller searches are quick as
 * they are)
 */
const SCREEN_SHARE = 0.05

const SCREEN_KEEP = 3

/** Rank this many distinct mixed pairs without searching every pair separately. */
const MIXED_SET_RANKS = 3

export const teamOptScreen = { fromBuilds: 1e8, fromBuildsCpu: 1e5 }

export interface OptimizeTeamRequest {
  database: ArtCharDatabase
  teamId: string
  gender: GenderKey
  teamOpt: TeamOpt
  solve: TeamOptSolver
  onStep?: (step: TeamOptStep) => void | Promise<void>
  isCancelled?: () => boolean
  maxRounds?: number
  /** Limit concurrent GPU searches for different weapons. */
  parallelWeaponSolves?: number
  /** Team builds to find (the best, and `builds` − 1 alternatives) */
  builds?: number
  /**
   * States every attack gets in this run (not saved with the rotation): e.g. Wolf's Gravestone's
   * passive at its uptime against the team's enemy
   */
  attackStates?: readonly RunAttackState[]
  /**
   * Bonus stats per member added only while builds are ranked (the fight's state buffs averaged
   * over it, `fightBuffShare`): the damage the result shows is without them
   */
  rankingBonusStats?: Partial<Record<CharacterKey, BonusStats>>
  /**
   * Given the result as soon as it is found: each optimized member's other builds (`options`)
   * are then searched, and given to `onOptions` one member at a time, before the promise resolves
   */
  onResult?: (result: TeamOptResult) => void
  onOptions?: (
    characterKey: CharacterKey,
    options: TeamOptMemberOptions
  ) => void
  onSetOptions?: (
    characterKey: CharacterKey,
    options: TeamOptMemberOptions
  ) => void
  skipRankings?: boolean
  onGearComparisons?: (comparisons: TeamOptGearComparison[]) => void
  /** Given the team found, to try other equipment on (`TeamOptSession`) */
  onSession?: (session: TeamOptSession) => void
  /** Start from these builds and weapons (a saved result's: with `maxRounds` 0, its session) */
  from?: Pick<TeamOptResult, 'builds' | 'weapons'> &
    Partial<Pick<TeamOptResult, 'optimized'>>
  /** Skip provisional piece-taking in round 1 (faster when warm-starting from already-optimal builds) */
  skipProvisional?: boolean
  /** Max pairwise piece-exchange passes after member rounds (defaults to 2; 0 skips exchanges) */
  maxExchanges?: number
  /** Restrict candidate weapon IDs considered per member (current weapon is always allowed) */
  weaponFilter?: Partial<Record<CharacterKey, ReadonlySet<string>>>
  rotationForWeapons?: (
    weapons: Partial<Record<CharacterKey, ICachedWeapon>>
  ) => { attacks: TeamOpt['attacks']; rotationTime?: number } | undefined
  rotationKey?: string
}

export async function optimizeTeam({
  database,
  teamId,
  gender,
  teamOpt,
  solve: solveRaw,
  onStep,
  isCancelled = () => false,
  maxRounds = 4,
  parallelWeaponSolves = PARALLEL_SOLVES,
  builds = 1,
  attackStates,
  rankingBonusStats,
  onResult,
  onOptions,
  onSetOptions,
  onGearComparisons,
  skipRankings,
  onSession,
  from,
  skipProvisional,
  maxExchanges = 2,
  weaponFilter,
  rotationForWeapons,
  rotationKey,
}: OptimizeTeamRequest): Promise<TeamOptResult | undefined> {
  const setup = createTeamSetup({
    attackStates,
    database,
    from,
    gender,
    maxRounds,
    rankingBonusStats,
    rotationForWeapons,
    rotationKey,
    solve: solveRaw,
    teamId,
    teamOpt,
  })
  if (!setup) return undefined
  const {
    allArts,
    artsIn,
    before,
    breaksSetRules,
    currentIn,
    evaluateIn,
    keepsSetRules,
    mainStatAssumptionLevel,
    members,
    optConfigs,
    order,
    problemIn,
    shownIn,
    solve,
    start,
    statFilters,
    state,
    teamLocations,
    weaponsIn,
  } = setup
  const steps = createTeamSteps(setup, {
    database,
    gender,
    isCancelled,
    maxRounds,
    onStep,
    teamId,
    teamOpt,
  })
  const {
    assign,
    belowMinimumsIn,
    ceilingsIn,
    erMayDrop,
    estimateIn,
    exchangeIn,
    isFull,
    mayUse,
    minimumNotes,
    minimumsIn,
    noteMinimums,
    outsideSetRules,
    prefilterProblem,
    reoptimizeIn,
    repairIn,
    worsened,
  } = steps

  let rounds = 0
  let exchanges = 0
  /**
   * In the first round, the members not optimized yet hold their builds and weapons only
   * provisionally (`provisional`): the bigger damage dealers before them may take any of those.
   * Without it, every member keeps what it has until its turn, and each step only adds damage.
   */
  let provisional = !skipProvisional
  const runRounds = async () => {
    const optimizedOnce = new Set<CharacterKey>()
    let repairRoundTried = false
    for (let round = 1; round <= maxRounds && order.length; round++) {
      rounds = round
      let changed = false
      // When a member still misses a requirement after everyone has had a turn, run the repair
      // round lowest-DPS first so supports take energy weapons before the main carry does.
      const repairing = round > 1 && belowMinimumsIn(state).length > 0
      const roundOrder = repairing ? [...order].reverse() : order
      for (const [i, member] of roundOrder.entries()) {
        const { characterKey } = member
        const step: TeamOptStep = {
          round,
          maxRounds,
          step: i + 1,
          steps: order.length,
          characterKey,
        }
        if (isCancelled()) throw new TeamOptCancelled()
        // (the caller may let the page show the step before the work starts)
        await onStep?.(step)
        if (isCancelled()) throw new TeamOptCancelled()
        const optConfig = optConfigs[characterKey]
        if (!optConfig) continue
        // In the first round, the members not optimized yet only hold their current builds (and
        // weapons) provisionally: the bigger damage dealers before them may take any of those
        // (they are optimized right after, with what is left). Afterwards, everything is kept
        // until its member's turn.
        const settled = members.filter(
          (m) =>
            m.characterKey !== characterKey &&
            (round > 1 || !provisional || !order.slice(i).includes(m))
        )
        const taken = new Set(
          settled
            .flatMap((m) => Object.values(state.builds[m.characterKey] ?? {}))
            .filter(notEmpty)
        )
        const arts = teamOptPool(
          allArts,
          member,
          optConfig,
          teamOpt,
          teamLocations,
          taken
        )
        const currentWeaponId = state.weaponIds[characterKey] ?? member.weaponId
        const currentWeapon = database.weapons.get(currentWeaponId)
        const allowedWeapons = weaponFilter?.[characterKey]
        const rawWeapons = teamOpt.optimizeWeapons
          ? teamOptWeaponCandidates(
              database,
              member,
              currentWeaponId,
              teamOpt,
              teamLocations,
              new Set(
                settled
                  .map((m) => state.weaponIds[m.characterKey])
                  .filter(notEmpty)
              )
            )
          : []
        const weaponChoices = allowedWeapons
          ? rawWeapons.filter(
              (w) => w.id === currentWeaponId || allowedWeapons.has(w.id)
            )
          : rawWeapons
        if (!weaponChoices.length && currentWeapon)
          weaponChoices.push(currentWeapon)
        // A build with an empty slot (a piece went to a member optimized before) takes any full one
        const full = isFull(state, characterKey)
        // what the team's energy weapons lower each member's Energy Recharge requirement by, now
        const need = teamEnergyNeeds(statFilters, weaponsIn(state), teamOpt)
        let unmetNow: ReadonlySet<CharacterKey> | undefined
        const unmetBefore = () =>
          (unmetNow ??= new Set(
            Object.entries(evaluateIn(state)?.unmet ?? {})
              .filter(([, unmet]) => unmet?.length)
              .map(([key]) => key as CharacterKey)
          ))
        /** What a new build must beat: the current one, then the best found so far */
        let floor = Number.NEGATIVE_INFINITY
        let bestRepairCount = 0
        let best:
          | {
              value: number
              artifactIds?: string[]
              weaponId: string
              /** The team once the members its energy weapon affects are re-optimized */
              next?: TeamState
            }
          | undefined
        // Every candidate weapon's problem, compiled once (cheap next to a solve), and what the
        // member's current build is worth with it, when that team is one it can have as it is (its
        // own and the others' requirements met). The best of those is a floor for every weapon's
        // solve, so each solve only looks above the best team known; a weapon change alone is a
        // result too. The strongest weapons go first; on a tie the current one stays.
        const candidates: {
          weapon: ICachedWeapon
          problem: ReturnType<typeof problemIn>
          current: number | undefined
          /** Its minimums are within reach of these pieces (else there is nothing to search) */
          reachable: boolean
        }[] = []
        const notes = new Map<string, TeamOptShortfall>()
        const hasMemberFilters = Object.values(
          statFilters[characterKey] ?? {}
        ).some((list) => list?.some((f) => !f.disabled))
        const ownArts = artsIn(state, characterKey)
        const fastCeilPool = ownArts.some((a) => !arts.includes(a))
          ? [...arts, ...ownArts]
          : arts
        for (const weapon of weaponChoices) {
          // (one problem at a time: several in a row froze a phone for a second)
          await yieldBetweenSteps()
          // Fast-reject weapons that cannot reach the member's minimums (e.g. ER) without
          // compiling the full multi-hundred-attack damage objective.
          if (hasMemberFilters && weaponChoices.length > 1) {
            const mins = minimumsIn(state, characterKey, weapon)
            const fastCeil = ceilingsIn(mins, fastCeilPool)
            if (!fastCeil.reachable) {
              noteMinimums(notes, mins, fastCeil.most)
              candidates.push({
                weapon,
                problem: undefined,
                current: undefined,
                reachable: false,
              })
              continue
            }
          }
          const problem = problemIn(state, characterKey, weapon)
          let current: number | undefined
          if (problem && full) {
            const own = currentIn(state, characterKey, problem)
            if (
              own.ok &&
              ![...problem.unmetOthers].some((key) => !unmetBefore().has(key))
            )
              current = own.value
          }
          const ceilings = problem && ceilingsIn(problem.constraints, arts)
          if (problem && ceilings)
            noteMinimums(notes, problem.constraints, ceilings.most)
          candidates.push({
            weapon,
            problem,
            current,
            reachable: !!ceilings?.reachable,
          })
        }
        minimumNotes.set(characterKey, notes)
        const currentOf = (c: (typeof candidates)[number]) =>
          c.current ?? Number.NEGATIVE_INFINITY
        candidates.sort(
          (a, b) =>
            currentOf(b) - currentOf(a) ||
            Number(b.weapon.id === currentWeaponId) -
              Number(a.weapon.id === currentWeaponId)
        )
        const ownValue = candidates.find(
          (c) => c.weapon.id === currentWeaponId
        )?.current
        const top = candidates[0]
        if (top?.current !== undefined) {
          floor = top.current
          // another weapon with the same build: worth it only for a real gain over keeping its own
          if (
            top.weapon.id !== currentWeaponId &&
            (ownValue === undefined || top.current >= beatOf(ownValue))
          )
            best = { value: top.current, weaponId: top.weapon.id }
        }
        /**
         * A candidate weapon's place in the loop: none (it breaks a requirement), solved with the
         * members whose Energy Recharge requirement it changes (`affected`), or solved on its own
         */
        const plan = (c: (typeof candidates)[number]) => {
          const { weapon, problem } = c
          if (!problem || !c.reachable) return undefined
          // The other members whose Energy Recharge requirement this weapon changes (it is an
          // energy weapon, or it replaces one)
          const needWith = teamEnergyNeeds(
            statFilters,
            weaponsIn(state, characterKey, weapon),
            teamOpt
          )
          const changes = members.filter(
            (m) =>
              !m.isTc &&
              m.characterKey !== characterKey &&
              needWith[m.characterKey] !== need[m.characterKey]
          )
          // a kept member's build stays as it is: the weapon must not break its requirement
          if (
            changes.some(
              (m) =>
                !order.includes(m) &&
                problem.unmetOthers.has(m.characterKey) &&
                !unmetBefore().has(m.characterKey)
            )
          )
            return undefined
          const affected = order.filter((m) => changes.includes(m))
          // a weapon that leaves another member's requirement unmet (one it met) is not one, unless
          // that member is re-optimized with it below (the energy it gives changes the requirement)
          if (
            [...problem.unmetOthers].some(
              (key) =>
                !unmetBefore().has(key) &&
                !affected.some((m) => m.characterKey === key)
            )
          )
            return undefined
          return { problem, needWith, affected }
        }
        const plans = candidates.map(plan)
        /** Whether a weapon only raises teammates' Energy Recharge requirements */
        const raisesOthers = ({
          affected,
          needWith,
        }: NonNullable<(typeof plans)[number]>) =>
          affected.length > 0 &&
          !affected.some(
            (m) => (needWith[m.characterKey] ?? 0) < (need[m.characterKey] ?? 0)
          )
        // Quick: only the weapons worth it are searched in full (`SCREEN_SHARE`); an energy weapon
        // counts what the teammates whose requirement it lowers gain too
        if (
          !teamOpt.fullSearch &&
          plans.filter(notEmpty).length > SCREEN_KEEP &&
          buildsOf(arts) >=
            (optimizerGpuSupported()
              ? teamOptScreen.fromBuilds
              : teamOptScreen.fromBuildsCpu)
        ) {
          // (a good build found fast for the first weapon: the climbs start from it too, as the
          // member's own build may be far from its best)
          const first = plans.find(notEmpty)
          const seed =
            first &&
            (await seedBuild(
              prefilterProblem(characterKey, arts, first.problem)
            ))
          const starts = seed
            ? [
                allArtifactSlotKeys.map((slotKey) =>
                  seed.arts.find((art) => art.slotKey === slotKey)
                ),
              ]
            : []
          const estimates: number[] = []
          for (const [w, p] of plans.entries()) {
            if (!p) continue
            if (isCancelled()) throw new TeamOptCancelled()
            await yieldBetweenSteps()
            const lowered = p.affected.filter(
              (m) =>
                (p.needWith[m.characterKey] ?? 0) < (need[m.characterKey] ?? 0)
            )
            estimates[w] = await estimateIn(
              state,
              member,
              candidates[w].weapon,
              p.problem,
              arts,
              lowered,
              starts
            )
          }
          const ranked = (raising: boolean) =>
            plans
              .flatMap((p, w) =>
                p &&
                Number.isFinite(estimates[w]) &&
                raisesOthers(p) === raising
                  ? [w]
                  : []
              )
              .sort((a, b) => estimates[b] - estimates[a])
          const below = (w: number, top: number) =>
            estimates[w] < top - Math.abs(top) * SCREEN_SHARE
          const drop = (w: number) => {
            plans[w] = undefined
          }
          const comparable = ranked(false)
          const top = comparable.length ? estimates[comparable[0]] : Number.NaN
          for (const [rank, w] of comparable.entries())
            if (
              rank >= SCREEN_KEEP &&
              candidates[w].weapon.id !== currentWeaponId &&
              !plans[w]?.affected.some(
                ({ characterKey: key }) =>
                  unmetBefore().has(key) &&
                  (plans[w]?.needWith[key] ?? 0) < (need[key] ?? 0)
              ) &&
              below(w, top)
            )
              drop(w)
          // (one that raises teammates' requirements counts them as met: held to the others' best
          // too, and ranked among its kind)
          const raising = ranked(true)
          const topRaising = raising.length ? estimates[raising[0]] : Number.NaN
          for (const [rank, w] of raising.entries())
            if (below(w, top) || (rank >= SCREEN_KEEP && below(w, topRaising)))
              drop(w)
        }
        // only a build that beats the floor is of interest: it also prunes the search
        const inputFor = (
          { objective, constraints }: Problem,
          beat: number
        ): TeamOptSolveInput => ({
          characterKey,
          arts,
          objective,
          constraints: Number.isFinite(beat)
            ? [...constraints, { value: objective, min: beat }]
            : constraints,
          exclusion: optConfig.artSetExclusion,
          mainStatAssumptionLevel,
        })
        // The next weapons solved on their own start early, above the floor known then: a floor
        // only prunes, so each finds what it would have found later, and is then held to the
        // floor reached by its turn (as when solved one after another). Scan past screened-out
        // weapons so Quick mode actually keeps `parallel` solves overlapped.
        const parallel = optimizerGpuSupported() ? parallelWeaponSolves : 1
        const early = new Map<number, ReturnType<TeamOptSolver>>()
        const startEarly = (from: number) => {
          for (
            let j = from + 1;
            j < candidates.length && early.size < parallel - 1;
            j++
          ) {
            const p = plans[j]
            if (!p || p.affected.length || early.has(j)) continue
            const solving = solve(inputFor(p.problem, beatOf(floor)))
            // (a run cancelled meanwhile stops it: nobody waits for it then)
            solving.catch(() => {})
            early.set(j, solving)
          }
        }
        // (progress counts the weapons searched)
        const searched = plans.filter(notEmpty).length
        let searching = 0
        for (const [w, { weapon }] of candidates.entries()) {
          if (isCancelled()) throw new TeamOptCancelled()
          const p = plans[w]
          if (!p) continue
          searching++
          const weaponStep: TeamOptStep =
            searched > 1
              ? { ...step, weapon: searching, weapons: searched }
              : step
          if (searched > 1) await onStep?.(weaponStep)
          const { problem, needWith, affected } = p
          const beat = beatOf(floor)
          const input = inputFor(problem, beat)
          if (affected.length) {
            // What the weapon is worth to the team is known once the members whose requirement it
            // changes are re-optimized with it, along with this one (in order, each taking what it
            // needs first). When they only lose, this member must first beat the floor on its own.
            const gains = affected.some(
              (m) =>
                (needWith[m.characterKey] ?? 0) < (need[m.characterKey] ?? 0)
            )
            if (!gains && Number.isFinite(beat) && !(await solve(input)))
              continue
            if (isCancelled()) throw new TeamOptCancelled()
            const next = copyState(state)
            assign(next, member, undefined, weapon.id)
            const reoptimized = await reoptimizeIn(
              next,
              order.filter((m) => m === member || affected.includes(m)),
              round === 1 && provisional
                ? order.slice(i + 1).filter((m) => !affected.includes(m))
                : [],
              unmetBefore(),
              (other) =>
                onStep?.(
                  other === member
                    ? weaponStep
                    : { ...weaponStep, energyFor: other.characterKey }
                )
            )
            const evaluation = reoptimized && evaluateIn(reoptimized)
            if (
              !evaluation ||
              members.some(
                (m) =>
                  evaluation.unmet[m.characterKey]?.length &&
                  !unmetBefore().has(m.characterKey)
              )
            )
              continue
            // An energy weapon can make a teammate's build viable even when the
            // team deals less damage. Keep that repair ahead of damage gains,
            // but only for teammates that already had a turn to meet their own
            // requirements (so an unoptimized starting build never forces the
            // main carry onto an energy weapon in round 1).
            const repaired = order.filter(
              (m) =>
                m !== member &&
                optimizedOnce.has(m.characterKey) &&
                unmetBefore().has(m.characterKey) &&
                !evaluation.unmet[m.characterKey]?.length
            ).length
            if (repaired && breaksSetRules(state, next)) continue
            if (
              (repaired === bestRepairCount && evaluation.total >= beat) ||
              repaired > bestRepairCount
            ) {
              bestRepairCount = repaired
              best = { value: evaluation.total, weaponId: weapon.id, next }
              floor = evaluation.total
            }
            continue
          }
          if (bestRepairCount) continue
          startEarly(w)
          const result = await (early.get(w) ?? solve(input))
          early.delete(w)
          if (isCancelled()) throw new TeamOptCancelled()
          if (result && result.value >= beat) {
            best = { ...result, weaponId: weapon.id }
            floor = Math.max(floor, result.value)
          }
        }
        // (no build reaches its minimums, whatever the weapon: it keeps what it has; a repair may
        // free the pieces that do, else the run stops below them)
        if (best) {
          if (best.next) {
            state.builds = best.next.builds
            state.weaponIds = best.next.weaponIds
          } else assign(state, member, best.artifactIds, best.weaponId)
          changed = true
        }
        optimizedOnce.add(characterKey)
      }
      // a member left outside its set rules takes the pieces it needs from the others
      if (order.length > 1 && (await repairIn(state, round))) changed = true
      // once the members' own steps settle: the exchanges between members (up to maxExchanges)
      if (!changed && exchanges < maxExchanges && order.length > 1) {
        exchanges++
        changed = await exchangeIn(state, round)
      }
      if (!changed) {
        if (belowMinimumsIn(state).length && !repairRoundTried) {
          repairRoundTried = true
          continue
        }
        break
      }
    }
  }
  // Minimums come first. An Energy Recharge minimum no build can reach, whatever the weapon (every
  // stat at its best in each slot, among every piece the member may use), stops the run before any
  // search, unless the team's energy weapons may lower it (the ER calculator's, or a weapon's Energy
  // for the member): the run sees those.
  const outOfReach: Partial<Record<CharacterKey, TeamOptShortfall[]>> = {}
  for (const member of order) {
    const { characterKey } = member
    const optConfig = optConfigs[characterKey]
    if (
      !optConfig ||
      erMayDrop(characterKey) ||
      !hasEnergyRequirement(statFilters[characterKey])
    )
      continue
    const pool = teamOptPool(
      allArts,
      member,
      optConfig,
      teamOpt,
      teamLocations,
      new Set()
    )
    const own = start.weaponIds[characterKey] ?? member.weaponId
    const weapons = teamOpt.optimizeWeapons
      ? teamOptWeaponCandidates(
          database,
          member,
          own,
          teamOpt,
          teamLocations,
          new Set()
        )
      : []
    const notes = new Map<string, TeamOptShortfall>()
    for (const weapon of weapons.length ? weapons : [undefined]) {
      if (isCancelled()) throw new TeamOptCancelled()
      await yieldBetweenSteps()
      const minimums = minimumsIn(start, characterKey, weapon).filter(
        ({ path }) => isErFilter(JSON.stringify(path))
      )
      noteMinimums(notes, minimums, ceilingsIn(minimums, pool).most)
    }
    const missed = [...notes.values()].filter(
      ({ value, min }) => value < min - Math.abs(min) * MIN_GAIN
    )
    if (missed.length) outOfReach[characterKey] = missed
  }
  if (Object.keys(outOfReach).length)
    throw new TeamOptRequirementsUnmet(outOfReach)

  await runRounds()
  // The provisional takes can leave the team below where it started: a bigger damage dealer's
  // step counts the later members' builds as they were, and those then lose what it took (say
  // its weapon, which another member keeps once settled). The result is never worse than the
  // members' own builds (when those keep every requirement and set rule): run again from them
  // without provisional takes (each step then only adds), else keep them as they are.
  const notBelowStart = () => {
    const now = evaluateIn(state)
    return (
      !now ||
      now.total >= before.total - Math.abs(before.total) * MIN_GAIN ||
      worsened(now, before) ||
      breaksSetRules(state, start)
    )
  }
  // A weapon left out in the weapon chooser (globally or for this member) is one a member only
  // keeps when none of the ticked ones is free for it: the members' own builds are no result to
  // fall back on when one of them holds such a weapon and the run found it a ticked one.
  const weaponOf = (s: TeamState, member: TeamOptMember) =>
    s.weaponIds[member.characterKey] ?? member.weaponId
  const weaponLeftOut = (member: TeamOptMember, weaponId: string) => {
    if (!teamOpt.optimizeWeapons) return false
    const weapon = database.weapons.get(weaponId)
    return !!weapon && isWeaponExcludedFor(member.characterKey, weapon, teamOpt)
  }
  /** The members whose weapon in `s` is not ticked for them while `than` gives them a ticked one */
  const untickedAgainst = (s: TeamState, than: TeamState) =>
    order
      .filter(
        (m) =>
          weaponLeftOut(m, weaponOf(s, m)) &&
          !weaponLeftOut(m, weaponOf(than, m))
      )
      .map((m) => m.characterKey)
  if (!notBelowStart()) {
    const first = copyState(state)
    const firstTotal = evaluateIn(state)?.total ?? Number.NEGATIVE_INFINITY
    state.builds = copyState(start).builds
    state.weaponIds = { ...start.weaponIds }
    provisional = false
    exchanges = 0
    await runRounds()
    const again = evaluateIn(state)
    // (the first run, if the second did no better)
    if (!again || again.total < firstTotal) {
      state.builds = first.builds
      state.weaponIds = first.weaponIds
    }
    if (!notBelowStart() && !untickedAgainst(start, state).length) {
      state.builds = copyState(start).builds
      state.weaponIds = { ...start.weaponIds }
    }
  }
  const after = evaluateIn(state)
  if (!after) return undefined
  // A member below its minimums is no result: the run stops, saying how far each one is (the most
  // a build of its pieces reaches, when that falls short too; else what the run left it with)
  const belowMinimums = order.filter((m) => after.unmet[m.characterKey]?.length)
  if (belowMinimums.length)
    throw new TeamOptRequirementsUnmet(
      Object.fromEntries(
        belowMinimums.map(({ characterKey }) => [
          characterKey,
          (after.shortfalls?.[characterKey] ?? []).map((shortfall) => {
            const note = minimumNotes
              .get(characterKey)
              ?.get(shortfall.path.join('.'))
            return note && note.value < note.min ? note : shortfall
          }),
        ])
      )
    )

  // The next best team builds: each optimized member's next best builds (the others as they are,
  // their pieces out of reach), by the team's damage. One member changes at a time; one that
  // would leave another member's requirements unmet is passed over.
  const alternatives: (TeamOptAlternative & { state: TeamState })[] = []
  if (builds > 1) {
    const candidates: {
      member: TeamOptMember
      value: number
      artifactIds: string[]
    }[] = []
    const idsOf = (build: TeamOptBuilds[CharacterKey]) =>
      Object.values(build ?? {})
        .filter(notEmpty)
        .sort()
        .join()
    for (const [i, member] of order.entries()) {
      const { characterKey } = member
      const optConfig = optConfigs[characterKey]
      if (!optConfig) continue
      if (isCancelled()) throw new TeamOptCancelled()
      await onStep?.({
        round: rounds,
        maxRounds,
        step: i + 1,
        steps: order.length,
        characterKey,
        alternatives: true,
      })
      if (isCancelled()) throw new TeamOptCancelled()
      const problem = problemIn(state, characterKey)
      if (!problem) continue
      const taken = new Set(
        members
          .filter((m) => m.characterKey !== characterKey)
          .flatMap((m) => Object.values(state.builds[m.characterKey] ?? {}))
          .filter(notEmpty)
      )
      const result = await solve({
        characterKey,
        arts: teamOptPool(
          allArts,
          member,
          optConfig,
          teamOpt,
          teamLocations,
          taken
        ),
        objective: problem.objective,
        constraints: problem.constraints,
        exclusion: optConfig.artSetExclusion,
        mainStatAssumptionLevel,
        topN: builds,
      })
      if (isCancelled()) throw new TeamOptCancelled()
      const current = idsOf(state.builds[characterKey])
      for (const found of result ? [result, ...(result.more ?? [])] : [])
        if ([...found.artifactIds].sort().join() !== current)
          candidates.push({ member, ...found })
    }
    candidates.sort((a, b) => b.value - a.value)
    const seen = new Set<string>()
    for (const { member, artifactIds } of candidates) {
      if (alternatives.length >= builds - 1) break
      const next = copyState(state)
      assign(next, member, artifactIds)
      const key = JSON.stringify(next.builds)
      if (seen.has(key)) continue
      seen.add(key)
      const evaluation = evaluateIn(next)
      if (
        !evaluation ||
        worsened(after, evaluation) ||
        breaksSetRules(state, next)
      )
        continue
      alternatives.push({
        builds: next.builds,
        after: evaluation,
        changed: member.characterKey,
        state: next,
      })
    }
    alternatives.sort((a, b) => b.after.total - a.after.total)
  }
  // the damage shown: without the ranking's bonus stats
  for (const alternative of alternatives)
    alternative.after = shownIn(alternative.state, alternative.after)

  const teamWeaponIds = [
    ...new Set(Object.values(weaponsIn(state)).map((weapon) => weapon!.id)),
  ]
  const energy: NonNullable<TeamOptResult['energy']> = {}
  for (const { characterKey, isTc } of members) {
    if (
      isTc ||
      teamOpt.energySource === 'calculator' ||
      !hasEnergyRequirement(statFilters[characterKey])
    )
      continue
    const weaponIds = teamWeaponIds.filter(
      (id) => (teamOpt.weaponEnergy[id]?.[characterKey] ?? 0) > 0
    )
    const relief = weaponIds.reduce(
      (total, id) => total + (teamOpt.weaponEnergy[id]?.[characterKey] ?? 0),
      0
    )
    if (relief > 0) energy[characterKey] = { relief, weaponIds }
  }
  const untickedWeapons = teamOptUntickedWeapons(
    database,
    order,
    state.weaponIds,
    teamOpt
  )
  // no team build keeps every member's set rules: no result (a partial one would break them)
  const setRulesUnmet = outsideSetRules(state).map((m) => m.characterKey)
  if (setRulesUnmet.length) throw new TeamOptSetRulesUnmet(setRulesUnmet)
  const startBreaksSetRules = order
    .filter(({ characterKey }) => isFull(start, characterKey))
    .filter(
      ({ characterKey }) =>
        !keepsSetRules(characterKey, artsIn(start, characterKey))
    )
    .map((m) => m.characterKey)
  const startUntickedWeapons = untickedAgainst(start, state)
  const played = rotationForWeapons?.(weaponsIn(state))
  const result: TeamOptResult = {
    builds: state.builds,
    weapons: { ...state.weaponIds },
    before: shownIn(start, before),
    after: shownIn(state, after),
    rounds,
    optimized: order.map((m) => m.characterKey),
    ...(played && {
      attacks: played.attacks,
      rotationTime: played.rotationTime,
    }),
    energy,
    ...(untickedWeapons.length ? { untickedWeapons } : {}),
    ...(startBreaksSetRules.length ? { startBreaksSetRules } : {}),
    ...(startUntickedWeapons.length ? { startUntickedWeapons } : {}),
    ...(alternatives.length
      ? { alternatives: alternatives.map(({ state: _, ...a }) => a) }
      : {}),
    ...(attackStates?.length ? { attackStates: [...attackStates] } : {}),
  }
  const session = sessionOf(state)
  onSession?.(session)
  if (!onResult) return result
  onResult(result)
  if (skipRankings) return result
  // Publish set comparisons before the usually longer weapon rankings.
  const options: NonNullable<TeamOptResult['options']> = {}
  const compare = async (weapons: boolean) => {
    if (!onGearComparisons || isCancelled()) return
    try {
      const comparisons = await session.rankGearComparisons(options, weapons)
      if (!comparisons.length || isCancelled()) return
      result.gearComparisons = [
        ...(result.gearComparisons ?? []),
        ...comparisons,
      ]
      onGearComparisons(result.gearComparisons)
    } catch (error) {
      if (!isCancelled())
        console.warn('Could not rank coordinated equipment changes', error)
    }
  }
  if (onSetOptions) {
    for (const { characterKey: ck, weaponId } of order) {
      if (isCancelled()) break
      const ranked = await session.rankings(
        state,
        ck,
        { weaponId: state.weaponIds[ck] ?? weaponId },
        isCancelled,
        'sets'
      )
      if (!ranked || isCancelled()) break
      options[ck] = ranked
      onSetOptions(ck, ranked)
    }
    await compare(false)
  }
  for (const member of order) {
    if (isCancelled()) break
    const ck = member.characterKey
    const weaponId = state.weaponIds[ck] ?? member.weaponId
    const sets = options[ck]?.sets
    const ranked = await session.rankings(
      state,
      ck,
      { weaponId },
      isCancelled,
      sets ? 'weapons' : undefined
    )
    if (!ranked || isCancelled()) break
    if (sets) ranked.sets = sets
    options[ck] = ranked
    onOptions?.(ck, ranked)
  }
  if (!onSetOptions) await compare(false)
  if (teamOpt.optimizeWeapons) await compare(true)
  if (Object.keys(options).length) result.options = options
  return result

  /**
   * The team found, to try other equipment on (`TeamOptSession`): what a member's pick (a weapon,
   * a set) makes of its build, the others as they are, and its rankings under it
   */
  function sessionOf(found: TeamState): TeamOptSession & {
    rankGearComparisons(
      options: NonNullable<TeamOptResult['options']>,
      weapons: boolean
    ): Promise<TeamOptGearComparison[]>
  } {
    const ranked = evaluateIn(found)
    const best = ranked?.total ?? Number.NaN
    const keyOf = (s: TeamState) =>
      JSON.stringify([s.builds, s.weaponIds, s.lockedPairs])
    const memberOf = (ck: CharacterKey) =>
      members.find((m) => m.characterKey === ck)
    const othersIn = (ck: CharacterKey) =>
      members.filter((m) => m.characterKey !== ck && !m.isTc)
    // (the page between steps: a pick's work never holds it up; workers are already off-thread)
    const breathe =
      typeof document === 'undefined' ? () => Promise.resolve() : yieldTask
    const needsIn = (s: TeamState) =>
      teamEnergyNeeds(statFilters, weaponsIn(s), teamOpt)
    /**
     * `team` (`ck`'s equipment changed from `before` by `pick`) with the teammates whose Energy
     * Recharge requirement that changes searched again, as a run does (Favonius' particles free
     * theirs, a weapon taken away raises it): each in turn, free to take `ck`'s pieces (swapped, as
     * equipping does), then `ck` again for its pick with what they left it
     */
    const settle = async (
      team: TeamState,
      before: TeamState,
      ck: CharacterKey,
      pick: TeamOptPick,
      cancelled: () => boolean,
      background = false
    ) => {
      const was = needsIn(before)
      const now = needsIn(team)
      const changed = order.filter(
        (m) =>
          m.characterKey !== ck && was[m.characterKey] !== now[m.characterKey]
      )
      if (!changed.length || cancelled()) return team
      const unmetBefore = new Set(
        [...unmetIn(before)].map((key) => key as CharacterKey)
      )
      const member = memberOf(ck)
      try {
        const settled = await reoptimizeIn(
          copyState(team),
          changed,
          member ? [member] : [],
          unmetBefore,
          () => breathe(),
          background
        )
        if (!settled || !member) return team
        const weapon = database.weapons.get(settled.weaponIds[ck] ?? '')
        const again =
          weapon && (await search(settled, member, weapon, pick, background))
        if (again?.found) assign(settled, member, again.found.artifactIds)
        else if (pick.setPair) return team
        return settled
      } catch (e) {
        if (e instanceof TeamOptCancelled) return team
        throw e
      }
    }
    /** The teammates' Energy Recharge requirements in `team` that differ from the run's */
    const teammatesEr = (team: TeamState) => {
      const was = needsIn(found)
      const now = needsIn(team)
      return members.flatMap(({ characterKey: ck }) =>
        was[ck] !== undefined && now[ck] !== undefined && was[ck] !== now[ck]
          ? [{ characterKey: ck, from: was[ck]!, to: now[ck]! }]
          : []
      )
    }
    /** The artifacts the member may use in `s`: not its teammates' */
    const poolIn = (s: TeamState, member: TeamOptMember) =>
      teamOptPool(
        allArts,
        member,
        optConfigs[member.characterKey]!,
        teamOpt,
        teamLocations,
        new Set(
          othersIn(member.characterKey)
            .flatMap((m) => Object.values(s.builds[m.characterKey] ?? {}))
            .filter(notEmpty)
        )
      )
    /** The weapons the member may take in `s` (its own, unless weapons are optimized) */
    const weaponsIn_ = (s: TeamState, member: TeamOptMember) => {
      const own = database.weapons.get(
        s.weaponIds[member.characterKey] ?? member.weaponId
      )
      return teamOpt.optimizeWeapons
        ? teamOptWeaponCandidates(
            database,
            member,
            own?.id ?? member.weaponId,
            teamOpt,
            teamLocations,
            new Set(
              othersIn(member.characterKey)
                .map((m) => s.weaponIds[m.characterKey])
                .filter(notEmpty)
            )
          )
        : own
          ? [own]
          : []
    }
    const equippedIds = (s: TeamState, ck: CharacterKey) =>
      new Set<string | undefined>(Object.values(s.builds[ck] ?? {}))
    // (per state, member and weapon: the pieces Quick keeps for its build, any set)
    const kept = new Map<string, Promise<ICachedArtifact[]>>()
    const searchInput = (
      s: TeamState,
      member: TeamOptMember,
      weapon: ICachedWeapon,
      background: boolean
    ) => {
      const ck = member.characterKey
      const optConfig = optConfigs[ck]
      const problem = problemIn(s, ck, weapon)
      if (!problem || !optConfig) return undefined
      const pool = poolIn(s, member)
      const input: TeamOptSolveInput = {
        characterKey: ck,
        background,
        arts: pool,
        objective: problem.objective,
        constraints: problem.constraints,
        exclusion: optConfig.artSetExclusion,
        mainStatAssumptionLevel,
      }
      return { problem, input }
    }
    const shortlist = (key: string, input: TeamOptSolveInput) => {
      const { arts, objective, constraints, exclusion } = input
      let keeping = kept.get(key)
      if (!keeping) {
        keeping = quickPool({
          arts,
          objective,
          constraints,
          values: (art) => teamOptArtValues(art, mainStatAssumptionLevel),
          allowed: (build) => meetsSetRules(build, exclusion),
        }).then((q) => q.arts)
        kept.set(key, keeping)
      }
      return keeping
    }
    /** Quick keeps some pieces for the remaining slots; search every piece of a picked set. */
    const search = async (
      s: TeamState,
      member: TeamOptMember,
      weapon: ICachedWeapon,
      { set, setPair }: TeamOptSetChoice,
      background = false,
      ranker?: TeamOptSetRanker
    ) => {
      const base = searchInput(s, member, weapon, background)
      if (!base) return undefined
      const { problem, input } = base
      if (!set && !setPair) return { problem, found: await solve(input, true) }
      const required = setPair ?? [set!]
      const min = setPair ? 2 : 4
      const setArts = input.arts.filter((art) => required.includes(art.setKey))
      const slots = required.map(
        (key) =>
          new Set(setArts.filter((a) => a.setKey === key).map((a) => a.slotKey))
      )
      if (
        slots.some((s) => s.size < min) ||
        new Set(slots.flatMap((s) => [...s])).size < 4
      )
        return { problem, found: undefined }
      const ck = member.characterKey
      const key = `${keyOf(s)}#${ck}#${weapon.id}`
      const equipped = setPair ? equippedIds(s, ck) : undefined
      // If a set has exactly as many slots as it needs, reserve each of them.
      const arts = [
        ...new Set([
          ...(await shortlist(key, input)),
          ...setArts,
          ...input.arts.filter((art) => equipped?.has(art.id)),
        ]),
      ].filter((art) =>
        slots.every(
          (s, i) =>
            s.size > min || !s.has(art.slotKey) || art.setKey === required[i]
        )
      )
      if (ranker) {
        const fast = await ranker.solveSet(arts, required, min)
        if (fast !== 'fallback') return { problem, found: fast }
      }
      // (the pool narrowed already: searched as it is)
      const found = await solve(
        {
          ...input,
          arts,
          constraints: [
            ...problem.constraints,
            ...required.map((key) => ({ value: dynRead(key), min })),
          ],
        },
        false
      )
      return { problem, found }
    }
    const unmetIn = (s: TeamState) =>
      new Set(
        Object.entries(evaluateIn(s)?.unmet ?? {})
          .filter(([, unmet]) => unmet?.length)
          .map(([key]) => key)
      )
    const optionOf = (
      unmetNow: ReadonlySet<string>,
      weapon: ICachedWeapon,
      searched: Awaited<ReturnType<typeof search>>,
      choice: TeamOptSetChoice = {}
    ): TeamOptOption | undefined =>
      searched && {
        weaponId: weapon.id,
        ...(searched.found && {
          artifactIds: bySlot(database, searched.found.artifactIds),
        }),
        value: searched.found?.value ?? Number.NaN,
        ...choice,
        ...([...searched.problem.unmetOthers].some(
          (key) => !unmetNow.has(key)
        ) && { unmet: true as const }),
      }
    const byValue = (a: TeamOptOption, b: TeamOptOption) =>
      (Number.isNaN(b.value) ? Number.NEGATIVE_INFINITY : b.value) -
      (Number.isNaN(a.value) ? Number.NEGATIVE_INFINITY : a.value)
    const rankMixedSets = async (
      s: TeamState,
      member: TeamOptMember,
      weapon: ICachedWeapon,
      unmetNow: ReadonlySet<string>,
      cancelled: () => boolean,
      ranker?: TeamOptSetRanker
    ): Promise<TeamOptOption[]> => {
      const base = searchInput(s, member, weapon, true)
      if (!base || base.input.exclusion.twoTwo?.length || cancelled()) return []
      const { input } = base
      const ranked: TeamOptOption[] = []
      const rankPair = async (setPair: TeamOptSetPair) => {
        const choice = { setPair }
        const searched = await search(s, member, weapon, choice, true, ranker)
        const option = optionOf(unmetNow, weapon, searched, choice)
        if (option?.artifactIds) ranked.push(option)
      }
      const allPairs = wearablePairs(input.arts, input.exclusion)
      if (allPairs.length <= MIXED_SET_RANKS) {
        for (const pair of allPairs) {
          await breathe()
          if (cancelled()) break
          await rankPair(pair)
        }
        return ranked
      }

      const ck = member.characterKey
      const key = `${keyOf(s)}#${ck}#${weapon.id}`
      const equipped = equippedIds(s, ck)
      const arts = [
        ...new Set([
          ...(await shortlist(key, input)),
          ...input.arts.filter((art) => equipped.has(art.id)),
        ]),
      ]
      const shortlistedPairs = wearablePairs(arts, input.exclusion)
      const useShortlist = shortlistedPairs.length > 0
      const pairs = useShortlist ? shortlistedPairs : allPairs
      const keys = [...new Set(pairs.flat())]
      const hasBonus = (key: ArtifactSetKey) =>
        greaterEq(dynRead(key), constant(2), constant(1))
      const constraints = [
        ...input.constraints,
        { value: sum(...keys.map(hasBonus)), min: 2 },
      ]
      const forbidPairs: TeamOptSetPair[] = []
      // Discover several pairs in the shortlist without running a solve for each pair.
      for (let i = 0; i < MIXED_SET_RANKS; i++) {
        await breathe()
        if (cancelled()) break
        let found: { value: number; artifactIds: string[] } | undefined
        let usedRanker = false
        if (ranker && forbidPairs.length <= 2) {
          const fast = await ranker.solveMixed(
            useShortlist ? arts : input.arts,
            forbidPairs
          )
          if (fast !== 'fallback') {
            found = fast
            usedRanker = true
          }
        }
        if (!usedRanker) {
          found = await solve(
            {
              ...input,
              arts: useShortlist ? arts : input.arts,
              constraints: [...constraints],
            },
            !useShortlist
          )
        }
        if (!found || cancelled()) break
        const counts = new Map<ArtifactSetKey, number>()
        for (const id of found.artifactIds) {
          const setKey = database.arts.get(id)!.setKey
          counts.set(setKey, (counts.get(setKey) ?? 0) + 1)
        }
        const pair = pairs.find(
          ([a, b]) => (counts.get(a) ?? 0) >= 2 && (counts.get(b) ?? 0) >= 2
        )
        if (!pair) break
        await rankPair(pair)
        forbidPairs.push(pair)
        constraints.push({
          value: greaterEq(
            constant(1),
            sum(...pair.map(hasBonus)),
            constant(1)
          ),
          min: 1,
        })
      }
      return ranked
    }
    const rankings: TeamOptSession['rankings'] = async (
      s,
      ck,
      pick,
      cancelled = () => false,
      scope
    ) => {
      const member = memberOf(ck)
      const optConfig = optConfigs[ck]
      const weapon = database.weapons.get(pick.weaponId)
      if (!member || !optConfig || !weapon) return undefined
      const unmetNow = unmetIn(s)
      const baseNeeds = needsIn(s)
      const weaponCandidates = scope === 'sets' ? [] : weaponsIn_(s, member)
      const changesTeamEr = (w: ICachedWeapon) => {
        const nextNeeds = teamEnergyNeeds(
          statFilters,
          weaponsIn(s, ck, w),
          teamOpt
        )
        return order.some(
          (m) =>
            m.characterKey !== ck &&
            baseNeeds[m.characterKey] !== nextNeeds[m.characterKey]
        )
      }
      const rankWeapon = async (
        w: ICachedWeapon,
        needsSettle: boolean
      ): Promise<TeamOptOption | undefined> => {
        if (cancelled()) return undefined
        const searched = await search(s, member, w, pick, true)
        const option = optionOf(unmetNow, w, searched)
        if (!option) return undefined
        // (a weapon that changes a teammate's ER requirement: worth the team with that teammate's
        // artifacts searched again, as the run and the KQM tab count it)
        if (needsSettle && searched?.found) {
          const team = copyState(s)
          team.builds[ck] = bySlot(database, searched.found.artifactIds)
          team.weaponIds[ck] = w.id
          const settled = await settle(
            team,
            s,
            ck,
            { ...pick, weaponId: w.id },
            cancelled,
            true
          )
          if (settled !== team) {
            const ev = evaluateIn(settled)
            if (ev) {
              option.value = ev.total
              const unmet = Object.entries(ev.unmet).some(
                ([key, list]) => list?.length && !unmetNow.has(key)
              )
              if (unmet) option.unmet = true
              else delete option.unmet
            }
          }
        }
        return option
      }
      const weapons: TeamOptOption[] = []
      const plainWeapons: ICachedWeapon[] = []
      const erWeapons: ICachedWeapon[] = []
      for (const w of weaponCandidates)
        (changesTeamEr(w) ? erWeapons : plainWeapons).push(w)
      const rankConcurrency = optimizerGpuSupported()
        ? Math.max(1, parallelWeaponSolves)
        : 1
      for (let i = 0; i < plainWeapons.length; i += rankConcurrency) {
        await breathe()
        if (cancelled()) return undefined
        const batch = plainWeapons.slice(i, i + rankConcurrency)
        const opts = await Promise.all(batch.map((w) => rankWeapon(w, false)))
        for (const option of opts) if (option) weapons.push(option)
      }
      for (const w of erWeapons) {
        await breathe()
        if (cancelled()) return undefined
        const option = await rankWeapon(w, true)
        if (option) weapons.push(option)
      }
      if (scope === 'weapons')
        return { best, weapons: weapons.sort(byValue), sets: [] }
      const sets: TeamOptOption[] = []
      const wearable = wearableSets(
        poolIn(s, member),
        optConfig.artSetExclusion
      )
      const baseSetSearch = searchInput(s, member, weapon, true)
      const ranker =
        baseSetSearch &&
        solveRaw.createSetRanker &&
        (wearable.length > 0 || !optConfig.artSetExclusion.twoTwo?.length)
          ? await solveRaw.createSetRanker(baseSetSearch.input)
          : undefined
      try {
        for (const set of wearable) {
          await breathe()
          if (cancelled()) return undefined
          const choice = { set }
          const searched = await search(s, member, weapon, choice, true, ranker)
          // Keep an eligible set visible even if its builds miss a requirement.
          const option = optionOf(unmetNow, weapon, searched, choice)
          if (option) sets.push(option)
        }
        sets.push(
          ...(await rankMixedSets(
            s,
            member,
            weapon,
            unmetNow,
            cancelled,
            ranker
          ))
        )
      } finally {
        ranker?.destroy()
      }
      if (cancelled()) return undefined
      return { best, weapons: weapons.sort(byValue), sets: sets.sort(byValue) }
    }
    type CompareChoice = TeamOptPick & {
      ck: CharacterKey
      setDonor?: CharacterKey
      artifactIds?: NonNullable<TeamOptBuilds[CharacterKey]>
      value: number
    }
    const scoreAssignment = (s: TeamState, choices: CompareChoice[]) => {
      if (
        choices.some(({ ck, set, setPair }) => {
          const pieces: ICachedArtifact[] = artsIn(s, ck)
          return (
            pieces.length !== allArtifactSlotKeys.length ||
            pieces.some((piece) => !mayUse(memberOf(ck)!, piece)) ||
            !keepsSetRules(ck, pieces) ||
            (set && pieces.filter((art) => art.setKey === set).length < 4) ||
            setPair?.some(
              (key) => pieces.filter((art) => art.setKey === key).length < 2
            )
          )
        })
      )
        return undefined
      const ids = Object.values(s.builds).flatMap((build) =>
        Object.values(build ?? {}).filter(notEmpty)
      )
      if (new Set(ids).size !== ids.length) return undefined
      const ev = evaluateIn(s)
      if (
        !ev ||
        !ranked ||
        !Number.isFinite(ev.total) ||
        order.some(({ characterKey }) => ev.unmet[characterKey]?.length) ||
        worsened(ranked, ev) ||
        breaksSetRules(found, s)
      )
        return undefined
      const changedWeapons = choices.some(
        ({ ck }) => s.weaponIds[ck] !== found.weaponIds[ck]
      )
      const replay = changedWeapons
        ? rotationForWeapons?.(weaponsIn(s))
        : undefined
      return {
        changed: choices.map(({ ck }) => ck),
        builds: s.builds,
        weapons: s.weaponIds,
        after: shownIn(s, ev),
        ...(replay && {
          rotationTime: replay.rotationTime,
          ...(replay.attacks !== played?.attacks && {
            attacks: replay.attacks,
          }),
        }),
      }
    }
    const comparisonState = (choices: CompareChoice[]) => {
      const s = copyState(found)
      for (const { ck, weaponId } of choices) s.weaponIds[ck] = weaponId
      const ids = Object.values(s.weaponIds).filter(notEmpty)
      if (new Set(ids).size !== ids.length) return undefined
      return s
    }
    const seedAssignment = (choices: CompareChoice[]) => {
      const state = comparisonState(choices)!
      for (const { ck, artifactIds } of choices) {
        if (artifactIds) state.builds[ck] = { ...artifactIds }
        else delete state.builds[ck]
      }
      return state
    }
    const transferSets = (choices: CompareChoice[]) => {
      const donors = choices.filter(({ setDonor }) => setDonor)
      if (!donors.length) return undefined
      const state = seedAssignment(choices)
      for (const { ck } of donors) delete state.builds[ck]
      const taken = new Set(
        Object.values(state.builds).flatMap((build) =>
          Object.values(build ?? {}).filter(notEmpty)
        )
      )
      const free = copyState(state)
      const requests = donors.map(({ ck, set, setDonor }) => {
        const member = memberOf(ck)!
        const original = found.builds[setDonor!]
        const build = objKeyMap(allArtifactSlotKeys, (slot) => {
          const art = database.arts.get(original?.[slot] ?? '')
          return art && art.setKey === set && mayUse(member, art)
            ? art.id
            : undefined
        })
        const slots = allArtifactSlotKeys.filter((slot) => build[slot])
        const offSlot = allArtifactSlotKeys.find((slot) => !build[slot])
        let pool: ICachedArtifact[] | undefined
        const offPieces = (slot: ArtifactSlotKey) => {
          // Cache the pool with all participating donors' builds released.
          pool ??= poolIn(free, member)
          const preferred = [
            original?.[slot],
            found.builds[ck]?.[slot],
            ...choices.map((choice) => found.builds[choice.ck]?.[slot]),
          ]
          const rank = (id: string) => {
            const index = preferred.indexOf(id)
            return index < 0 ? preferred.length : index
          }
          return pool
            .filter((art) => art.slotKey === slot && !taken.has(art.id))
            .sort((a, b) => rank(a.id) - rank(b.id))
        }
        return { ck, build, slots, offSlot, offPieces }
      })
      if (requests.some(({ slots }) => slots.length < 4)) return undefined
      const offSlots: { index: number; slot: ArtifactSlotKey }[] = []
      const matchOffPieces = (i: number): boolean => {
        if (i === offSlots.length) return true
        const { index, slot } = offSlots[i]
        const { ck, offPieces } = requests[index]
        const build = state.builds[ck]!
        const counts = new Map<string, number>()
        for (const art of offPieces(slot)) {
          // Each further request can take at most one of these pieces. Set
          // rules only depend on the set key of this slot.
          const count = counts.get(art.setKey) ?? 0
          counts.set(art.setKey, count + 1)
          if (count >= offSlots.length - i) continue
          build[slot] = art.id
          if (!keepsSetRules(ck, artsIn(state, ck))) continue
          taken.add(art.id)
          if (matchOffPieces(i + 1)) return true
          taken.delete(art.id)
        }
        build[slot] = undefined
        return false
      }
      const reserveSets = (index: number): boolean => {
        if (index === requests.length) return matchOffPieces(0)
        const { ck, build, slots, offSlot } = requests[index]
        // A five-piece donor can spare any slot if another member needs it.
        for (const spare of offSlot ? [offSlot] : [undefined, ...slots]) {
          const pieces = slots.filter((slot) => slot !== spare)
          if (pieces.some((slot) => taken.has(build[slot]!))) continue
          state.builds[ck] = { ...build }
          if (spare) {
            state.builds[ck]![spare] = undefined
            offSlots.push({ index, slot: spare })
          } else if (!keepsSetRules(ck, artsIn(state, ck))) {
            continue
          }
          for (const slot of pieces) taken.add(build[slot]!)
          if (reserveSets(index + 1)) return true
          for (const slot of pieces) taken.delete(build[slot]!)
          if (spare) offSlots.pop()
        }
        delete state.builds[ck]
        return false
      }
      return reserveSets(0) ? state : undefined
    }
    const searchAssignment = async (
      choices: CompareChoice[],
      seed?: TeamOptGearComparison
    ) => {
      const searchMember = async (s: TeamState, choice: CompareChoice) => {
        await breathe()
        if (isCancelled()) return false
        const member = memberOf(choice.ck)
        const weapon = database.weapons.get(choice.weaponId)
        if (!member || !weapon) return false
        const result = await search(s, member, weapon, choice, true)
        if (!result?.found || isCancelled()) return false
        s.builds[choice.ck] = bySlot(database, result.found.artifactIds)
        return true
      }
      if (seed) {
        const state = copyState({
          builds: seed.builds,
          weaponIds: seed.weapons,
        })
        for (const choice of choices) await searchMember(state, choice)
        if (isCancelled()) return seed
        const result = scoreAssignment(state, choices)
        return result && result.after.total > seed.after.total ? result : seed
      }
      // Releasing the pieces together allows mutually dependent moves. Trying
      // both allocation orders lets either member take a scarce off-piece first.
      for (const ordered of [choices, [...choices].reverse()]) {
        const state = comparisonState(choices)
        if (!state || isCancelled()) return undefined
        for (const { ck } of ordered) delete state.builds[ck]
        let complete = true
        for (const choice of ordered) {
          if (await searchMember(state, choice)) continue
          complete = false
          break
        }
        if (!complete) continue
        await searchMember(state, ordered[0])
        if (isCancelled()) return undefined
        const result = scoreAssignment(state, choices)
        if (result) return result
      }
      return undefined
    }
    const rankGearComparisons = async (
      options: NonNullable<TeamOptResult['options']>,
      withWeapons: boolean
    ) => {
      if (order.length < 2 || !(best > 0)) return []
      const keys = order.map(({ characterKey }) => characterKey)
      const current = (ck: CharacterKey) =>
        found.weaponIds[ck] ?? memberOf(ck)!.weaponId
      const fullSet = (ck: CharacterKey) =>
        wearableSets(artsIn(found, ck), optConfigs[ck]!.artSetExclusion)[0]
      const foundSets = new Map(keys.map((ck) => [ck, fullSet(ck)]))
      const alternatives = (
        ck: CharacterKey,
        weapon: boolean
      ): CompareChoice[] =>
        ((weapon ? options[ck]?.weapons : options[ck]?.sets) ?? []).flatMap(
          (option) => {
            if (!option.artifactIds || !Number.isFinite(option.value)) return []
            if (
              weapon
                ? option.weaponId === current(ck)
                : option.set
                  ? option.set === foundSets.get(ck)
                  : option.setPair?.every(
                      (key) =>
                        (artsIn(found, ck) as ICachedArtifact[]).filter(
                          (art) => art.setKey === key
                        ).length >= 2
                    )
            )
              return []
            return [{ ...option, ck }]
          }
        )
      const sets = new Map(keys.map((ck) => [ck, alternatives(ck, false)]))
      const weapons = new Map(
        keys.map((ck) => [ck, withWeapons ? alternatives(ck, true) : []])
      )
      const proposals = new Map<
        string,
        {
          choices: CompareChoice[]
          priority: number
          transfer: boolean
          direct: boolean
        }
      >()
      const propose = (
        choices: (CompareChoice | undefined)[],
        transfer = false,
        direct = false
      ) => {
        const complete = choices.filter(notEmpty)
        if (
          complete.length !== choices.length ||
          withWeapons !==
            complete.some(({ ck, weaponId }) => weaponId !== current(ck)) ||
          !comparisonState(complete)
        )
          return
        const key = complete
          .map((pick) => `${pick.ck}:${pick.weaponId}:${teamOptSetKey(pick)}`)
          .sort()
          .join('|')
        if (!proposals.has(key) || (direct && !proposals.get(key)!.direct))
          proposals.set(key, {
            choices: complete,
            transfer,
            direct,
            priority:
              complete.reduce((sum, choice) => sum + choice.value / best, 0) /
              complete.length,
          })
      }
      const takesSet = (
        ck: CharacterKey,
        donor: CharacterKey
      ): CompareChoice | undefined => {
        const set = foundSets.get(donor)
        if (
          !set ||
          set === foundSets.get(ck) ||
          !allowedSetCounts(optConfigs[ck]!.artSetExclusion, set).includes(4)
        )
          return undefined
        const ranked = sets.get(ck)?.find((choice) => choice.set === set)
        return {
          ck,
          set,
          setDonor: donor,
          weaponId: current(ck),
          value: ranked?.value ?? best,
          artifactIds: ranked?.artifactIds,
        }
      }
      const takesWeapon = (
        ck: CharacterKey,
        donor: CharacterKey
      ): CompareChoice | undefined => {
        const weaponId = current(donor)
        const weapon = database.weapons.get(weaponId)
        if (
          !weapon ||
          weaponId === current(ck) ||
          !canWield(ck, weapon) ||
          isWeaponExcludedFor(ck, weapon, teamOpt)
        )
          return undefined
        return { ck, weaponId, artifactIds: found.builds[ck], value: best }
      }
      const withSet = (
        weapon: CompareChoice | undefined,
        set: CompareChoice | undefined
      ) =>
        weapon &&
        set && {
          ...set,
          weaponId: weapon.weaponId,
        }
      for (const [i, a] of keys.entries()) {
        for (const [j, b] of keys.entries()) {
          if (j <= i) continue
          const aSets = sets.get(a)!.slice(0, 3)
          const bSets = sets.get(b)!.slice(0, 3)
          const aWeapons = weapons.get(a)!.slice(0, 2)
          const bWeapons = weapons.get(b)!.slice(0, 2)
          if (!withWeapons) {
            const aTakes = takesSet(a, b)
            const bTakes = takesSet(b, a)
            propose([aTakes, bTakes], true, true)
            for (const change of aSets) propose([change, bTakes], true)
            for (const change of bSets) propose([aTakes, change], true)
            propose([aSets[0], bSets[0]])
          } else {
            const aTakes = takesWeapon(a, b)
            const bTakes = takesWeapon(b, a)
            propose([aTakes, bTakes], true, true)
            propose(
              [
                withSet(aTakes, takesSet(a, b)),
                withSet(bTakes, takesSet(b, a)),
              ],
              true,
              true
            )
            propose([withSet(aTakes, aSets[0]), bTakes], true)
            propose([aTakes, withSet(bTakes, bSets[0])], true)
            for (const x of aWeapons)
              for (const y of [...bWeapons, bSets[0]]) propose([x, y])
            for (const y of bWeapons) propose([aSets[0], y])
          }
          for (const c of keys.slice(j + 1)) {
            const transfer = withWeapons ? takesWeapon : takesSet
            const recipients = [a, b, c]
            for (const donors of [
              [b, c, a],
              [c, a, b],
            ]) {
              propose(
                recipients.map((ck, i) => transfer(ck, donors[i])),
                true,
                true
              )
              if (withWeapons)
                propose(
                  recipients.map((ck, i) =>
                    withSet(takesWeapon(ck, donors[i]), takesSet(ck, donors[i]))
                  ),
                  true,
                  true
                )
            }
            const cSet = sets.get(c)?.[0]
            if (withWeapons) {
              const cWeapon = weapons.get(c)?.[0]
              propose([aWeapons[0], bWeapons[0], cWeapon ?? cSet])
              propose([aWeapons[0], bSets[0], cWeapon ?? cSet])
              propose([aSets[0], bWeapons[0], cWeapon ?? cSet])
              propose([aSets[0], bSets[0], cWeapon])
            } else {
              propose([aSets[0], bSets[0], cSet])
              propose([aSets[0], takesSet(b, a), cSet], true)
              propose([takesSet(a, b), bSets[0], cSet], true)
            }
          }
        }
      }
      // Use the per-member rankings only to prioritize which assignments to test.
      // Each row is evaluated as a whole team, with the actual gear and requirements.
      const ordered = [...proposals.values()].sort(
        (a, b) => b.priority - a.priority
      )
      const rankedSeeds = ordered.filter(({ direct }) => !direct)
      const seeds = [
        ...ordered.filter(({ direct }) => direct),
        ...rankedSeeds
          .filter(({ choices }) => choices.length === 2)
          .slice(0, 20),
        ...rankedSeeds
          .filter(({ choices }) => choices.length === 3)
          .slice(0, 12),
      ]
      const results: {
        choices: CompareChoice[]
        gear: TeamOptGearComparison
        direct: boolean
      }[] = []
      let repair: (typeof seeds)[number] | undefined
      for (const seed of seeds) {
        await breathe()
        if (isCancelled()) return []
        const { choices, transfer, direct } = seed
        const assigned = transferSets(choices)
        const seeded = scoreAssignment(seedAssignment(choices), choices)
        const donated = assigned && scoreAssignment(assigned, choices)
        const gear =
          donated && (!seeded || donated.after.total > seeded.after.total)
            ? donated
            : seeded
        if (gear) results.push({ choices, gear, direct })
        else if (
          transfer &&
          !repair &&
          choices.every(({ ck, set }) => {
            const member = memberOf(ck)!
            if (!set) return true
            const free = copyState(found)
            for (const choice of choices) delete free.builds[choice.ck]
            return wearableSets(
              poolIn(free, member),
              optConfigs[ck]!.artSetExclusion
            ).includes(set)
          })
        )
          repair = seed
      }
      const byDamage = (a: TeamOptGearComparison, b: TeamOptGearComparison) =>
        b.after.total / (b.rotationTime ?? played?.rotationTime ?? 1) -
        a.after.total / (a.rotationTime ?? played?.rotationTime ?? 1)
      results.sort((a, b) => byDamage(a.gear, b.gear))
      // Rebuild at most one alternative per pass. Normal ranking has already
      // found suitable artifacts for the other valid alternatives.
      const strongest = results[0]
      if (repair) {
        const gear = await searchAssignment(repair.choices)
        if (gear) results.push({ ...repair, gear })
      } else if (withWeapons && strongest) {
        const gear = await searchAssignment(strongest.choices, strongest.gear)
        if (gear) strongest.gear = gear
      }
      const rankedGear = results.sort((a, b) => byDamage(a.gear, b.gear))
      const rankedAlternatives = rankedGear.filter(({ direct }) => !direct)
      const shown = new Set([
        ...rankedGear.filter(({ direct }) => direct),
        ...rankedAlternatives
          .filter(({ choices }) => choices.length === 2)
          .slice(0, 4),
        ...rankedAlternatives
          .filter(({ choices }) => choices.length === 3)
          .slice(0, 2),
      ])
      return rankedGear
        .filter((entry) => shown.has(entry))
        .map(({ gear }) => gear)
    }
    // (a pick on a team: the team with it, per team and pick)
    const picked = new Map<string, Promise<TeamState | undefined>>()
    const withPick = (s: TeamState, ck: CharacterKey, pick: TeamOptPick) => {
      const key = `${keyOf(s)}#${ck}#${pick.weaponId}#${teamOptSetKey(pick)}`
      let next = picked.get(key)
      if (!next) {
        next = (async () => {
          const member = memberOf(ck)
          const weapon = database.weapons.get(pick.weaponId)
          if (!member || !weapon) return undefined
          const searched = await search(s, member, weapon, pick)
          if (!searched?.found) return undefined
          const team = copyState(s)
          team.builds[ck] = bySlot(database, searched.found.artifactIds)
          team.weaponIds[ck] = weapon.id
          if (pick.setPair)
            team.lockedPairs = { ...s.lockedPairs, [ck]: pick.setPair }
          // (its teammates whose ER requirement the pick changes: searched again)
          return settle(team, s, ck, pick, () => false)
        })()
        picked.set(key, next)
      }
      return next
    }
    return {
      best,
      rankings,
      rankGearComparisons,
      async pick(
        picks,
        ck,
        { onFigures, isCancelled: cancelled = () => false } = {}
      ) {
        let s: TeamState | undefined = copyState(found)
        for (const [m, pick] of Object.entries(picks) as [
          CharacterKey,
          TeamOptPick,
        ][]) {
          if (!pick || !s) continue
          s = await withPick(s, m, pick)
          if (cancelled()) return undefined
        }
        if (!s) return undefined
        await breathe()
        const ev = evaluateIn(s)
        if (!ev) return undefined
        const er = teammatesEr(s)
        const played = rotationForWeapons?.(weaponsIn(s))
        const view: TeamOptPickView = {
          builds: s.builds,
          weapons: { ...s.weaponIds },
          after: shownIn(s, ev),
          ...(played && {
            attacks: played.attacks,
            rotationTime: played.rotationTime,
          }),
          ...(er.length && { teammatesEr: er }),
        }
        onFigures?.(view)
        const own = picks[ck] ?? {
          weaponId: s.weaponIds[ck] ?? memberOf(ck)?.weaponId ?? '',
        }
        const ranked = await rankings(s, ck, own, cancelled)
        return ranked && { ...view, rankings: ranked }
      },
    }
  }
}
