import { allSubstatKeys } from '@genshin-optimizer/gi/consts'
import type { KqmFormulaAnalysis } from './analyze.js'
import { analyzeKqmFormula } from './analyze.js'
import type { CritOptim } from './exactShared.js'
import {
  bestCritSplit,
  buildGroupSubsetCaps,
  buildTierGroups,
  canBeat,
  critBoxUpperBound,
  enumNonMonoMixed,
  enumNonMonoUniform,
  finishTierLayout,
  minErRollsForConstraint,
  minErRollsForTarget,
  NEG_INF,
  solveSpillTierExact,
  tightenCoupledBox,
} from './exactShared.js'
import type {
  KqmMains,
  KqmMainValues,
  KqmPiece,
  KqmRolls,
  KqmSets,
} from './pieces.js'
import { kqmStatValues } from './pieces.js'
import type { KqmProblem, KqmScore } from './problem.js'
import { betterScore, DEFICIT_TOL, scoreAt } from './problem.js'
import type { KqmTier } from './standards.js'
import { kqmRollValue } from './standards.js'
import type { PieceSpec } from './tierPacking.js'
import {
  createTierPacker,
  isUniformPieces,
  pieceSpecs,
  placedLimits,
  SUBSTAT_INDEX,
  tierStats,
} from './tierPacking.js'

const CR_IDX = SUBSTAT_INDEX.critRate_
const CD_IDX = SUBSTAT_INDEX.critDMG_
const ER_IDX = SUBSTAT_INDEX.enerRech_
const CR_BIT = 1 << CR_IDX
const CD_BIT = 1 << CD_IDX
const ER_BIT = 1 << ER_IDX

/**
 * Unified 100% exact tier solver for all non-spill builds (all 5★ uniform pieces, or mixed 5★ + 4★
 * pieces such as `Instructor` / `TheExile`). Uses coupled `(R, R5)` simplex B&B so both uniform and
 * mixed-rarity upper bounds have zero phantom rolls at every leaf.
 */
