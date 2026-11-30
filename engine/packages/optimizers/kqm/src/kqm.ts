import {
  calculateEnergyRecharge,
  isCalcEnergyWeapon,
  isFavonius,
  solverEnergyTargets,
  syncEnergyCalculator,
  upgradeConstellationModes,
  withRotationEnergy,
} from '@genshin-optimizer/engine/energy'
import {
  evaluateTeamNodes,
  TeamOptCancelled,
} from '@genshin-optimizer/engine/optimizers/team'
import { isSacrificialWeapon } from '@genshin-optimizer/engine/sim'
import type { KqmPlayed } from '@genshin-optimizer/engine/team'
import {
  constValue,
  playedAttackStates,
  teamOptBonusStats,
  teamOptMembers,
  teamRotationNodes,
  withAttackStates,
  withEnergyRelief,
} from '@genshin-optimizer/engine/team'
import type {
  ArtifactSetKey,
  CharacterKey,
  WeaponKey,
} from '@genshin-optimizer/gi/consts'
import type { ICachedWeapon, StatFilters } from '@genshin-optimizer/gi/db'
import { defaultTeamOptKqm } from '@genshin-optimizer/gi/db'
import type { IConditionalValues } from '@genshin-optimizer/gi/sheets'
import { getArtSheet, getWeaponSheet } from '@genshin-optimizer/gi/sheets'
import type {
  KqmMains,
  KqmScore,
  KqmSetSearch,
  KqmSets,
  KqmSetTask,
} from '@genshin-optimizer/gi/solver'
import {
  cappedRolls,
  compareScores,
  DEFICIT_TOL,
  KQM_TIER_MODEL,
  KqmSearchCancelled,
  kqmStandardOf,
  queueKqmSetTasks,
  releaseKqmWorkers,
  scoreOf,
  searchSet,
  yieldTask,
} from '@genshin-optimizer/gi/solver'
import { getWeaponStat } from '@genshin-optimizer/gi/stats'
import type { Data } from '@genshin-optimizer/gi/wr'
import {
  buildId,
  estimateKqmCatchUp,
  kqmArtData,
  kqmMainValues,
  kqmSetsId,
  kqmValues,
  pref,
} from './kqmArtifacts'
import { buildKqmProblem } from './kqmBuild'
import {
  kqmEnergyRequirement,
  kqmMemberConstellation,
  kqmMemberStandard,
  kqmTalentLevel,
} from './kqmSettings'
import type { MemberSpace, Problem, Score } from './kqmSpace'
import { better, compile, memberSpace, ticker } from './kqmSpace'
import {
  kqmEnergyRelief,
  kqmOwnSettings,
  kqmProblemAttacks,
  kqmRuleConditionals,
  kqmSimGear,
  startBuild,
} from './kqmTeam'
import type {
  KqmBuild,
  KqmOption,
  KqmRanking,
  KqmResult,
  KqmRunArgs,
  KqmStep,
  KqmWeapon,
} from './kqmTypes'
import { KQM_ONE_COPY } from './kqmWeaponSources'
import {
  kqmCompareRefinements,
  kqmLockedWeapon,
  kqmWeaponData,
  kqmWeapons,
} from './kqmWeapons'

/*
 * KQM mode: every optimized member gets KQM Standards artifacts instead of the inventory's, and
 * any weapon of its type (at the refinement set for its rarity), all chosen for the team's
 * rotation damage. KQM Standards (KQMS): five 5★ artifacts at +20 (HP flower, ATK plume), 2
 * rolls of every substat (average roll value), and 20 more rolls placed freely, at most 2 per
 * piece whose main stat is not that stat (10 for a stat no main stat has). The other artifact
 * standards (`TeamOptKqm.standard`: Good, Great, Top, Perfect) build each piece as the game makes
 * one, more of its lines and upgrades on wanted stats at each (`KQM_TIERS`).
 */

/**
 * A quick search's contenders per member after the first round (not `TeamOptKqm.fullSearch`): its best
 * screened weapons, 4-piece sets and 2-piece bonuses, besides what its build holds
 */
const QUICK_WEAPONS = 8

const QUICK_FOUR = 8

const QUICK_TWO_CLASSES = 7

/** …and any other within this share of the best screened total, up to `QUICK_MOST` */
const QUICK_MARGIN = 0.06

const QUICK_MOST = 12

/**
 * Sets and weapons whose effects reach the team (their sheets' team buffs): worth little to a
 * member while a teammate's gives the same, so a quick search never leaves them out (a later round
 * may hand one over)
 */
const givesTeam = (sheet: unknown) =>
  !!(sheet as { data?: { teamBuff?: object } } | undefined)?.data?.teamBuff

const teamSet = (k: string) => givesTeam(getArtSheet(k as ArtifactSetKey))

const teamWeapon = (k: string) => givesTeam(getWeaponSheet(k as WeaponKey))

/** The best `few`, and any other within `QUICK_MARGIN` of the best's total, up to `QUICK_MOST` */
function contendersOf<T>(sorted: { item: T; score: KqmScore }[], few: number) {
  const best = sorted[0]?.score.total ?? 0
  return sorted
    .filter(
      ({ score }, i) =>
        i < few || (i < QUICK_MOST && score.total >= best * (1 - QUICK_MARGIN))
    )
    .map(({ item }) => item)
}

/** Members' builds per team step (search breadth) */
const WEAPONS_SEARCHED = 4

const SETS_SEARCHED = 6

const TWO_PIECE_CLASSES = 5

/** Problems a run keeps compiled (the rounds' and rankings' for every weapon of the team fit) */
const PROBLEMS_KEPT = 200

/**
 * Times a ranked option better than its member's build is taken, and the rounds go on (passes stop
 * as soon as none is found; each takes the first kind found, so a Favonius and a ranked option
 * taken first still leave passes for a set handed to a teammate)
 */
const ADOPT_PASSES = 4

/**
 * A member's best ranked weapons and sets searched as pairs at the end (the rankings hold each
 * weapon with the build's sets and each set with the build's weapon: a pair that only wins
 * together is in neither)
 */
const PAIR_WEAPONS = 5

const PAIR_SETS = 5

/** A Favonius holder's best other ranked weapons tried when its Favonius goes to a teammate */
const HANDOFF_WEAPONS = 2

/** Rounds after a ranked option is taken, at most */
const ADOPT_ROUNDS = 2

/**
 * A ranked weapon's option in a ranking's progress, as many sets' (its search, its teammates
 * searched again, its problem built on the page: a set's is one search in the workers)
 */
const WEAPON_OPTION = 10

/** Times the rotation is played again for the builds found (each time they change it) */
const REPLAYS = 2

export const optimizeTeamKqm = (args: KqmRunArgs) => runKqm(args)

/** A run's problems and finished set searches, for one way of playing the rotation */
interface KqmWork {
  problems: Map<string, Promise<Problem | undefined>>
  searches: Map<string, KqmSetSearch | undefined>
}

/**
 * The latest run's work, for its inspector's comparisons (only one run's: problems are large): a
 * pick that plays the rotation as the run did builds none of the run's problems again, and
 * searches no set the run searched. By the members' setup and the way the rotation was played
 * (`workKey`), the two latest at most.
 */
let lastWork: { root: KqmResult; byPlayed: Map<string, KqmWork> } | undefined

/** A comparison's result: the run it compares in */
const rootOf = new WeakMap<KqmResult, KqmResult>()

const WORK_PLAYS_KEPT = 2

const playedKey = (p: KqmPlayed | undefined) =>
  p ? JSON.stringify([p.attacks, p.rotationTime]) : ''

/** Workers are kept this long after a comparison (the next pick needs them again) */
const COMPARE_WORKERS_KEPT_MS = 30_000

/** Finished set searches kept for comparisons, per way of playing (small: a build and score) */
const SEARCHES_KEPT = 6000

/** Re-rank one member for a chosen weapon/set pair, keeping every teammate's build fixed. */
export async function compareTeamKqm({
  result,
  characterKey,
  weapon,
  sets,
  onPreview,
  ...args
}: Omit<KqmRunArgs, 'maxRounds'> & {
  result: KqmResult
  characterKey: CharacterKey
  weapon: KqmWeapon
  sets: KqmSets
  /**
   * The team with the pick, as soon as its build is found (its rankings not yet: `rankings` has
   * none); the result follows with this member's rankings
   */
  onPreview?: (preview: KqmResult) => void
}): Promise<KqmResult | undefined> {
  return runKqm({
    ...args,
    maxRounds: 0,
    comparison: { result, characterKey, weapon, sets, onPreview },
  })
}

