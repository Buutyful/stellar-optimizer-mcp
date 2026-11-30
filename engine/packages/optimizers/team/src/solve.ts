import { notEmpty } from '@genshin-optimizer/common/util'
import type {
  BonusStats,
  RunAttackState,
  TeamOptMember,
} from '@genshin-optimizer/engine/team'
import {
  hasEnergyRequirement,
  isErFilter,
  isWeaponExcludedFor,
  teamEnergyNeeds,
  teamOptUntickedWeapons,
  teamOptWeaponCandidates,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey, GenderKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ICachedWeapon,
  TeamOpt,
} from '@genshin-optimizer/gi/db'
import { optimizerGpuSupported } from '@genshin-optimizer/gi/solver'
import { yieldBetweenSteps } from './pageTurns'
import { seedBuild } from './prefilter'
import { sessionOf } from './session'
import type {
  TeamOptAlternative,
  TeamOptBuilds,
  TeamOptGearComparison,
  TeamOptMemberOptions,
  TeamOptResult,
  TeamOptSession,
  TeamOptShortfall,
  TeamOptSolveInput,
  TeamOptSolver,
  TeamOptStep,
} from './solveTypes'
import {
  TeamOptCancelled,
  TeamOptRequirementsUnmet,
  TeamOptSetRulesUnmet,
} from './solveTypes'
import type { Problem } from './teamSetup'
import { createTeamSetup } from './teamSetup'
import type { TeamState } from './teamState'
import { beatOf, buildsOf, copyState, MIN_GAIN, teamOptPool } from './teamState'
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
  const session = sessionOf(
    {
      found: state,
      played,
      database,
      isCancelled,
      parallelWeaponSolves,
      rotationForWeapons,
      teamOpt,
      solve: solveRaw,
    },
    { ...setup, ...steps }
  )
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
}