function solveNonSpillTierExact(
  problem: KqmProblem,
  specs: readonly PieceSpec[],
  idx5: readonly number[],
  idx4: readonly number[],
  wantedIndices: readonly number[],
  baseStats: Float64Array,
  rollVals: readonly number[],
  analysis: KqmFormulaAnalysis | undefined,
  getWarm: () => { layout: KqmPiece[]; score: KqmScore } | undefined,
  limits: ReturnType<typeof tierStats>,
  cutoff?: KqmScore
): KqmPiece[] | undefined {
  const m = wantedIndices.length
  const { limitedMask } = limits
  const placed = placedLimits(limits, wantedIndices)
  const allPacker = createTierPacker(specs, wantedIndices, placed.bounds)
  const W = allPacker.totalRolls
  if (W === 0) {
    const s = scoreAt(problem, baseStats)
    if (cutoff && !betterScore(s, cutoff)) return undefined
    return allPacker.buildLayout(new Int32Array(m))
  }

  const mixed = idx4.length > 0 && idx5.length > 0
  const scaleHi = mixed ? specs[idx5[0]].scale : specs[0].scale
  const scaleLo = mixed ? specs[idx4[0]].scale : scaleHi
  const specs5 = mixed ? idx5.map((i) => specs[i]) : specs
  const specs4 = mixed ? idx4.map((i) => specs[i]) : []
  const packer5 = mixed
    ? createTierPacker(specs5, wantedIndices, placed.rarityBounds)
    : allPacker
  const packer4 = mixed
    ? createTierPacker(specs4, wantedIndices, placed.rarityBounds)
    : undefined
  const W5 = packer5.totalRolls
  const W4 = packer4 ? packer4.totalRolls : 0
  const max5 = packer5.maxRolls
  const max4 = packer4 ? packer4.maxRolls : new Int32Array(m)

  const cols = wantedIndices.map((j) => problem.columnOf(allSubstatKeys[j]))
  const rVals = wantedIndices.map((j) => rollVals[j])
  const steps = rVals.map((v) => v * scaleHi)

  const nonMonoMask = analysis
    ? analysis.nonMonoMask
    : (1 << allSubstatKeys.length) - 1
  const crMono = (nonMonoMask & CR_BIT) === 0
  const outerMono = (nonMonoMask & ~CR_BIT) === 0
  const erMono = (nonMonoMask & ER_BIT) === 0
  const wantedMask = wantedIndices.reduce((acc, j) => acc | (1 << j), 0)
  const damageMask = analysis ? analysis.damageMask & wantedMask : wantedMask
  const constraintMask = analysis
    ? analysis.constraintMask & wantedMask
    : wantedMask

  const monoDmgPositions: number[] = []
  for (let k = 0; k < m; k++) {
    const bit = 1 << wantedIndices[k]
    if (damageMask & bit && !(nonMonoMask & bit)) monoDmgPositions.push(k)
  }

  // (with set wanted rolls a stat can fill up: the lines may need any wanted stat)
  let dmgFillsAllLines = outerMono && !limitedMask
  if (dmgFillsAllLines) {
    for (let i = 0; i < specs.length; i++) {
      let avail = 0
      for (const k of monoDmgPositions)
        if ((allPacker.eligMask[k] >> i) & 1) avail++
      if (avail < allPacker.L[i]) {
        dmgFillsAllLines = false
        break
      }
    }
  }

  // Pure-constraint ER: fix to `minErRolls` on uniform tiers (when no single-line piece blocks
  // parity) or to `0` on mixed 4★/5★ tiers whenever ER requirement is already satisfied at 0 rolls.
  const erPos = wantedIndices.indexOf(ER_IDX)
  let erFixed = false
  let fixedEr = 0
  if (
    erMono &&
    dmgFillsAllLines &&
    !(limitedMask & ER_BIT) &&
    erPos >= 0 &&
    !(damageMask & ER_BIT) &&
    (constraintMask === ER_BIT || constraintMask === 0)
  ) {
    if (!mixed) {
      const minEr =
        constraintMask === ER_BIT
          ? minErRollsForConstraint(
              problem,
              baseStats,
              cols[erPos],
              steps[erPos],
              Math.min(W, allPacker.maxRolls[erPos])
            )
          : 0
      if (minEr === 0 || !allPacker.hasSingleLinePiece) {
        erFixed = true
        fixedEr = minEr
      }
    } else if (
      constraintMask === 0 ||
      scoreAt(problem, baseStats).deficit <= DEFICIT_TOL
    ) {
      erFixed = true
      fixedEr = 0
    }
  }

  const activePositions: number[] = []
  for (let k = 0; k < m; k++) {
    if (k === erPos && erFixed) continue
    const bit = 1 << wantedIndices[k]
    if (
      dmgFillsAllLines &&
      !((damageMask | constraintMask | limitedMask) & bit)
    )
      continue
    activePositions.push(k)
  }

  const crIdxPos = wantedIndices.indexOf(CR_IDX)
  const crPos = activePositions.includes(crIdxPos) ? crIdxPos : -1
  const cdPos = activePositions.includes(wantedIndices.indexOf(CD_IDX))
    ? wantedIndices.indexOf(CD_IDX)
    : -1
  const useInnerCrit =
    outerMono &&
    crPos >= 0 &&
    cdPos >= 0 &&
    !(constraintMask & (CR_BIT | CD_BIT)) &&
    !(limitedMask & (CR_BIT | CD_BIT))

  const critOpt: CritOptim | undefined = useInnerCrit
    ? {
        crCol: cols[crPos],
        cdCol: cols[cdPos],
        crStep: steps[crPos],
        cdStep: steps[cdPos],
        maxCr: allPacker.maxRolls[crPos],
        maxCd: allPacker.maxRolls[cdPos],
        concave: analysis?.critConcave ?? false,
      }
    : undefined

  // Mixed-scale crit grid uses exact `0.2`-roll units (`5 * eff = 5 * R5 + 4 * R4`)
  const critOptMixed: CritOptim | undefined =
    useInnerCrit && mixed
      ? {
          crCol: cols[crPos],
          cdCol: cols[cdPos],
          crStep: rVals[crPos] * 0.2,
          cdStep: rVals[cdPos] * 0.2,
          maxCr: 5 * max5[crPos] + 4 * max4[crPos],
          maxCd: 5 * max5[cdPos] + 4 * max4[cdPos],
          concave: analysis?.critConcave ?? false,
        }
      : undefined
  const max5Crit = useInnerCrit ? Math.min(W5, max5[crPos] + max5[cdPos]) : 0
  const max4Crit = useInnerCrit ? Math.min(W4, max4[crPos] + max4[cdPos]) : 0

  const Wrem = W - fixedEr
  const groups = buildTierGroups(
    activePositions,
    wantedIndices,
    placed.freePairs(analysis?.flatDominatedBy ?? {}),
    useInnerCrit ? [crPos, cdPos] : [],
    specs,
    allPacker,
    mixed,
    specs5,
    packer5,
    specs4,
    packer4,
    Wrem
  )

  const g = groups.length
  const maxCrit = critOpt ? Math.min(Wrem, critOpt.maxCr + critOpt.maxCd) : 0
  const minOuterSum = Math.max(0, Wrem - maxCrit)
  const maxOuterSum = Wrem
  const minOuter5 = Math.max(0, W5 - max5Crit)
  const maxOuter5 = W5
  const minOuter4 = Math.max(0, W4 - max4Crit)

  const capsAll = buildGroupSubsetCaps(
    allPacker,
    groups,
    erFixed,
    erPos,
    fixedEr
  )
  const caps5 = mixed
    ? buildGroupSubsetCaps(packer5, groups, false, erPos, 0)
    : []

  const tightenBox = (
    loR: Int32Array,
    hiR: Int32Array,
    lo5?: Int32Array,
    hi5?: Int32Array
  ) =>
    tightenCoupledBox(
      groups,
      capsAll,
      caps5,
      minOuterSum,
      maxOuterSum,
      minOuter5,
      maxOuter5,
      minOuter4,
      W4,
      mixed,
      loR,
      hiR,
      lo5,
      hi5
    )

  const workBase = new Float64Array(baseStats)
  if (erFixed && fixedEr > 0 && cols[erPos] >= 0)
    workBase[cols[erPos]] += fixedEr * steps[erPos]
  const evalStats = new Float64Array(workBase)
  const curCounts = new Int32Array(m)
  const curR5 = new Int32Array(m)
  const curR4 = new Int32Array(m)
  if (erFixed) curCounts[erPos] = fixedEr

  const setGroupUpper = (idx: number, r: number, r5: number) => {
    const grp = groups[idx]
    const cP = cols[grp.pctPos]
    if (cP >= 0) {
      const eff = mixed ? r5 * scaleHi + (r - r5) * scaleLo : r * scaleHi
      evalStats[cP] = workBase[cP] + eff * rVals[grp.pctPos]
    }
    if (grp.flatPos >= 0 && cols[grp.flatPos] >= 0)
      evalStats[cols[grp.flatPos]] = workBase[cols[grp.flatPos]]
  }
  const setUniformPos = (pos: number, r: number) => {
    curCounts[pos] = r
    const c = cols[pos]
    if (c >= 0) evalStats[c] = workBase[c] + r * steps[pos]
  }
  const setMixedPos = (pos: number, r5: number, r4: number) => {
    curR5[pos] = r5
    curR4[pos] = r4
    const c = cols[pos]
    if (c >= 0)
      evalStats[c] = workBase[c] + (r5 * scaleHi + r4 * scaleLo) * rVals[pos]
  }

  const boxUpperBound = (
    loR: Int32Array,
    hiR: Int32Array,
    lo5?: Int32Array,
    hi5?: Int32Array
  ): KqmScore => {
    let sumLoR = 0
    let sumLo5 = 0
    let sumLo4 = 0
    for (let i = 0; i < g; i++) {
      sumLoR += loR[i]
      if (mixed && lo5 && hi5) {
        sumLo5 += lo5[i]
        const l4 = loR[i] - hi5[i]
        if (l4 > 0) sumLo4 += l4
        setGroupUpper(i, hiR[i], hi5[i])
      } else {
        setGroupUpper(i, hiR[i], hiR[i])
      }
    }
    if (!critOpt) return scoreAt(problem, evalStats)
    const cBudget = Wrem - sumLoR
    if (mixed && critOptMixed) {
      const maxC5 = Math.min(cBudget, W5 - sumLo5, max5Crit)
      const maxC4 = Math.min(cBudget - maxC5, W4 - sumLo4, max4Crit)
      if (maxC5 < 0 || maxC4 < 0) return NEG_INF
      return critBoxUpperBound(
        problem,
        workBase,
        evalStats,
        critOptMixed,
        5 * maxC5 + 4 * maxC4,
        crMono
      )
    }
    return critBoxUpperBound(
      problem,
      workBase,
      evalStats,
      critOpt,
      cBudget,
      crMono
    )
  }

  // Exact lower bound on `R[ER]` when ER is the sole constraint stat and monotone↑
  const erGrpIdx =
    !erFixed && erMono && constraintMask === ER_BIT && erPos >= 0
      ? groups.findIndex((grp) => grp.pctPos === erPos && grp.flatPos < 0)
      : -1
  const minErFor = (targetDeficit: number) =>
    erGrpIdx < 0
      ? 0
      : minErRollsForTarget(
          problem,
          workBase,
          cols[erPos],
          rVals[erPos],
          groups[erGrpIdx].maxTotal,
          groups[erGrpIdx].max5Group,
          mixed,
          scaleHi,
          scaleLo,
          targetDeficit
        )

  const canBranch = outerMono && (crMono || useInnerCrit)

  // Fast root cutoff check BEFORE paying for warm-start refinement on non-competitive main stats
  if (cutoff && canBranch) {
    const loR0 = new Int32Array(g)
    const hiR0 = new Int32Array(g)
    const lo50 = mixed ? new Int32Array(g) : undefined
    const hi50 = mixed ? new Int32Array(g) : undefined
    for (let i = 0; i < g; i++) {
      hiR0[i] = groups[i].maxTotal
      if (hi50) hi50[i] = groups[i].max5Group
      if (groups[i].flatPos < 0) loR0[i] = placed.lo[groups[i].pctPos]
    }
    if (erGrpIdx >= 0) {
      const minEr = minErFor(cutoff.deficit)
      if (minEr > hiR0[erGrpIdx]) return undefined
      loR0[erGrpIdx] = Math.max(loR0[erGrpIdx], minEr)
    }
    if (g > 0 && !tightenBox(loR0, hiR0, lo50, hi50)) return undefined
    if (!canBeat(boxUpperBound(loR0, hiR0, lo50, hi50), cutoff))
      return undefined
  }

  let incumbent: KqmScore = cutoff ?? NEG_INF
  let bestLayout: KqmPiece[] | undefined
  if (!cutoff || cutoff.deficit > DEFICIT_TOL) {
    const warm = getWarm()
    if (warm && (!cutoff || betterScore(warm.score, cutoff))) {
      incumbent = warm.score
      bestLayout = warm.layout
    }
  }
  const bestCounts = new Int32Array(m)
  const bestR5 = new Int32Array(m)
  const bestR4 = new Int32Array(m)
  let foundBetter = false

  const isPackableAtCr = (rCr: number, cRem: number): boolean => {
    curCounts[crPos] = rCr
    curCounts[cdPos] = cRem - rCr
    return allPacker.isPackable(curCounts)
  }

  const leafR = new Int32Array(g)
  const leaf5 = new Int32Array(g)

  const expandUniformSplits = (idx: number, sumOuter: number) => {
    if (idx === g) {
      const cRem = Wrem - sumOuter
      if (cRem < 0 || cRem > maxCrit) return
      if (critOpt) {
        if (critOpt.concave) {
          const ub = bestCritSplit(problem, workBase, evalStats, critOpt, cRem)
          if (!ub || !canBeat(ub.score, incumbent)) return
        }
        const found = bestCritSplit(
          problem,
          workBase,
          evalStats,
          critOpt,
          cRem,
          (rCr) => isPackableAtCr(rCr, cRem)
        )
        if (found && betterScore(found.score, incumbent)) {
          curCounts[crPos] = found.rCr
          curCounts[cdPos] = cRem - found.rCr
          incumbent = found.score
          bestCounts.set(curCounts)
          foundBetter = true
        }
      } else if (cRem === 0 && allPacker.isPackable(curCounts)) {
        const s = scoreAt(problem, evalStats)
        if (betterScore(s, incumbent)) {
          incumbent = s
          bestCounts.set(curCounts)
          foundBetter = true
        }
      }
      return
    }
    const grp = groups[idx]
    const t = leafR[idx]
    if (grp.flatPos < 0) {
      if (t > grp.maxPct) return
      setUniformPos(grp.pctPos, t)
      expandUniformSplits(idx + 1, sumOuter)
      return
    }
    const loF = Math.max(0, t - grp.maxPct)
    const hiF = grp.pctCoversFlat
      ? Math.min(grp.maxFlat, t >> 1)
      : Math.min(grp.maxFlat, t)
    for (let rF = loF; rF <= hiF; rF++) {
      setUniformPos(grp.pctPos, t - rF)
      setUniformPos(grp.flatPos, rF)
      expandUniformSplits(idx + 1, sumOuter)
    }
  }

  const expandMixedSplits = (idx: number, sumR: number, sum5: number) => {
    if (idx === g) {
      if (!packer4) return
      if (limitedMask && !placed.fits(curR5, curR4)) return
      const c5 = W5 - sum5
      const c4 = W4 - (sumR - sum5)
      if (c5 < 0 || c4 < 0 || c5 > max5Crit || c4 > max4Crit) return
      if (critOpt && critOptMixed) {
        const cUnits = 5 * c5 + 4 * c4
        const ub = bestCritSplit(
          problem,
          workBase,
          evalStats,
          critOptMixed,
          cUnits
        )
        if (!ub || !canBeat(ub.score, incumbent)) return
        const loCr5 = Math.max(0, c5 - max5[cdPos])
        const hiCr5 = Math.min(c5, max5[crPos])
        const loCr4 = Math.max(0, c4 - max4[cdPos])
        const hiCr4 = Math.min(c4, max4[crPos])
        for (let rCr5 = loCr5; rCr5 <= hiCr5; rCr5++) {
          curR5[crPos] = rCr5
          curR5[cdPos] = c5 - rCr5
          if (!packer5.isPackable(curR5)) continue
          for (let rCr4 = loCr4; rCr4 <= hiCr4; rCr4++) {
            curR4[crPos] = rCr4
            curR4[cdPos] = c4 - rCr4
            if (!packer4.isPackable(curR4)) continue
            if (cols[crPos] >= 0)
              evalStats[cols[crPos]] =
                workBase[cols[crPos]] +
                (rCr5 * scaleHi + rCr4 * scaleLo) * rVals[crPos]
            if (cols[cdPos] >= 0)
              evalStats[cols[cdPos]] =
                workBase[cols[cdPos]] +
                ((c5 - rCr5) * scaleHi + (c4 - rCr4) * scaleLo) * rVals[cdPos]
            const s = scoreAt(problem, evalStats)
            if (betterScore(s, incumbent)) {
              incumbent = s
              bestR5.set(curR5)
              bestR4.set(curR4)
              foundBetter = true
            }
          }
        }
      } else if (
        c5 === 0 &&
        c4 === 0 &&
        packer5.isPackable(curR5) &&
        packer4.isPackable(curR4)
      ) {
        const s = scoreAt(problem, evalStats)
        if (betterScore(s, incumbent)) {
          incumbent = s
          bestR5.set(curR5)
          bestR4.set(curR4)
          foundBetter = true
        }
      }
      return
    }
    const grp = groups[idx]
    const t5 = leaf5[idx]
    const t4 = leafR[idx] - t5
    if (grp.flatPos < 0) {
      if (t5 > grp.max5Pct || t4 > grp.max4Pct) return
      setMixedPos(grp.pctPos, t5, t4)
      expandMixedSplits(idx + 1, sumR, sum5)
      return
    }
    const lo5F = Math.max(0, t5 - grp.max5Pct)
    const hi5F = grp.pctCoversFlat5
      ? Math.min(grp.max5Flat, t5 >> 1)
      : Math.min(grp.max5Flat, t5)
    const lo4F = Math.max(0, t4 - grp.max4Pct)
    const hi4F = grp.pctCoversFlat4
      ? Math.min(grp.max4Flat, t4 >> 1)
      : Math.min(grp.max4Flat, t4)
    for (let r5F = lo5F; r5F <= hi5F; r5F++) {
      for (let r4F = lo4F; r4F <= hi4F; r4F++) {
        setMixedPos(grp.pctPos, t5 - r5F, t4 - r4F)
        setMixedPos(grp.flatPos, r5F, r4F)
        expandMixedSplits(idx + 1, sumR, sum5)
      }
    }
  }

  if (g === 0) {
    if (mixed) expandMixedSplits(0, 0, 0)
    else expandUniformSplits(0, 0)
  } else if (canBranch) {
    const loR0 = new Int32Array(g)
    const hiR0 = new Int32Array(g)
    const lo50 = mixed ? new Int32Array(g) : undefined
    const hi50 = mixed ? new Int32Array(g) : undefined
    for (let i = 0; i < g; i++) {
      hiR0[i] = groups[i].maxTotal
      if (hi50) hi50[i] = groups[i].max5Group
      if (groups[i].flatPos < 0) loR0[i] = placed.lo[groups[i].pctPos]
    }
    if (erGrpIdx >= 0 && Number.isFinite(incumbent.deficit)) {
      const minEr = minErFor(incumbent.deficit)
      if (minEr <= hiR0[erGrpIdx])
        loR0[erGrpIdx] = Math.max(loR0[erGrpIdx], minEr)
      else return bestLayout
    }

    const branch = (
      loR: Int32Array,
      hiR: Int32Array,
      lo5?: Int32Array,
      hi5?: Int32Array
    ) => {
      if (!tightenBox(loR, hiR, lo5, hi5)) return
      let sumLoR = 0
      let sumLo5 = 0
      let splitIdx = -1
      let splitIs5 = false
      let bestWeight = 0
      for (let i = 0; i < g; i++) {
        sumLoR += loR[i]
        const spanR = hiR[i] - loR[i]
        if (spanR > 0) {
          const w = mixed ? spanR * 4 : spanR
          if (w > bestWeight) {
            bestWeight = w
            splitIdx = i
            splitIs5 = false
          }
        }
        if (mixed && lo5 && hi5) {
          sumLo5 += lo5[i]
          const span5 = hi5[i] - lo5[i]
          if (span5 > bestWeight) {
            bestWeight = span5
            splitIdx = i
            splitIs5 = true
          }
        }
      }
      if (splitIdx === -1) {
        const cRem = Wrem - sumLoR
        if (cRem < 0 || cRem > maxCrit) return
        if (mixed && lo5) {
          const c5 = W5 - sumLo5
          const c4 = W4 - (sumLoR - sumLo5)
          if (c5 < 0 || c4 < 0 || c5 > max5Crit || c4 > max4Crit) return
          for (let i = 0; i < g; i++) setGroupUpper(i, loR[i], lo5[i])
          const ub = critOptMixed
            ? (bestCritSplit(
                problem,
                workBase,
                evalStats,
                critOptMixed,
                5 * c5 + 4 * c4
              )?.score ?? NEG_INF)
            : scoreAt(problem, evalStats)
          if (!canBeat(ub, incumbent)) return
          leafR.set(loR)
          leaf5.set(lo5)
          expandMixedSplits(0, sumLoR, sumLo5)
        } else {
          for (let i = 0; i < g; i++) setGroupUpper(i, loR[i], loR[i])
          const ub = critOpt
            ? (bestCritSplit(problem, workBase, evalStats, critOpt, cRem)
                ?.score ?? NEG_INF)
            : scoreAt(problem, evalStats)
          if (!canBeat(ub, incumbent)) return
          leafR.set(loR)
          expandUniformSplits(0, sumLoR)
        }
        return
      }

      if (!canBeat(boxUpperBound(loR, hiR, lo5, hi5), incumbent)) return

      if (splitIs5 && lo5 && hi5) {
        const mid = (lo5[splitIdx] + hi5[splitIdx]) >> 1
        const rLo5 = new Int32Array(lo5)
        const rHi5 = new Int32Array(hi5)
        rLo5[splitIdx] = mid + 1
        branch(new Int32Array(loR), new Int32Array(hiR), rLo5, rHi5)

        const lLo5 = new Int32Array(lo5)
        const lHi5 = new Int32Array(hi5)
        lHi5[splitIdx] = mid
        branch(new Int32Array(loR), new Int32Array(hiR), lLo5, lHi5)
      } else {
        const mid = (loR[splitIdx] + hiR[splitIdx]) >> 1
        const lLoR = new Int32Array(loR)
        const lHiR = new Int32Array(hiR)
        lHiR[splitIdx] = mid
        branch(
          lLoR,
          lHiR,
          lo5 ? new Int32Array(lo5) : undefined,
          hi5 ? new Int32Array(hi5) : undefined
        )

        const rLoR = new Int32Array(loR)
        const rHiR = new Int32Array(hiR)
        rLoR[splitIdx] = mid + 1
        branch(
          rLoR,
          rHiR,
          lo5 ? new Int32Array(lo5) : undefined,
          hi5 ? new Int32Array(hi5) : undefined
        )
      }
    }

    branch(loR0, hiR0, lo50, hi50)
  } else if (mixed && packer4) {
    const found = enumNonMonoMixed(
      problem,
      packer5,
      packer4,
      baseStats,
      cols,
      rVals,
      scaleHi,
      scaleLo,
      incumbent,
      limitedMask ? placed.fits : undefined
    )
    if (found) {
      bestR5.set(found.r5)
      bestR4.set(found.r4)
      foundBetter = true
    }
  } else {
    const found = enumNonMonoUniform(
      problem,
      allPacker,
      baseStats,
      cols,
      steps,
      incumbent
    )
    if (found) {
      bestCounts.set(found.counts)
      foundBetter = true
    }
  }

  if (foundBetter) {
    if (!mixed) return allPacker.buildLayout(bestCounts)
    const layout5 = packer5.buildLayout(bestR5)
    const layout4 = packer4!.buildLayout(bestR4)
    const merged: KqmPiece[] = new Array(specs.length)
    idx5.forEach((slot, i) => (merged[slot] = layout5[i]))
    idx4.forEach((slot, i) => (merged[slot] = layout4[i]))
    return merged
  }
  return bestLayout
}