async function runKqm({
  database,
  teamId,
  gender,
  teamOpt,
  onStep,
  isCancelled = () => false,
  maxRounds = 3,
  replay: replayRaw,
  attackStates,
  onEarly,
  from,
  only,
  skipRankings,
  keepWorkers,
  inline,
  builders,
  summaryOnly,
  mainsSearched,
  initialPlayed,
  baseEr,
  seedScreenedOut,
  spaceLimits,
  comparison,
}: KqmRunArgs & {
  comparison?: {
    result: KqmResult
    characterKey: CharacterKey
    weapon: KqmWeapon
    sets: KqmSets
    onPreview?: (preview: KqmResult) => void
  }
}): Promise<KqmResult | undefined> {
  // (the played attacks carry the run's own states, and so does its result; a gear pick plays with
  // its result's)
  const states = attackStates ?? playedAttackStates(comparison?.result.played)
  const replay: KqmRunArgs['replay'] =
    replayRaw &&
    (async (input) => {
      const played = await replayRaw(input)
      if (isCancelled()) throw new TeamOptCancelled()
      return played && states?.length
        ? { ...played, attacks: withAttackStates(played.attacks, states) }
        : played
    })
  const tick = ticker(isCancelled)
  const kqm = teamOpt.kqm ?? defaultTeamOptKqm
  /** A member's artifact standard */
  const standardOf = (ck: CharacterKey) => kqmMemberStandard(ck, kqm)
  const members = teamOptMembers(database, teamId)
  const keys = members.map((m) => m.characterKey)
  const isRefit = !!(from && only !== undefined)
  // The rotation the builds are for: as played for them (`replay`), else the team's attacks. A
  // comparison keeps its run's (its `teamOpt` has them).
  let played: KqmPlayed | undefined = initialPlayed ?? comparison?.result.played
  const attacksNow = () => played?.attacks ?? teamOpt.attacks
  const rotationTimeNow = () => played?.rotationTime ?? teamOpt.rotationTime
  // the calculator's settings as they fit the team now (members, rotation time, constellations
  // may have changed since they were saved)
  const calculatorFor = (
    rotationTime: number | undefined,
    simulation = played
  ) => {
    if (kqm.energySource !== 'calculator' || !kqm.energyCalculator)
      return undefined
    const kqmCons = Object.fromEntries(
      keys.map((k) => [k, kqmMemberConstellation(k, kqm)])
    ) as Partial<Record<CharacterKey, number>>
    const synced = syncEnergyCalculator(
      keys,
      kqm.energyCalculator,
      rotationTime ?? kqm.energyCalculator.rotationTime,
      teamOpt.onField ?? keys[0],
      kqmCons
    )
    const energy =
      simulation?.energy &&
      (isRefit || simulation.energyRotationTime !== undefined)
        ? simulation.energy
        : undefined
    return {
      ...(energy
        ? withRotationEnergy(synced, keys, energy)
        : isRefit
          ? upgradeConstellationModes(synced, keys, kqmCons)
          : synced),
      ...(simulation?.energy && {
        opening: simulation.energy.opening,
        timeline: simulation.energy.timeline,
      }),
      rotationTime: rotationTime ?? kqm.energyCalculator.rotationTime,
    }
  }
  let calculator = calculatorFor(
    played?.energyRotationTime ?? rotationTimeNow()
  )
  if (kqm.energySource === 'calculator') {
    if (!calculator)
      throw new Error(
        'Configure the ER calculator before generating KQM builds.'
      )
    const estimate = calculateEnergyRecharge(keys, calculator)
    if (estimate.errors.length) throw new Error(estimate.errors.join(' '))
  }
  // KQM Theorycrafting is the KQM standard for the whole team: every member gets a KQM build
  // (Team optimize's kept members are a setting of that tab only)
  const optimized = members
  if (!optimized.length) return undefined
  for (const m of optimized)
    if (!kqmWeapons(m.characterKey, kqm).length)
      throw new Error(
        `Select at least one weapon for ${m.characterKey} in KQM settings.`
      )
  // (a one-copy weapon locked for a member is no one else's)
  const lockedOnce = new Map<WeaponKey, CharacterKey>()
  for (const { characterKey: ck } of optimized) {
    const key = kqmLockedWeapon(ck, kqm)?.key
    if (!key || !KQM_ONE_COPY.includes(key)) continue
    const other = lockedOnce.get(key)
    if (other)
      throw new Error(
        `${key} is locked for both ${other} and ${ck}, but there is only one.`
      )
    lockedOnce.set(key, ck)
  }
  const characters = Object.fromEntries(
    optimized.map(({ characterKey }) => [
      characterKey,
      {
        level: 90,
        ascension: 6,
        constellation: kqmMemberConstellation(characterKey, kqm),
        talent: {
          auto: kqmTalentLevel(kqm),
          skill: kqmTalentLevel(kqm),
          burst: kqmTalentLevel(kqm),
        },
      },
    ])
  )
  const constellations = Object.fromEntries(
    optimized.map(({ characterKey }) => [
      characterKey,
      characters[characterKey]!.constellation,
    ])
  )
  // a member's requirement is KQM's ER target only (its Optimize tab's stat filters are not KQM's)
  const baseFilters = Object.fromEntries(
    members.map(({ characterKey }) => [
      characterKey,
      {
        [JSON.stringify(['basic', 'enerRech_'])]: [
          { value: kqmEnergyRequirement(kqm, characterKey), disabled: false },
        ],
      },
    ])
  ) as Partial<Record<CharacterKey, StatFilters>>
  const bonusStats = teamOptBonusStats(teamOpt, keys)
  const spaces = new Map(
    optimized.map((m) => {
      const space = memberSpace(m, kqm)
      const weapons = space.weapons.filter(
        (w) => (lockedOnce.get(w.key) ?? m.characterKey) === m.characterKey
      )
      return [m.characterKey, { ...space, weapons }]
    })
  )
  for (const [ck, { weapons }] of spaces)
    if (!weapons.length)
      throw new Error(
        `Select another weapon for ${ck} in KQM settings: its only one is locked for another member.`
      )
  // (members refitted: their weapons and sets as they were, their main stats free; the others
  // keep their builds)
  const refitted =
    from && only !== undefined
      ? new Set<CharacterKey>(typeof only === 'string' ? [only] : only)
      : undefined
  const lockRefitSpace = (k: CharacterKey, build: KqmBuild) => {
    const space = spaces.get(k)
    if (!space) return
    const sets = Object.entries(build.sets) as [ArtifactSetKey, number][]
    const matched = space.weapons.filter(
      (w) =>
        w.key === build.weapon.key && w.refinement === build.weapon.refinement
    )
    spaces.set(k, {
      ...space,
      weapons: matched.length ? matched : [build.weapon],
      four: sets.filter(([, n]) => n >= 4).map(([s]) => s),
      two: sets.filter(([, n]) => n === 2).map(([s]) => s),
    })
  }
  for (const k of refitted ?? []) {
    const build = from?.[k]
    if (build) lockRefitSpace(k, build)
  }
  const keptMembers = new Set<CharacterKey>()
  if (from && spaceLimits) {
    for (const [k, limit] of Object.entries(spaceLimits) as [
      CharacterKey,
      NonNullable<KqmRunArgs['spaceLimits']>[CharacterKey],
    ][]) {
      if (!limit || !from[k]) continue
      if (limit === 'keep') {
        keptMembers.add(k)
        continue
      }
      const space = spaces.get(k)
      if (!space) continue
      const build = from[k]!
      const buildSets = Object.entries(build.sets) as [ArtifactSetKey, number][]
      let nextWeapons = space.weapons
      if (limit.weapons?.length) {
        const allow = new Set(
          [build.weapon, ...limit.weapons].map(
            (w) => `${w.key}@${w.refinement}`
          )
        )
        const filtered = space.weapons.filter(
          (w) =>
            allow.has(`${w.key}@${w.refinement}`) ||
            (limit.keepTeamEnergyWeapons &&
              (isFavonius(w.key) ||
                isCalcEnergyWeapon(w.key) ||
                teamWeapon(w.key))) ||
            (limit.keepErWeapons &&
              getWeaponStat(w.key)?.subStat?.type === 'enerRech_')
        )
        if (filtered.length) nextWeapons = filtered
      }
      let nextFour = space.four
      if (limit.four) {
        const allow = new Set([
          ...limit.four,
          ...buildSets.filter(([, n]) => n >= 4).map(([s]) => s),
        ])
        nextFour = space.four.filter(
          (s) =>
            allow.has(s) ||
            (limit.keepTeamSets && teamSet(s)) ||
            (limit.keepErWeapons &&
              (s === 'EmblemOfSeveredFate' || s === 'TheExile'))
        )
      }
      let nextTwo = space.two
      if (limit.two) {
        const allow = new Set([
          ...limit.two,
          ...buildSets.filter(([, n]) => n === 2).map(([s]) => s),
        ])
        nextTwo = space.two.filter(
          (s) =>
            allow.has(s) ||
            (limit.keepTeamSets && teamSet(s)) ||
            (limit.keepErWeapons &&
              (s === 'EmblemOfSeveredFate' || s === 'TheExile'))
        )
      }
      spaces.set(k, {
        ...space,
        weapons: nextWeapons,
        four: nextFour,
        two: nextTwo,
      })
    }
  }
  // (a pick after a quick run searches that run's contenders, and the picked weapon and sets)
  const rootOut = kqm.fullSearch
    ? undefined
    : (comparison?.result.screenedOut ?? seedScreenedOut)
  for (const [k, out] of Object.entries(rootOut ?? {}) as [
    CharacterKey,
    { weapons: KqmWeapon[]; sets: ArtifactSetKey[] },
  ][]) {
    const space = spaces.get(k)
    if (!space) continue
    const pick = k === comparison?.characterKey ? comparison : undefined
    const out1 = new Set(
      out.weapons
        .filter(
          (w) =>
            w.key !== pick?.weapon.key ||
            w.refinement !== pick?.weapon.refinement
        )
        .map((w) => `${w.key}@${w.refinement}`)
    )
    const outSets = new Set(out.sets.filter((set) => !pick?.sets[set]))
    spaces.set(k, {
      ...space,
      weapons: space.weapons.filter(
        (w) => !out1.has(`${w.key}@${w.refinement}`)
      ),
      four: space.four.filter((set) => !outSets.has(set)),
      two: space.two.filter((set) => !outSets.has(set)),
    })
  }
  /**
   * The weapons a member may take with the others' builds in `state`: not a one-copy weapon
   * (`KQM_ONE_COPY`: a quest reward like Exaiphanes' Blade) another member already has
   */
  const weaponsFor = (
    ck: CharacterKey,
    state: Partial<Record<CharacterKey, KqmBuild>>
  ) => {
    const all = spaces.get(ck)?.weapons ?? []
    const taken = new Set(
      Object.entries(state)
        .filter(
          ([k, b]) => k !== ck && b && KQM_ONE_COPY.includes(b.weapon.key)
        )
        .map(([, b]) => b!.weapon.key)
    )
    return taken.size ? all.filter((w) => !taken.has(w.key)) : all
  }
  /** The sets and weapons a member's search may give it (see `SimGear.candidates`) */
  const candidatesOf = (ck: CharacterKey) => {
    const space = spaces.get(ck)
    return {
      sets: [...new Set([...(space?.four ?? []), ...(space?.two ?? [])])],
      weapons: [...new Set((space?.weapons ?? []).map((w) => w.key))],
    }
  }
  // the weapon and set effects nobody set up, by rule; KQM mode's own (`conditionalOverrides`)
  // over them (the members' own switches for their gear play no part: `ownBuild`)
  // (from what the members do in the rotation: again when it is played differently)
  const ruleConditionals = () => {
    const ctx = kqmRuleConditionals(database, teamId, {
      attacks: attacksNow(),
      rotationTime: played ? undefined : teamOpt.rotationTime,
    })
    return {
      ctx,
      extra: Object.fromEntries(
        Object.entries(ctx).map(([k, v]) => [k, v!.conditional])
      ) as Partial<Record<CharacterKey, IConditionalValues>>,
    }
  }
  let { ctx: ctxConditionals, extra: extraConditionals } = ruleConditionals()
  const conditionalOverrides = kqm.passives

  const builds: Partial<Record<CharacterKey, KqmBuild>> = comparison
    ? structuredClone(comparison.result.builds)
    : {}
  if (!comparison)
    for (const m of optimized) {
      const space = spaces.get(m.characterKey)!
      const start = from?.[m.characterKey]
      const standard = standardOf(m.characterKey)
      // (another run's build, while its weapon is allowed here and its standard the same)
      builds[m.characterKey] =
        start &&
        kqmStandardOf(start.standard) === standard &&
        space.weapons.some(
          (w) =>
            w.key === start.weapon.key &&
            w.refinement === start.weapon.refinement
        )
          ? structuredClone(start)
          : startBuild(space, standard)
    }

  const gearOf = (state: Partial<Record<CharacterKey, KqmBuild>>) => {
    const arts: Partial<Record<CharacterKey, Data>> = {}
    const weapons: Partial<Record<CharacterKey, ICachedWeapon>> = {}
    for (const [ck, b] of Object.entries(state) as [CharacterKey, KqmBuild][]) {
      arts[ck] = kqmArtData(b)
      weapons[ck] = kqmWeaponData(b.weapon, ck)
    }
    return { arts, weapons }
  }
  // (every member has a KQM build in `state`: its weapon is the one counted)
  const filtersFor = (
    state: Partial<Record<CharacterKey, KqmBuild>>,
    settings = calculator
  ) => {
    const relief = kqmEnergyRelief(
      Object.values(state).map((b) => b!.weapon.key),
      teamOpt
    )
    const calculated = settings
      ? calculateEnergyRecharge(
          keys,
          settings,
          Object.fromEntries(
            Object.entries(state).map(([ck, b]) => [ck, b!.weapon.key])
          ),
          Object.fromEntries(
            Object.entries(state).map(([ck, b]) => [ck, b!.weapon.refinement])
          ),
          Object.fromEntries(
            Object.entries(state).map(([ck, b]) => [ck, b!.sets])
          )
        )
      : undefined
    if (calculated?.errors.length) throw new Error(calculated.errors.join(' '))
    const targets = calculated && solverEnergyTargets(calculated)
    return Object.fromEntries(
      Object.entries(baseFilters).map(([ck, f]) => [
        ck,
        targets
          ? {
              ...f,
              [JSON.stringify(['basic', 'enerRech_'])]: [
                {
                  value: targets[ck as CharacterKey]!,
                  disabled: false,
                },
              ],
            }
          : withEnergyRelief(f ?? {}, relief[ck as CharacterKey] ?? 0),
      ])
    ) as Partial<Record<CharacterKey, StatFilters>>
  }

  /**
   * The teammates whose requirements change when `ck` holds `weapon` instead of its weapon in
   * `state` (an energy weapon: Favonius particles, a weapon's energy in the ER calculator or in
   * KQM's weapon window)
   */
  const affectedBy = async (
    ck: CharacterKey,
    weapon: KqmWeapon,
    state: Partial<Record<CharacterKey, KqmBuild>>
  ) => {
    const own = state[ck]
    if (!own || own.weapon.key === weapon.key) return []
    const candidate = { ...state, [ck]: { ...own, weapon } }
    const before = filtersFor(
      state,
      candidateCalculator(await sacrificialPlay(state))
    )
    const after = filtersFor(
      candidate,
      candidateCalculator(await sacrificialPlay(candidate))
    )
    return optimized
      .map((m) => m.characterKey)
      .filter(
        (j) =>
          j !== ck && JSON.stringify(before[j]) !== JSON.stringify(after[j])
      )
  }

  /**
   * `build` for `ck` in `state`, with the teammates whose requirements its weapon changes searched
   * again (their weapons and sets kept): their artifacts then use the ER it frees, or make up
   * what it no longer gives. Their new builds, and the team's score with them; undefined when its
   * weapon changes nobody's requirement.
   */
  const settleTeammates = async (
    ck: CharacterKey,
    build: KqmBuild,
    state: Partial<Record<CharacterKey, KqmBuild>>,
    counter?: Counter
  ): Promise<
    { team: Partial<Record<CharacterKey, KqmBuild>>; score: Score } | undefined
  > => {
    const affected = await affectedBy(ck, build.weapon, state)
    if (!affected.length) return undefined
    const next = { ...state, [ck]: build }
    const team: Partial<Record<CharacterKey, KqmBuild>> = {}
    let score: Score | undefined
    for (const j of affected) {
      const own = next[j]!
      const problem = await problemFor(j, own.weapon, next)
      if (!problem) continue
      const current = scoreOf(problem, kqmValues(own))
      const [top] = await searchArtifacts(j, own.weapon, next, {
        setsList: [own.sets],
        setsKept: 1,
        counter,
      })
      if (top && better(top.score, current)) {
        next[j] = top.build
        team[j] = top.build
        score = top.score
      } else score = current
    }
    return score ? { team, score } : undefined
  }

  // a comparison takes its run's work (see `lastWork`), as the rotation plays now
  const root = comparison
    ? (rootOf.get(comparison.result) ?? comparison.result)
    : undefined
  // (a run's own too: a play switched back to finds its problems)
  const runPlays = new Map<string, KqmWork>()
  const workFor = (key: string): KqmWork => {
    const fresh = () => ({ problems: new Map(), searches: new Map() })
    if (root && lastWork?.root !== root)
      lastWork = { root, byPlayed: new Map() }
    const byPlayed = root ? lastWork!.byPlayed : runPlays
    const found = byPlayed.get(key)
    if (found) {
      // (the latest used last)
      byPlayed.delete(key)
      byPlayed.set(key, found)
      return found
    }
    const work = fresh()
    byPlayed.set(key, work)
    while (byPlayed.size > WORK_PLAYS_KEPT)
      byPlayed.delete(byPlayed.keys().next().value!)
    return work
  }
  // (a new run drops the last one's: problems are large; concurrent refits keep it intact)
  if (!comparison && !refitted) lastWork = undefined
  // the work is for the members as they are set up (a member's settings changed since the run:
  // none of it), and for the rotation as played
  const teamStamp = JSON.stringify(
    members.map((m) => [m.teamChar, m.loadoutDatum])
  )
  const workKey = (p: KqmPlayed | undefined) => `${teamStamp}\n${playedKey(p)}`
  let work = workFor(workKey(played))

  // (the sets a member's problem holds the effects of: its space's, fewer once narrowed)
  const spaceSets = new WeakMap<
    MemberSpace,
    { sets: Set<string>; id: string }
  >()
  const setsOf = (ck: CharacterKey) => {
    const space = spaces.get(ck)
    if (!space) return undefined
    let found = spaceSets.get(space)
    if (!found) {
      const sets = new Set<string>([...space.four, ...space.two])
      found = { sets, id: [...sets].sort().join(',') }
      spaceSets.set(space, found)
    }
    return found
  }
  /** The team's damage as a function of `ck`'s artifacts, with `weapon` on it, the others as in `state` */
  const problemKey = (
    ck: CharacterKey,
    weapon: KqmWeapon,
    state: Partial<Record<CharacterKey, KqmBuild>>
  ) =>
    `${ck}|${weapon.key}@${weapon.refinement}|${Object.entries(state)
      .filter(([k]) => k !== ck)
      .map(([k, b]) => `${k}=${buildId(b!)}`)
      .sort()
      .join(';')}|${setsOf(ck)?.id ?? ''}`
  const builder = inline ? undefined : builders?.builder(database, isCancelled)
  const problemFor = (
    ck: CharacterKey,
    weapon: KqmWeapon,
    state: Partial<Record<CharacterKey, KqmBuild>>
  ): Promise<Problem | undefined> => {
    const cacheKey = problemKey(ck, weapon, state)
    const problemCache = work.problems
    const kept = problemCache.get(cacheKey)
    if (kept) {
      // (the latest used are the last dropped)
      problemCache.delete(cacheKey)
      problemCache.set(cacheKey, kept)
      return kept
    }
    const withWeapon = { ...state, [ck]: { ...state[ck]!, weapon } }
    const baseAttacks = attacksNow()
    const baseCalculator = calculator
    const candidatePlay = sacrificialPlay(withWeapon)
    const problem = (async () => {
      const candidate = await candidatePlay
      if (isCancelled()) throw new TeamOptCancelled()
      const settings = candidate
        ? candidateCalculator(candidate)
        : baseCalculator
      const filters = filtersFor(withWeapon, settings)
      const { arts, weapons } = gearOf(withWeapon)
      delete arts[ck]
      const problemSettings = {
        dyn: ck,
        arts,
        attacks: kqmProblemAttacks(
          candidate?.attacks ?? baseAttacks,
          ck,
          withWeapon,
          setsOf(ck)?.sets
        ),
        statFilters: settings ? filters : { [ck]: filters[ck] ?? {} },
        weapons,
        extraConditionals,
        conditionalOverrides,
        ...kqmOwnSettings(kqm),
        characters,
        onField: teamOpt.onField,
        bonusStats,
      }
      const built = !builder
        ? Promise.resolve(
            buildKqmProblem(database, teamId, gender, problemSettings)
          )
        : builder.build(teamId, gender, problemSettings)
      const b = await built
      return b && compile(b, standardOf(ck))
    })()
    // (one that failed is built again when asked for again; a wait that was cancelled is no error)
    problem.catch(() => {
      if (problemCache.get(cacheKey) === problem) problemCache.delete(cacheKey)
    })
    // (the oldest go first: a problem is large compiled code)
    while (problemCache.size >= PROBLEMS_KEPT)
      problemCache.delete(problemCache.keys().next().value!)
    problemCache.set(cacheKey, problem)
    return problem
  }

  // Progress: a member's search is a unit, a member's rankings 2.5 (every weapon and every set
  // tried, the teammates searched again for the energy weapons); two rounds are expected (one to
  // find the builds, one to confirm them), a third is added when the second changes one
  const steps = optimized.length
  const rankedMembers = comparison
    ? optimized.filter((m) => m.characterKey === comparison.characterKey)
    : from || skipRankings
      ? []
      : optimized
  const RANK_UNITS = 2.5
  // The rankings may find a better build, then more rounds and rankings follow (`ADOPT_PASSES`):
  // the line stops short of the end until they are known (`CEILINGS`, by pass), and the room left
  // is what they fill. With none, the run ends there.
  const CEILINGS = [0.7, 0.88]
  const ceilingOf = (pass: number) =>
    comparison ||
    from ||
    skipRankings ||
    maxRounds === 0 ||
    pass >= ADOPT_PASSES
      ? 1
      : (CEILINGS[pass] ?? 1)
  let ceiling = ceilingOf(0)
  let improving = false
  let plannedRounds = Math.min(maxRounds, 2)
  let tried = 0
  let shown = 0
  // when more work is planned (another round), the rest of the line is shared out from where
  // it is, so that it keeps moving instead of waiting for the estimate to catch up
  let rebase = { shown: 0, units: 0, total: 0, ceiling }
  const emit = (
    step: Omit<KqmStep, 'maxRounds' | 'progress' | 'tried'>,
    units: number
  ) => {
    const total = plannedRounds * steps + RANK_UNITS * rankedMembers.length
    if (total !== rebase.total || ceiling !== rebase.ceiling)
      rebase = { shown, units, total, ceiling }
    const left = total - rebase.units
    const progress =
      left > 0
        ? rebase.shown +
          ((ceiling - rebase.shown) * (units - rebase.units)) / left
        : ceiling
    shown = Math.max(shown, Math.min(ceiling, progress))
    return onStep?.({
      ...step,
      ...(improving && step.phase === 'search' && { improving: true }),
      maxRounds,
      progress: shown,
      tried,
    })
  }
  const cancelled = (e: unknown) =>
    e instanceof KqmSearchCancelled ? new TeamOptCancelled() : e

  /** A set's search (main stats and rolls), in a worker; each one once per run */
  const setSearches = new Map<string, Promise<KqmSetSearch | undefined>>()
  interface Counter {
    done: number
    total: number
    onDone?: () => void
  }
  const setSearch = (
    ck: CharacterKey,
    problem: Problem,
    sets: KqmSets,
    counter?: Counter
  ) => {
    const key = `${problem.spec.id}|${kqmSetsId(sets)}`
    let search = setSearches.get(key)
    // (searched before, in the run or an earlier comparison)
    if (!search && work.searches.has(key)) {
      search = Promise.resolve(work.searches.get(key))
      setSearches.set(key, search)
    }
    if (!search) {
      const task: KqmSetTask = {
        problem: problem.spec,
        local: problem,
        sets,
        mains: spaces.get(ck)!.mains,
        ...(mainsSearched !== undefined && { mainsSearched }),
      }
      const { searches } = work
      const rawSearch = inline
        ? Promise.resolve(
            searchSet(problem, sets, task.mains, kqmMainValues(), mainsSearched)
          )
        : queueKqmSetTasks([task], kqmMainValues(), isCancelled)[0]
      search = rawSearch.then((r) => {
        tried += r?.tried ?? 0
        // (kept for the comparisons after; the oldest go first)
        searches.set(key, r)
        if (searches.size > SEARCHES_KEPT)
          searches.delete(searches.keys().next().value!)
        return r
      })
      // (a search nobody waits for any more, after a cancel, is no error)
      search.catch(() => undefined)
      setSearches.set(key, search)
    }
    if (counter) {
      counter.total++
      search.then(
        () => {
          counter.done++
          counter.onDone?.()
        },
        () => undefined
      )
    }
    return search
  }

  /**
   * The best sets, main stats and rolls for `ck` with `weapon` (sets limited to `setsList` if
   * given): the sets screened here, each one's main stats and rolls searched in the workers
   */
  const searchArtifacts = async (
    ck: CharacterKey,
    weapon: KqmWeapon,
    state: Partial<Record<CharacterKey, KqmBuild>>,
    {
      setsList,
      setsKept = SETS_SEARCHED,
      counter,
    }: { setsList?: KqmSets[]; setsKept?: number; counter?: Counter } = {}
  ): Promise<{ build: KqmBuild; score: Score }[]> => {
    const problem = await problemFor(ck, weapon, state)
    return problem
      ? searchWith(ck, weapon, state, problem, { setsList, setsKept, counter })
      : []
  }
  /** `searchArtifacts` with the problem at hand (its searches queued now) */
  const searchWith = (
    ck: CharacterKey,
    weapon: KqmWeapon,
    state: Partial<Record<CharacterKey, KqmBuild>>,
    problem: Problem,
    {
      setsList,
      setsKept = SETS_SEARCHED,
      counter,
    }: { setsList?: KqmSets[]; setsKept?: number; counter?: Counter } = {}
  ): Promise<{ build: KqmBuild; score: Score }[]> => {
    const space = spaces.get(ck)!
    const current = state[ck]!
    const evalPick = (sets: KqmSets, mains: KqmMains) =>
      scoreOf(
        problem,
        kqmValues({
          sets,
          mains,
          rolls: cappedRolls(current.rolls, mains, current.standard),
          standard: current.standard,
        })
      )
    const combos = setsList ?? setCombos(problem, space, current)
    // sets screened with the current main stats and rolls
    const screened = combos
      .map((sets) => ({ sets, score: evalPick(sets, current.mains) }))
      .sort((a, b) => compareScores(a.score, b.score))
      .slice(0, setsKept)
    return Promise.all(
      screened.map(({ sets }) => setSearch(ck, problem, sets, counter))
    ).then((found) =>
      found
        .flatMap((r, i) =>
          r
            ? [
                {
                  build: {
                    weapon,
                    sets: screened[i].sets,
                    mains: r.mains,
                    rolls: r.rolls,
                    ...(problem.standard !== 'kqms' && {
                      standard: problem.standard,
                    }),
                    ...(r.layout && { layout: r.layout }),
                  },
                  score: r.score,
                },
              ]
            : []
        )
        .sort((a, b) => compareScores(a.score, b.score))
    )
  }

  /**
   * 4-piece sets, and 2+2 of the best 2-piece bonuses: sets with the same bonus are one class
   * (named by the best-known set), paired with another class or with a second set of its own (two
   * 2-piece ATK sets stack: Gladiator's Finale + Shimenawa's Reminiscence)
   */
  const setCombos = (
    problem: Problem,
    space: MemberSpace,
    current: KqmBuild
  ): KqmSets[] => {
    const { rolls, standard } = current
    const value = (sets: KqmSets) =>
      scoreOf(
        problem,
        kqmValues({ sets, mains: current.mains, rolls, standard })
      ).total
    const none = value({})
    const scored = space.two
      .map((k) => ({ k, v: value({ [k]: 2 }) }))
      .sort((a, b) => b.v - a.v || pref(a.k) - pref(b.k))
    const classes: { v: number; sets: ArtifactSetKey[] }[] = []
    for (const x of scored) {
      const same = classes.find(
        (c) => Math.abs(c.v - x.v) <= 1e-9 * Math.abs(x.v)
      )
      if (same) same.sets.push(x.k)
      else classes.push({ v: x.v, sets: [x.k] })
    }
    const kept = classes.slice(0, TWO_PIECE_CLASSES)
    return [
      ...space.four.map((k) => ({ [k]: 4 }) as KqmSets),
      ...kept.flatMap((a, i) => [
        // (a bonus worth nothing to the member is not doubled)
        ...(a.sets.length > 1 && a.v > none + 1e-9 * Math.abs(none)
          ? [{ [a.sets[0]]: 2, [a.sets[1]]: 2 } as KqmSets]
          : []),
        ...kept
          .slice(i + 1)
          .map((b) => ({ [a.sets[0]]: 2, [b.sets[0]]: 2 }) as KqmSets),
      ]),
    ]
  }

  /**
   * One member's step: weapons screened with its current artifacts, then the best few searched
   * (all at once, in the workers; its current weapon's search starts first, while the others are
   * screened)
   */
  const memberStep = async (
    ck: CharacterKey,
    state: Partial<Record<CharacterKey, KqmBuild>>,
    report: (
      stage: 'weapons' | 'artifacts',
      done: number,
      total: number
    ) => void,
    /** Work for this thread while the workers search (it stops once they are done) */
    whileSearching?: (done: () => boolean) => Promise<void>
  ) => {
    const current = state[ck]!
    const counter: Counter = { done: 0, total: 0 }
    const searches = new Map<string, ReturnType<typeof searchArtifacts>>()
    // (the weapons' problems, as they come: their searches are then queued at once)
    const built = new Map<string, Problem>()
    const search = (weapon: KqmWeapon) => {
      const id = `${weapon.key}@${weapon.refinement}`
      let found = searches.get(id)
      if (!found) {
        const problem = built.get(id)
        found = problem
          ? searchWith(ck, weapon, state, problem, { counter })
          : searchArtifacts(ck, weapon, state, { counter })
        searches.set(id, found)
      }
      return found
    }
    if (weaponsFor(ck, state).some((w) => w.key === current.weapon.key))
      search(current.weapon).catch(() => undefined)
    // The workers are free while the weapons are tried here: each weapon's search with the current
    // sets starts as soon as it is tried (so that at the end no weapon in the member's ranking,
    // each weapon with the chosen sets, beats the chosen build), and a weapon's full search as
    // soon as it is among the best few so far (most of them stay)
    const withCurrentSets: ReturnType<typeof searchArtifacts>[] = []
    const screened: { weapon: KqmWeapon; score: Score }[] = []
    const allowed = weaponsFor(ck, state)
    // (all of them asked for now: the builders build several at once)
    const problems = allowed.map((weapon) => problemFor(ck, weapon, state))
    for (const p of problems) p.catch(() => undefined)
    for (const [i, weapon] of allowed.entries()) {
      await tick()
      report('weapons', i, allowed.length)
      const problem = await problems[i]
      if (!problem) continue
      built.set(`${weapon.key}@${weapon.refinement}`, problem)
      const score = scoreOf(problem, kqmValues(current))
      screened.push({ weapon, score })
      const found = searchWith(ck, weapon, state, problem, {
        setsList: [current.sets],
        setsKept: 1,
        counter,
      })
      found.catch(() => undefined)
      withCurrentSets.push(found)
      if (
        screened.filter((s) => better(s.score, score)).length < WEAPONS_SEARCHED
      )
        search(weapon).catch(() => undefined)
    }
    tried += allowed.length
    screened.sort((a, b) => compareScores(a.score, b.score))
    weaponScreens.set(ck, screened)
    const weapons = screened.slice(0, WEAPONS_SEARCHED).map((s) => s.weapon)
    if (
      allowed.some((w) => w.key === current.weapon.key) &&
      !weapons.some((w) => w.key === current.weapon.key)
    )
      weapons.push(current.weapon)
    const found = weapons.map(search)
    counter.onDone = () => report('artifacts', counter.done, counter.total)
    report('artifacts', counter.done, counter.total)
    const all = Promise.all([...found, ...withCurrentSets])
    let finished = false
    all.then(
      () => {
        finished = true
      },
      () => {
        finished = true
      }
    )
    await whileSearching?.(() => finished)
    let best: { build: KqmBuild; score: Score } | undefined
    for (const [top] of await all)
      if (top && (!best || better(top.score, best.score))) best = top
    return best
  }

  /**
   * While a member's artifacts are searched (in the workers), this thread builds the next
   * member's problems as if this member's build stays: it usually does once the builds have
   * settled, and then the next step finds them built
   */
  const prebuild =
    (ck: CharacterKey, state: Partial<Record<CharacterKey, KqmBuild>>) =>
    async (done: () => boolean) => {
      const space = spaces.get(ck)
      if (!space) return
      for (const weapon of space.weapons) {
        await yieldTask()
        if (done() || isCancelled()) return
        await problemFor(ck, weapon, state).catch(() => undefined)
      }
    }

  const rankings: Partial<Record<CharacterKey, KqmRanking>> = {}

  // A quick search (not `TeamOptKqm.fullSearch`): after the first round each member keeps its contenders,
  // the weapons and sets near its best besides its build's and the ones that give the team
  // something; the later rounds, the replays' candidates and the rankings use only them (a
  // comparison or a refit searches what its run allows)
  const quick = !kqm.fullSearch && !comparison && (!from || !!skipRankings)
  let narrowed = false
  const weaponScreens = new Map<
    CharacterKey,
    { weapon: KqmWeapon; score: Score }[]
  >()
  const screenedOut: NonNullable<KqmResult['screenedOut']> = {}
  const narrowToContenders = async () => {
    narrowed = true
    const weaponId = (w: KqmWeapon) => `${w.key}@${w.refinement}`
    for (const { characterKey: ck } of optimized) {
      const space = spaces.get(ck)
      const build = builds[ck]
      if (!space || !build) continue
      const problem = await problemFor(ck, build.weapon, builds)
      if (!problem) continue
      const value = (sets: KqmSets) =>
        scoreOf(problem, kqmValues({ ...build, sets }))
      // (a weapon or set that gives the team Energy stays: what it frees teammates is found when
      // they are searched again)
      const screen = weaponScreens.get(ck) ?? []
      const keptWeapons = new Set(
        screen.length
          ? [
              ...contendersOf(
                screen.map((s) => ({
                  item: weaponId(s.weapon),
                  score: s.score,
                })),
                QUICK_WEAPONS
              ),
              weaponId(build.weapon),
              ...space.weapons
                .filter(
                  (w) =>
                    isFavonius(w.key) ||
                    isCalcEnergyWeapon(w.key) ||
                    teamWeapon(w.key)
                )
                .map(weaponId),
            ]
          : space.weapons.map(weaponId)
      )
      const four = space.four
        .map((k) => ({ item: k, score: value({ [k]: 4 }) }))
        .sort(
          (a, b) =>
            compareScores(a.score, b.score) || pref(a.item) - pref(b.item)
        )
      // (2-piece bonuses alike count once, as in `setCombos`: two sets of each kept, for its 2+2)
      const classes: { v: number; sets: ArtifactSetKey[] }[] = []
      for (const x of space.two
        .map((k) => ({ k, v: value({ [k]: 2 }).total }))
        .sort((a, b) => b.v - a.v || pref(a.k) - pref(b.k))) {
        const same = classes.find(
          (c) => Math.abs(c.v - x.v) <= 1e-9 * Math.abs(x.v)
        )
        if (same) same.sets.push(x.k)
        else classes.push({ v: x.v, sets: [x.k] })
      }
      // (the team's sets too: one may be handed over to this member later)
      const held = optimized.flatMap(
        ({ characterKey: k }) =>
          Object.keys(builds[k]?.sets ?? {}) as ArtifactSetKey[]
      )
      const shared = [...space.four, ...space.two].filter(teamSet)
      const keptFour = new Set<ArtifactSetKey>([
        ...contendersOf(four, QUICK_FOUR),
        ...held,
        ...shared,
        ...space.four.filter((k) => k === 'TheExile'),
      ])
      const keptTwo = new Set([
        ...classes
          .slice(0, QUICK_TWO_CLASSES)
          .flatMap((c) => c.sets.slice(0, 2)),
        ...held,
        ...shared,
      ])
      spaces.set(ck, {
        ...space,
        weapons: space.weapons.filter((w) => keptWeapons.has(weaponId(w))),
        four: space.four.filter((k) => keptFour.has(k)),
        two: space.two.filter((k) => keptTwo.has(k)),
      })
      screenedOut[ck] = {
        weapons: space.weapons.filter((w) => !keptWeapons.has(weaponId(w))),
        sets: [...new Set([...space.four, ...space.two])].filter(
          (k) => !keptFour.has(k) && !keptTwo.has(k)
        ),
      }
    }
  }

  // Rounds of member steps (each member's search with the others' builds fixed), until no
  // build changes. A step is skipped when its result is known: its last one changed nothing and
  // no other build changed since.
  let rounds = 0
  let changes = 0
  let lastDescendScore: Score | undefined
  const descendUnmet: Partial<Record<CharacterKey, boolean>> = {}
  const lastChange: Partial<Record<CharacterKey, number>> = {}
  const settled: Partial<Record<CharacterKey, number>> = {}
  /** Rounds `first` to `last` at most, until one changes no build */
  const descend = async (first: number, last: number) => {
    for (let round = first; round <= last; round++) {
      rounds = round
      let changed = false
      for (const [i, m] of optimized.entries()) {
        const ck = m.characterKey
        // (members refitted or kept: the others keep their builds)
        if ((refitted && !refitted.has(ck)) || keptMembers.has(ck)) continue
        const base = (round - 1) * steps + i
        await emit(
          { phase: 'search', round, step: i + 1, steps, characterKey: ck },
          base
        )
        if (isCancelled()) throw new TeamOptCancelled()
        const known =
          settled[ck] !== undefined &&
          optimized.every(
            ({ characterKey: other }) =>
              other === ck || (lastChange[other] ?? 0) <= settled[ck]!
          )
        if (
          known &&
          weaponsFor(ck, builds).some((w) => w.key === builds[ck]!.weapon.key)
        )
          continue
        const before = builds[ck]!
        const problem = await problemFor(ck, before.weapon, builds)
        // (a one-copy weapon another member has: any allowed build replaces it)
        const conflict = !weaponsFor(ck, builds).some(
          (w) => w.key === before.weapon.key
        )
        const beforeScore =
          problem && !conflict ? scoreOf(problem, kqmValues(before)) : undefined
        // (from the second round, when builds mostly stay: see `prebuild`)
        const next = optimized[(i + 1) % steps].characterKey
        const best = await memberStep(
          ck,
          builds,
          (stage, done, total) =>
            emit(
              {
                phase: 'search',
                round,
                step: i + 1,
                steps,
                characterKey: ck,
                stage,
                done,
                total,
              },
              base +
                // (trying the weapons builds a problem for each: most of a step's time)
                (stage === 'weapons'
                  ? 0.75 * (total ? done / total : 0)
                  : 0.75 + 0.25 * (total ? done / total : 0))
            ),
          round > 1 && next !== ck ? prebuild(next, builds) : undefined
        )
        if (
          best &&
          (!beforeScore || better(best.score, beforeScore)) &&
          buildId(best.build) !== buildId(before)
        ) {
          changed = true
          builds[ck] = best.build
          lastDescendScore = best.score
          descendUnmet[ck] = best.score.deficit > DEFICIT_TOL
          lastChange[ck] = ++changes
          delete settled[ck]
        } else {
          if (best && (!beforeScore || better(best.score, beforeScore))) {
            builds[ck] = best.build
            lastDescendScore = best.score
            descendUnmet[ck] = best.score.deficit > DEFICIT_TOL
          } else if (beforeScore) {
            lastDescendScore = beforeScore
            descendUnmet[ck] = beforeScore.deficit > DEFICIT_TOL
          }
          settled[ck] = changes
        }
      }
      if (quick && !narrowed) await narrowToContenders()
      if (!changed) break
      if (round === plannedRounds && round < last) plannedRounds++
    }
    plannedRounds = rounds
  }

  /** Each ranked member's rankings: each list varies one item, the rest of the team fixed */
  const rankAll = async () => {
    // Each list varies one item; the selected weapon/set and every teammate stay fixed. The
    // members are ranked together, their searches in the workers.
    const rankBase = rounds * steps
    // The options ranked (every set with the member's weapon, every weapon with its sets), all
    // known before any is searched: the count's total stays. A weapon's weighs more in the
    // progress (`WEAPON_OPTION`).
    const count = { done: 0, total: 0, weighed: 0, weight: 0 }
    const rankedDone = new Set<CharacterKey>()
    const reportRanking = () =>
      emit(
        {
          phase: 'ranking',
          round: rounds,
          step: rankedDone.size,
          steps: rankedMembers.length,
          characterKey: (
            rankedMembers.find((m) => !rankedDone.has(m.characterKey)) ??
            rankedMembers[rankedMembers.length - 1]
          ).characterKey,
          done: count.done,
          total: count.total,
        },
        rankBase +
          RANK_UNITS *
            rankedMembers.length *
            (count.weight ? count.weighed / count.weight : 0)
      )
    const optionDone = (weight: number) => {
      count.done++
      count.weighed += weight
      return reportRanking()
    }
    const plans = new Map<
      CharacterKey,
      {
        problem: Problem
        allSets: KqmSets[]
        weapons: KqmWeapon[]
        /** where `weapons`' comparison-only ones start */
        compareFrom: number
      }
    >()
    const chosen = await Promise.all(
      rankedMembers.map(({ characterKey: ck }) =>
        problemFor(ck, builds[ck]!.weapon, builds)
      )
    )
    for (const [i, { characterKey: ck }] of rankedMembers.entries()) {
      await tick()
      const best = builds[ck]!
      const problem = chosen[i]
      if (!problem) continue
      const allSets = setCombos(problem, spaces.get(ck)!, best)
      if (!allSets.some((sets) => kqmSetsId(sets) === kqmSetsId(best.sets)))
        allSets.push(best.sets)
      const own = weaponsFor(ck, builds)
      // (then each weapon at the other refinements ticked for its group: compared, never built)
      const compared = own.flatMap((w) =>
        kqmCompareRefinements(w.key, kqm).map((refinement) => ({
          key: w.key,
          refinement,
        }))
      )
      const weapons = [...own, ...compared]
      plans.set(ck, { problem, allSets, weapons, compareFrom: own.length })
      count.total += allSets.length + weapons.length
      count.weight += allSets.length + WEAPON_OPTION * weapons.length
    }
    await reportRanking()
    const rankMember = async (
      ck: CharacterKey
    ): Promise<KqmRanking | undefined> => {
      const best = builds[ck]!
      const plan = plans.get(ck)
      if (!plan) return undefined
      const { problem, allSets, weapons, compareFrom } = plan
      // An option misses its requirements when it misses one the chosen build meets: one nobody
      // meets (another member's that no build of this one reaches) marks none of them
      const chosen = scoreOf(problem, kqmValues(best))
      const chosenCons = problem.run(kqmValues(best)).cons
      const chosenMeets = problem.mins.map((min, j) => chosenCons[j] >= min)
      const meetsAsChosen = (score: Score) =>
        score.deficit <= chosen.deficit + DEFICIT_TOL
      // (the rounds keep a build that a search from scratch may not find again: the row with the
      // member's own weapon and sets is that build then, never a worse one)
      const keptIfBetter = <T extends { build: KqmBuild; score: Score }>(
        top: T | undefined
      ) =>
        top &&
        top.build.weapon.key === best.weapon.key &&
        top.build.weapon.refinement === best.weapon.refinement &&
        kqmSetsId(top.build.sets) === kqmSetsId(best.sets) &&
        better(chosen, top.score)
          ? { build: best, score: chosen }
          : top
      const option = (
        r: {
          build: KqmBuild
          score: Score
          team?: Partial<Record<CharacterKey, KqmBuild>>
        },
        /** Its problem (with the teammates searched again for it, when it has some) */
        own: Problem | undefined
      ): KqmOption => {
        const cons = own?.run(kqmValues(r.build)).cons ?? []
        const shortfalls = (own?.mins ?? []).flatMap((min, j) =>
          cons[j] >= min || !chosenMeets[j]
            ? []
            : [{ path: own!.paths[j], value: cons[j], min }]
        )
        const unmet = !meetsAsChosen(r.score) || shortfalls.length > 0
        const team = r.team && Object.keys(r.team).length ? r.team : undefined
        return {
          ...r.build,
          total: r.score.total,
          unmet,
          ...(unmet && { shortfalls }),
          ...(team && { team }),
        }
      }
      // (a set's option is done when its search is)
      const setsSearched: Counter = {
        done: 0,
        total: 0,
        onDone: () => void optionDone(1),
      }
      const bySetsFound = searchArtifacts(ck, best.weapon, builds, {
        setsList: allSets,
        setsKept: allSets.length,
        counter: setsSearched,
      })
      bySetsFound.catch(() => undefined)
      const byWeaponFound: Promise<
        | {
            build: KqmBuild
            score: Score
            team?: Partial<Record<CharacterKey, KqmBuild>>
          }
        | undefined
      >[] = []
      for (const weapon of weapons) {
        await tick()
        const found = searchArtifacts(ck, weapon, builds, {
          setsList: [best.sets],
          setsKept: 1,
        }).then(async ([top]) => {
          if (!top) return top
          // (a weapon that changes a teammate's ER requirement: with that teammate's artifacts
          // searched again)
          const withTeam = await settleTeammates(ck, top.build, builds)
          return withTeam ? { ...top, ...withTeam } : top
        })
        found.catch(() => undefined)
        byWeaponFound.push(found)
      }
      // (an option with teammates searched again builds its own problem: one at a time, the
      // page drawn between them; a weapon's option is done once built)
      const optionsOf = async (
        found: readonly (Parameters<typeof option>[0] | undefined)[],
        weapons = false
      ) => {
        // (their problems asked for at once: built several at a time)
        const problems = found.map((top) =>
          top
            ? problemFor(ck, top.build.weapon, { ...builds, ...top.team })
            : undefined
        )
        for (const p of problems) p?.catch(() => undefined)
        const options: KqmOption[] = []
        for (const [i, top] of found.entries()) {
          if (top) {
            const own = await problems[i]
            await tick()
            const made = option(top, own)
            if (weapons && i >= compareFrom) made.compare = true
            options.push(made)
          }
          if (weapons) await optionDone(WEAPON_OPTION)
        }
        return options
      }
      const bySets = await optionsOf((await bySetsFound).map(keptIfBetter))
      // (sets with no search to wait for: done too)
      for (let n = setsSearched.done; n < allSets.length; n++) optionDone(1)
      const byWeapon = await optionsOf(
        (await Promise.all(byWeaponFound)).map(keptIfBetter),
        true
      )
      const order = (a: KqmOption, b: KqmOption) =>
        Number(a.unmet) - Number(b.unmet) || b.total - a.total
      const withCatchUp = async (options: KqmOption[]) => {
        options.sort(order)
        // (every option against the ranking's best: one measure that reads the same on every row)
        const best = options[0]
        for (let i = 1; i < options.length; i++) {
          await tick()
          const current = options[i]
          if (!best || current.unmet || best.unmet) continue
          const own = await problemFor(ck, current.weapon, {
            ...builds,
            ...current.team,
          })
          if (!own) continue
          current.behind = estimateKqmCatchUp(current, best.total, (values) => {
            const score = scoreOf(own, values)
            return { total: score.total, valid: meetsAsChosen(score) }
          })
        }
        return options
      }
      const ranking = {
        sets: await withCatchUp(bySets),
        weapons: await withCatchUp(byWeapon),
      }
      rankedDone.add(ck)
      await reportRanking()
      return ranking
    }
    const ranked = await Promise.all(
      rankedMembers.map((m) => rankMember(m.characterKey))
    )
    for (const [i, m] of rankedMembers.entries())
      if (ranked[i]) rankings[m.characterKey] = ranked[i]
  }

  /**
   * A ranked option better than its member's build (its member's search missed it: the sets it
   * screened left it out), the best such one over the team
   */
  const missedBest = async () => {
    let found:
      | {
          ck: CharacterKey
          build: KqmBuild
          gain: number
          team?: Partial<Record<CharacterKey, KqmBuild>>
        }
      | undefined
    for (const { characterKey: ck } of rankedMembers) {
      const own = builds[ck]!
      const problem = await problemFor(ck, own.weapon, builds)
      const ranking = rankings[ck]
      if (!problem || !ranking) continue
      const score = scoreOf(problem, kqmValues(own))
      const allowed = weaponsFor(ck, builds)
      for (const option of [...ranking.sets, ...ranking.weapons]) {
        // (unmet: it misses a requirement this build meets; compared only: not one to build)
        if (option.unmet || option.compare) continue
        if (!allowed.some((w) => w.key === option.weapon.key)) continue
        const gain = option.total / score.total - 1
        if (gain > 1e-9 && (!found || gain > found.gain)) {
          const { weapon, sets, mains, rolls, standard, layout, team } = option
          found = {
            ck,
            build: {
              weapon,
              sets,
              mains,
              rolls,
              ...(standard && { standard }),
              ...(layout && { layout }),
            },
            gain,
            team,
          }
        }
      }
    }
    return found
  }

  /**
   * A weapon and sets that only win together (see `PAIR_WEAPONS`): each member's best few ranked
   * weapons with its best few ranked sets, the pairs not ranked yet, searched in the workers; the
   * best one over the team that beats its member's build
   */
  const missedPair = async () => {
    let found:
      | {
          ck: CharacterKey
          build: KqmBuild
          gain: number
          team?: Partial<Record<CharacterKey, KqmBuild>>
        }
      | undefined
    const searches: Promise<void>[] = []
    for (const { characterKey: ck } of rankedMembers) {
      const own = builds[ck]!
      const problem = await problemFor(ck, own.weapon, builds)
      const ranking = rankings[ck]
      if (!problem || !ranking) continue
      const score = scoreOf(problem, kqmValues(own))
      const allowed = weaponsFor(ck, builds)
      const weapons = [
        ...new Map(
          ranking.weapons
            .filter(
              (o) =>
                !o.unmet &&
                !o.compare &&
                allowed.some((w) => w.key === o.weapon.key)
            )
            .map((o) => [`${o.weapon.key}@${o.weapon.refinement}`, o.weapon])
        ).values(),
      ].slice(0, PAIR_WEAPONS)
      const setsList = [
        ...new Map(
          ranking.sets
            .filter((o) => !o.unmet)
            .map((o) => [kqmSetsId(o.sets), o.sets])
        ).values(),
      ].slice(0, PAIR_SETS)
      for (const weapon of weapons) {
        // (the build's weapon with any set, and any weapon with the build's sets: ranked already)
        if (weapon.key === own.weapon.key) continue
        const pairs = setsList.filter(
          (sets) => kqmSetsId(sets) !== kqmSetsId(own.sets)
        )
        if (!pairs.length) continue
        const search = searchArtifacts(ck, weapon, builds, {
          setsList: pairs,
          setsKept: pairs.length,
        }).then(async (results) => {
          for (const { build, score: found1 } of results) {
            // (with the teammates whose ER requirement its weapon changes searched again)
            const withTeam = await settleTeammates(ck, build, builds)
            const s = withTeam?.score ?? found1
            if (!better(s, score)) continue
            const gain = s.total / score.total - 1
            if (gain > 1e-9 && (!found || gain > found.gain))
              found = { ck, build, gain, team: withTeam?.team }
          }
        })
        search.catch(() => undefined)
        searches.push(search)
      }
    }
    await Promise.all(searches)
    return found
  }

  /**
   * A 4-piece set handed to a teammate: the teammate wears it (its weapon kept,
   * its artifacts searched with it), then the member who wore it searches its own sets again
   * (its weapon kept). A set whose effect the team shares and does not stack (Heart of the
   * Furnace's) is worth most on whoever keeps it up, but one member's step never moves it: taking
   * it alone doubles it, giving it up alone loses it. The best such pair over the team that beats
   * the team's builds.
   */
  const missedHandoff = async () => {
    let found:
      | {
          ck: CharacterKey
          build: KqmBuild
          gain: number
          team?: Partial<Record<CharacterKey, KqmBuild>>
        }
      | undefined
    const searches: Promise<void>[] = []
    for (const { characterKey: from } of optimized) {
      const own = builds[from]!
      const [[set, count] = []] = Object.entries(own.sets)
      if (count !== 4) continue
      const problem = await problemFor(from, own.weapon, builds)
      if (!problem) continue
      const score = scoreOf(problem, kqmValues(own))
      for (const { characterKey: to } of optimized) {
        if (to === from) continue
        const theirs = builds[to]!
        if (theirs.sets[set as ArtifactSetKey] === 4) continue
        if (!spaces.get(to)?.four.includes(set as ArtifactSetKey)) continue
        const search = searchArtifacts(to, theirs.weapon, builds, {
          setsList: [own.sets],
          setsKept: 1,
        }).then(async ([taken]) => {
          if (!taken) return
          const next = { ...builds, [to]: taken.build }
          const [top] = await searchArtifacts(from, own.weapon, next)
          if (!top || !better(top.score, score)) return
          const gain = top.score.total / score.total - 1
          if (gain > 1e-9 && (!found || gain > found.gain))
            found = {
              ck: from,
              build: top.build,
              gain,
              team: { [to]: taken.build },
            }
        })
        search.catch(() => undefined)
        searches.push(search)
      }
    }
    await Promise.all(searches)
    return found
  }

  /**
   * The whole team's score in `state`: every member's requirements (their deficits added up),
   * then the team's damage
   */
  const teamScore = async (
    state: Partial<Record<CharacterKey, KqmBuild>>
  ): Promise<Score | undefined> => {
    let total = 0
    let deficit = 0
    for (const { characterKey: j } of optimized) {
      const build = state[j]
      const problem = build && (await problemFor(j, build.weapon, state))
      if (!build || !problem) return undefined
      const s = scoreOf(problem, kqmValues(build))
      deficit += s.deficit
      total = Math.max(total, s.total)
    }
    return { total, deficit }
  }

  /**
   * A Favonius handed to a teammate: the teammate takes its own Favonius, the member who held one
   * takes one of its best other weapons, and everyone's artifacts are searched again for the
   * Energy Recharge that moves. The particles of a Favonius lower every teammate's requirement,
   * so one member's step keeps it where it is even when it belongs on a support: a carry holding
   * it alone meets the team's requirements, giving it up alone misses them. The best such move
   * over the team that beats the team's builds (requirements first, then damage).
   */
  const missedFavonius = async () => {
    const current = await teamScore(builds)
    if (!current) return undefined
    let found:
      | {
          ck: CharacterKey
          build: KqmBuild
          gain: number
          team?: Partial<Record<CharacterKey, KqmBuild>>
        }
      | undefined
    for (const { characterKey: from } of optimized) {
      const own = builds[from]!
      if (!isFavonius(own.weapon.key)) continue
      const allowed = weaponsFor(from, builds)
      const others = [
        ...new Map(
          [...(rankings[from]?.weapons ?? [])]
            .sort((a, b) => b.total - a.total)
            .filter(
              (o) =>
                !o.compare &&
                !isFavonius(o.weapon.key) &&
                allowed.some((w) => w.key === o.weapon.key)
            )
            .map((o) => [`${o.weapon.key}@${o.weapon.refinement}`, o.weapon])
        ).values(),
      ].slice(0, HANDOFF_WEAPONS)
      if (!others.length) continue
      for (const { characterKey: to } of optimized) {
        if (to === from || isFavonius(builds[to]!.weapon.key)) continue
        const favonius = weaponsFor(to, builds).find((w) => isFavonius(w.key))
        if (!favonius) continue
        const [given] = await searchArtifacts(to, favonius, builds)
        if (!given) continue
        for (const weapon of others) {
          const next = { ...builds, [to]: given.build }
          const [mine] = await searchArtifacts(from, weapon, next)
          if (!mine) continue
          next[from] = mine.build
          // (the others' artifacts for the Energy Recharge the move frees or takes away)
          const team: Partial<Record<CharacterKey, KqmBuild>> = {}
          for (const { characterKey: j } of optimized) {
            if (j === from) continue
            const theirs = next[j]!
            const problem = await problemFor(j, theirs.weapon, next)
            if (!problem) continue
            const [top] = await searchArtifacts(j, theirs.weapon, next, {
              setsList: [theirs.sets],
              setsKept: 1,
            })
            if (top && better(top.score, scoreOf(problem, kqmValues(theirs))))
              next[j] = top.build
            team[j] = next[j]!
          }
          const score = await teamScore(next)
          if (!score || !better(score, current)) continue
          const gain =
            current.deficit - score.deficit + score.total / current.total - 1
          if (!found || gain > found.gain)
            found = { ck: from, build: mine.build, gain, team }
        }
      }
    }
    return found
  }

  /**
   * Before the rounds: each member's artifacts for its starting weapon, so that the first round's
   * weapons are tried against the others' fitting artifacts, not their starting ones (one problem
   * per member; it saves a round of all the weapons' problems). Members in `order`, from `from`:
   * the team's builds after, and the team's score with them (the last member's search).
   */
  const warmUp = async (
    from: Partial<Record<CharacterKey, KqmBuild>>,
    order: CharacterKey[],
    pass: number
  ) => {
    const state = { ...from }
    let score: Score | undefined
    for (const [i, ck] of order.entries()) {
      await emit(
        {
          phase: 'search',
          round: 1,
          step: i + 1,
          steps,
          characterKey: ck,
          stage: 'artifacts',
        },
        (0.25 * (pass * steps + i)) / (2 * steps)
      )
      const start = state[ck]!
      const problem = await problemFor(ck, start.weapon, state)
      if (!problem) continue
      score = scoreOf(problem, kqmValues(start))
      const [top] = await searchArtifacts(ck, start.weapon, state)
      if (top && better(top.score, score)) {
        state[ck] = top.build
        score = top.score
      }
    }
    return { state, score }
  }

  let replayedFor: string | undefined
  let lastReplayed: Partial<Record<CharacterKey, KqmBuild>> = {}
  const sacrificialPlays = new Map<string, Promise<KqmPlayed | undefined>>()
  const sacKey = (state: Partial<Record<CharacterKey, KqmBuild>>) =>
    optimized
      .map(({ characterKey: ck }) => {
        const weapon = state[ck]?.weapon
        return weapon && isSacrificialWeapon(weapon.key)
          ? `${weapon.key}@${weapon.refinement}`
          : ''
      })
      .join('|')
  // Candidates with different reset weapons can add or remove whole actions. Keep the
  // base play for all the other weapon/set effects, and reuse simulations across stat rolls.
  function sacrificialPlay(state: Partial<Record<CharacterKey, KqmBuild>>) {
    if (!replay) return undefined
    const signature = sacKey(state)
    if (signature === sacKey(lastReplayed)) return undefined
    if (sacrificialPlays.has(signature)) return sacrificialPlays.get(signature)
    const candidate = { ...lastReplayed }
    for (const { characterKey: ck } of optimized) {
      const build = state[ck]
      if (!build) continue
      const base = lastReplayed[ck]
      if (
        !base ||
        isSacrificialWeapon(base.weapon.key) ||
        isSacrificialWeapon(build.weapon.key)
      )
        candidate[ck] = { ...(base ?? build), weapon: build.weapon }
    }
    const simulation = Promise.resolve(playBuilds(candidate, true))
    sacrificialPlays.set(signature, simulation)
    if (sacrificialPlays.size > 32)
      sacrificialPlays.delete(sacrificialPlays.keys().next().value!)
    return simulation
  }
  function candidateCalculator(simulation?: KqmPlayed) {
    return simulation
      ? calculatorFor(
          simulation.energyRotationTime ?? simulation.rotationTime,
          simulation
        )
      : calculator
  }

  function playBuilds(
    state: Partial<Record<CharacterKey, KqmBuild>>,
    withGear: boolean
  ) {
    const { arts, weapons } = gearOf(state)
    return replay?.({
      constellations,
      // (every member's allowed sets and weapons as candidates: the effects that only open their
      // own buff windows are played for each of them, so the search judges every option with
      // its effects in the rotation, not only the ones already worn)
      gear: Object.fromEntries(
        optimized.map(({ characterKey: ck }) => [
          ck,
          {
            ...(withGear && state[ck] ? kqmSimGear(state[ck]!) : {}),
            candidates: candidatesOf(ck),
          },
        ])
      ),
      overrides: {
        arts,
        weapons,
        characters,
        extraConditionals,
        conditionalOverrides,
        bonusStats,
        ...kqmOwnSettings(kqm),
      },
    })
  }

  /**
   * The rotation played for `state` (with its weapons and sets when `withGear`): when it plays
   * differently from before, the run counts it from now on (its time, the ER calculator's targets
   * and the rule effects follow) and true is returned
   */
  const replayFor = async (
    state: Partial<Record<CharacterKey, KqmBuild>>,
    withGear: boolean
  ) => {
    if (!replay) return false
    const replaying = withGear
      ? optimized
          .map(({ characterKey: ck }) => (state[ck] ? buildId(state[ck]!) : ''))
          .join(';')
      : ''
    if (withGear && replaying === replayedFor) return false
    replayedFor = replaying
    if (withGear) lastReplayed = { ...state }
    sacrificialPlays.clear()
    const next = await playBuilds(state, withGear)
    if (!next) return false
    const playedId = (p: KqmPlayed) =>
      JSON.stringify(
        isRefit
          ? [p.attacks, p.rotationTime, p.energyRotationTime, p.energy]
          : [
              p.attacks,
              p.rotationTime,
              p.energyRotationTime,
              p.energy?.opening,
              p.energy?.timeline,
            ]
      )
    const changed = !played || playedId(next) !== playedId(played)
    played = next
    if (!changed) return false
    calculator = calculatorFor(played.energyRotationTime ?? rotationTimeNow())
    ;({ ctx: ctxConditionals, extra: extraConditionals } = ruleConditionals())
    // (problems and searches were for the attacks before: a comparison takes its run's for
    // these, if any)
    work = workFor(workKey(played))
    setSearches.clear()
    return true
  }

  /**
   * The builds' score on the rotation as they play it (damage per second: plays differ in length)
   */
  const ownPlayScore = async () => {
    const score = await teamScore(builds)
    const time = rotationTimeNow()
    return score && time ? { ...score, total: score.total / time } : score
  }
  /**
   * When the builds still play differently from the rotation played last (gear that changes the
   * play can flip two builds, each the better on the other's play): each scored on its own play,
   * the better one kept, with its play
   */
  const lostOnOwnPlay = new Set<string>()
  const gearId = (ck: CharacterKey, b: KqmBuild) =>
    `${ck}|${b.weapon.key}@${b.weapon.refinement}|${kqmSetsId(b.sets)}`
  const settlePlay = async () => {
    const now = { ...builds }
    const last = lastReplayed
    if (optimized.some(({ characterKey: ck }) => !last[ck])) return
    // (only a play that changes with them can flip the builds)
    if (!(await replayFor(builds, true))) return
    const after = await ownPlayScore()
    Object.assign(builds, last)
    await replayFor(builds, true)
    const then = await ownPlayScore()
    const keepLast = !!then && (!after || better(then, after))
    const [kept, lost] = keepLast ? [last, now] : [now, last]
    // (the loser's weapons and sets: a ranking judged on the winner's play would take them again)
    for (const { characterKey: ck } of optimized)
      if (gearId(ck, lost[ck]!) !== gearId(ck, kept[ck]!))
        lostOnOwnPlay.add(gearId(ck, lost[ck]!))
    if (!keepLast) {
      Object.assign(builds, now)
      await replayFor(builds, true)
      return
    }
    for (const { characterKey: ck } of optimized)
      if (buildId(now[ck]!) !== buildId(last[ck]!)) {
        lastChange[ck] = ++changes
        delete settled[ck]
      }
  }

  /** The team with its builds now: its figures, ER and what was assumed (with `rankings`) */
  const finish = (): KqmResult | undefined => {
    const { arts, weapons } = gearOf(builds)
    const finalSettings = {
      arts,
      attacks: attacksNow(),
      statFilters: filtersFor(builds),
      weapons,
      extraConditionals,
      conditionalOverrides,
      ...kqmOwnSettings(kqm),
      characters,
      onField: teamOpt.onField,
      bonusStats,
    }
    // (the team's formulas built once: its figures and its ER from them)
    const finalNodes = teamRotationNodes(
      database,
      teamId,
      gender,
      finalSettings
    )
    if (!finalNodes) return undefined
    const after = evaluateTeamNodes(
      database,
      teamId,
      finalSettings.attacks,
      finalNodes
    )
    const energyRecharge: KqmResult['energyRecharge'] = {}
    for (const { characterKey, path, value, min } of finalNodes.constraints ??
      [])
      if (path.at(-1) === 'enerRech_')
        energyRecharge[characterKey] = {
          target: calculator
            ? min * 100
            : kqmEnergyRequirement(kqm, characterKey),
          minimum: min * 100,
          value: constValue(value) * 100,
        }

    // what was counted by rule for each member's own weapon and sets (not set by the user)
    const assumed: KqmResult['assumed'] = {}
    for (const m of optimized) {
      const ck = m.characterKey
      const b = builds[ck]!
      const items = new Set<string>([b.weapon.key, ...Object.keys(b.sets)])
      assumed[ck] = (ctxConditionals[ck]?.picked ?? []).filter(
        ({ path }) =>
          items.has(path[0]) &&
          kqm.passives?.[ck]?.[path[0]]?.[path[path.length - 1]] === undefined
      )
    }

    return {
      builds: { ...builds },
      constellations,
      energyRecharge,
      after,
      rankings,
      assumed,
      optimized: optimized.map((m) => m.characterKey),
      rounds,
      tiers: KQM_TIER_MODEL,
      played,
      ...(narrowed ? { screenedOut } : rootOut ? { screenedOut: rootOut } : {}),
    }
  }

  let preview: KqmResult | undefined
  try {
    // the rotation at the KQM constellations, with no weapon or set effects yet (unless starting
    // from known scenario-base or refitted builds, so their fixed gear effects apply right away)
    if (!comparison && !initialPlayed)
      await replayFor(builds, !!(from && (skipRankings || refitted)))
    // When a constellation, alt rotation, or R1 swap shifts a non-raised teammate's ER target
    // (e.g. dropping Favonius for R1, or adding battery particles/C2/C4 energy), refit that
    // teammate's artifacts too (keeping their weapon & sets fixed) so team DPS prices it accurately.
    if (refitted && baseEr) {
      const erFilterKey = JSON.stringify(['basic', 'enerRech_'])
      const erOf = (f: StatFilters | undefined) =>
        f?.[erFilterKey]?.find((s) => !s.disabled)?.value ?? 100
      const currentFilters = filtersFor(builds)
      for (const m of optimized) {
        const ck = m.characterKey
        if (refitted.has(ck) || keptMembers.has(ck) || !from?.[ck]) continue
        const prevEr = baseEr[ck] ?? 100
        const nextEr = erOf(currentFilters[ck])
        if (Math.abs(nextEr - prevEr) > 0.5) {
          refitted.add(ck)
          lockRefitSpace(ck, from[ck]!)
        }
      }
    }
    // The first builds, warmed up in the team's order and in reverse (the last ones choose with
    // the first ones' sets on: a team-wide set goes to whoever chooses first), the better kept:
    // which way the rounds settle depends on it, and only the KQM settings decide it
    if (!comparison && !from && maxRounds > 0) {
      const order = optimized.map((m) => m.characterKey)
      const forward = await warmUp(builds, order, 0)
      const reverse =
        order.length > 1
          ? await warmUp(builds, [...order].reverse(), 1)
          : undefined
      const start =
        reverse?.score &&
        (!forward.score || better(reverse.score, forward.score))
          ? reverse
          : forward
      Object.assign(builds, start.state)
    }
    await descend(1, maxRounds)
    // Played again with the builds found (their weapons' and sets' effects in it): while that
    // changes what it plays, the builds are searched again from where they are.
    // (`refitted` keeps weapons and sets fixed, so replayFor already ran with the exact gear.)
    const maxReplays = skipRankings && maxRounds <= 2 ? 1 : REPLAYS
    for (
      let r = 0;
      !comparison &&
      !refitted &&
      maxRounds > 0 &&
      r < maxReplays &&
      (await replayFor(builds, true));
      r++
    ) {
      for (const ck of Object.keys(settled) as CharacterKey[])
        delete settled[ck]
      plannedRounds = rounds + 1
      await descend(rounds + 1, rounds + maxRounds)
    }
    if (comparison) {
      const { characterKey, weapon, sets } = comparison
      const space = spaces.get(characterKey)
      if (!space || !builds[characterKey])
        throw new Error('This member has no KQM build to compare.')
      if (
        !space.weapons.some(
          (w) => w.key === weapon.key && w.refinement === weapon.refinement
        )
      )
        throw new Error('This weapon is not allowed by the run settings.')
      const counts = Object.entries(sets)
      if (
        counts.length > 2 ||
        counts.some(([key, n]) =>
          n === 4
            ? counts.length !== 1 || !space.four.includes(key as ArtifactSetKey)
            : n !== 2 || !space.two.includes(key as ArtifactSetKey)
        )
      )
        throw new Error('This artifact set is not allowed by the run settings.')
      // the rotation played again with the picked weapon and sets on (their effects, and what
      // they change for the team: a set's debuff, a weapon's buff for the next member)
      await replayFor(
        {
          ...builds,
          [characterKey]: { ...builds[characterKey]!, weapon, sets },
        },
        true
      )
      const [selected] = await searchArtifacts(characterKey, weapon, builds, {
        setsList: [sets],
        setsKept: 1,
      })
      if (!selected)
        throw new Error('Could not evaluate this equipment combination.')
      // the teammates whose ER requirement the picked weapon changes: their artifacts searched
      // again (the ER it frees, or what it no longer gives)
      const teammates = await settleTeammates(
        characterKey,
        selected.build,
        builds
      )
      builds[characterKey] = selected.build
      Object.assign(builds, teammates?.team)
      // the team's figures with the pick first, its rankings after
      preview = finish()
      if (preview && comparison.onPreview) {
        const shown = { ...preview, rankings: {} }
        rootOf.set(shown, root!)
        comparison.onPreview(shown)
      }
    }
    // (from another run's builds: its rounds only, unless skipRankings still settles play)
    for (let pass = 0; !from || skipRankings; pass++) {
      // (played again with the builds as they are now, while that changes the play: the rankings
      // and the result count what the builds taken on do to it, not the play of the ones before)
      for (
        let r = 0;
        !comparison &&
        maxRounds > 0 &&
        r < REPLAYS &&
        (await replayFor(builds, true));
        r++
      ) {
        for (const ck of Object.keys(settled) as CharacterKey[])
          delete settled[ck]
        plannedRounds = rounds + ADOPT_ROUNDS
        await descend(rounds + 1, rounds + ADOPT_ROUNDS)
      }
      if (!comparison && maxRounds > 0) await settlePlay()
      if (skipRankings) break
      await rankAll()
      if (comparison || pass >= ADOPT_PASSES) break
      // (the builds so far, with these rankings, while a better one is looked for: later
      // rankings replace these, not change them)
      if (onEarly) {
        const early = finish()
        if (early) onEarly({ ...early, rankings: { ...rankings } })
      }
      const missed =
        (await missedFavonius()) ??
        (await missedBest()) ??
        (await missedPair()) ??
        (await missedHandoff())
      if (!missed || lostOnOwnPlay.has(gearId(missed.ck, missed.build))) break
      // taken, and the rounds go on from there (the others' best builds may change with it)
      builds[missed.ck] = missed.build
      lastChange[missed.ck] = ++changes
      delete settled[missed.ck]
      for (const [j, build] of Object.entries(missed.team ?? {}) as [
        CharacterKey,
        KqmBuild,
      ][]) {
        builds[j] = build
        lastChange[j] = ++changes
        delete settled[j]
      }
      plannedRounds = rounds + ADOPT_ROUNDS
      ceiling = ceilingOf(pass + 1)
      improving = true
      await descend(rounds + 1, rounds + ADOPT_ROUNDS)
    }
  } catch (e) {
    throw cancelled(e)
  } finally {
    if (!inline) {
      // (a comparison's workers are kept a while: the next pick needs them again)
      releaseKqmWorkers(comparison || keepWorkers ? COMPARE_WORKERS_KEPT_MS : 0)
      // (the builders a while longer: a pick in the inspector builds with them)
      builders?.release(COMPARE_WORKERS_KEPT_MS)
    }
  }

  // Fast summary-only path for investment refits: `lastDescendScore` already holds the exact
  // team damage & ER constraint deficit from the final refitted member's compiled problem.
  if (summaryOnly && refitted && lastDescendScore) {
    const unmetMap: Partial<Record<CharacterKey, number[]>> = {}
    if (calculator) {
      // In ER calculator mode every member's problem checks ALL members' constraints, so only the
      // final step's deficit reflects the fully-refitted team state (no false positives from order).
      if (lastDescendScore.deficit > DEFICIT_TOL) {
        const firstRaised = [...refitted][0]
        if (firstRaised) unmetMap[firstRaised] = [0]
      }
    } else {
      for (const [ck, isUnmet] of Object.entries(descendUnmet) as [
        CharacterKey,
        boolean,
      ][]) {
        if (isUnmet) unmetMap[ck] = [0]
      }
      if (
        lastDescendScore.deficit > DEFICIT_TOL &&
        Object.keys(unmetMap).length === 0
      ) {
        const firstRaised = [...refitted][0]
        if (firstRaised) unmetMap[firstRaised] = [0]
      }
    }
    return {
      builds: { ...builds },
      constellations,
      energyRecharge: {},
      after: {
        total: lastDescendScore.total,
        members: {},
        attacks: {},
        unmet: unmetMap,
      },
      rankings,
      assumed: {},
      optimized: optimized.map((m) => m.characterKey),
      rounds,
      tiers: KQM_TIER_MODEL,
      played,
    }
  }

  // (a comparison's builds do not change after its preview: only its rankings are added)
  const out = preview ? { ...preview, rankings } : finish()
  if (!out) return undefined
  rootOf.set(out, root ?? out)
  // (the run's work, for its comparisons; concurrent refits keep the inspector's work intact)
  if (!comparison && !refitted)
    lastWork = { root: out, byPlayed: new Map([[workKey(played), work]]) }
  return out
}
