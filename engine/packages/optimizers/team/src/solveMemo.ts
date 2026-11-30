import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { OptNode } from '@genshin-optimizer/gi/wr'
import type { TeamOptSolveInput } from './solveTypes'

/**
 * Builds for the whole team at once: the rotation's damage (every member's attacks, with every
 * buff the members give each other) is maximized, and no artifact goes to two members.
 *
 * Members are optimized one at a time, the others staying fixed (the biggest damage dealer
 * first), with the team's damage as the target: a support whose set or stats buff the others
 * picks what helps the team most, not what makes its own hits biggest. Rounds repeat until no
 * member's build changes (or `maxRounds`), as a member's best build depends on the others'.
 *
 * Once the members' own steps settle, exchanges between members are tried too (a member's step
 * does not take what a settled member holds): a member re-optimized with the others' pieces, and
 * two members swapping the pieces of a slot or their weapons, kept when the team gains.
 *
 * An energy weapon (`TeamOpt.weaponEnergy`) lowers the whole team's Energy Recharge requirements:
 * when a member's weapon would change another member's requirement, that member is re-optimized
 * with it before the weapon is judged, so the weapon is worth what the team gains (or loses).
 */
/** A 53-bit string hash (cyrb53): fingerprints of formulas and artifact pools */
export function hash53(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const nodePrints = new WeakMap<OptNode, string>()

/** A formula's fingerprint: equal formulas (same operations, constants and reads) print the same */
function nodePrint(node: OptNode): string {
  let print = nodePrints.get(node)
  if (print) return print
  switch (node.operation) {
    case 'const':
      print = `c${node.value}`
      break
    case 'read':
      print = `r${node.path.join('.')}`
      break
    default:
      print = hash53(
        `${node.operation}(${(node.operands as OptNode[]).map(nodePrint).join(',')})`
      )
  }
  nodePrints.set(node, print)
  return print
}

/**
 * Solves already done: the best build of a problem (its top 1, whatever floor it was searched
 * with), or a value its best is proven to be below (a search that found nothing above a floor).
 * Kept across runs: re-running after a small change, most members' problems are the same.
 */
export const solveMemo = new Map<
  string,
  { best?: { value: number; artifactIds: string[] }; below?: number }
>()

export const SOLVE_MEMO_SIZE = 400

export const PROBLEM_MEMO_SIZE = 1024

export const problemMemo = new Map<
  string,
  | {
      objective: OptNode
      constraints: { value: OptNode; min: number; path: string[] }[]
      unmetOthers: Set<CharacterKey>
    }
  | undefined
>()

/** Forgets every solve and compiled problem cached across runs (tests; or clean benchmarks). */
export function clearTeamOptSolveMemo() {
  solveMemo.clear()
  problemMemo.clear()
}

/**
 * `input` without its floors (constraints on the objective itself, `objective ≥ x`): what a
 * problem is, whatever it must beat. And the highest of those floors.
 */
export function solveKey(input: TeamOptSolveInput): {
  key: string
  floor: number
} {
  let floor = Number.NEGATIVE_INFINITY
  const constraints: string[] = []
  for (const { value, min } of input.constraints)
    if (value === input.objective) floor = Math.max(floor, min)
    else constraints.push(`${nodePrint(value)}>=${min}`)
  const arts = input.arts
    .map((a) =>
      [
        a.id,
        a.setKey,
        a.slotKey,
        a.rarity,
        a.level,
        a.mainStatKey,
        ...a.substats.map((sub) => `${sub.key}:${sub.value}`),
      ].join('|')
    )
    .sort()
    .join(';')
  const key = [
    input.characterKey,
    nodePrint(input.objective),
    constraints.sort().join(','),
    hash53(arts),
    JSON.stringify(input.exclusion),
    input.mainStatAssumptionLevel,
  ].join('#')
  return { key, floor }
}