/**
 * 100% exact global tier roll allocation for fixed `(sets, mains, tier)`.
 * Accepts a lazy warm-start builder (invoked only if root upper bound passes `cutoff`).
 */
export function solveTierExact(
  problem: KqmProblem,
  sets: KqmSets,
  mains: KqmMains,
  mainValues: KqmMainValues,
  tier: KqmTier,
  getWarm: () => { layout: KqmPiece[]; score: KqmScore } | undefined,
  cutoff?: KqmScore
):
  | { rolls: KqmRolls; score: KqmScore; mains: KqmMains; layout: KqmPiece[] }
  | undefined {
  const rollVals = allSubstatKeys.map((k) => kqmRollValue(k, problem.standard))
  const col = allSubstatKeys.map((k) => problem.columnOf(k))
  const limits = tierStats(problem, tier)
  const { wantedIndices, wantedMask } = limits
  const readSet = new Set(wantedIndices.map((j) => allSubstatKeys[j]))
  const specs = pieceSpecs(sets, mains, mainValues, tier, readSet)
  const baseStats = problem.statsOf(
    kqmStatValues(
      { sets, mains, rolls: {}, standard: problem.standard },
      mainValues
    )
  )
  const dag = problem.dag?.()
  const analysis = dag ? analyzeKqmFormula(dag, baseStats, rollVals) : undefined

  const idx5: number[] = []
  const idx4: number[] = []
  specs.forEach((s, i) => (s.scale === 1 ? idx5 : idx4).push(i))
  const specs5 = idx5.map((i) => specs[i])
  const specs4 = idx4.map((i) => specs[i])

  const layout =
    isUniformPieces(specs5, wantedMask) && isUniformPieces(specs4, wantedMask)
      ? solveNonSpillTierExact(
          problem,
          specs,
          idx5,
          idx4,
          wantedIndices,
          baseStats,
          rollVals,
          analysis,
          getWarm,
          limits,
          cutoff
        )
      : solveSpillTierExact(
          problem,
          specs,
          baseStats,
          rollVals,
          wantedMask,
          analysis,
          getWarm(),
          limits,
          cutoff
        )
  return layout
    ? finishTierLayout(problem, specs, baseStats, col, rollVals, mains, layout)
    : undefined
}
