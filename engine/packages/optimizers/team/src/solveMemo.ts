import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { OptNode } from '@genshin-optimizer/gi/wr'
import type { TeamOptSolveInput } from './solveTypes'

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

/** A problem's solve: its best build, or a value its best is proven to be below */
export interface SolveMemoValue {
  best?: { value: number; artifactIds: string[] }
  below?: number
}

/** A solve kept: its problem's key (`solveKey`) and what was found */
export type SolveMemoEntry = [key: string, value: SolveMemoValue]

/**
 * Solves already done: the best build of a problem (its top 1, whatever floor it was searched
 * with), or a value its best is proven to be below (a search that found nothing above a floor).
 * Kept across runs: re-running after a small change, most members' problems are the same.
 */
export type SolveMemo = Map<string, SolveMemoValue>
export const solveMemo: SolveMemo = new Map()

export const SOLVE_MEMO_SIZE = 2000

/** The keys solved since the last export (`exportSolveMemo`) */
const fresh = new Set<string>()

/** Keeps a solve, the least recently kept one dropped past `SOLVE_MEMO_SIZE` */
export function rememberSolve(key: string, value: SolveMemoValue) {
  const oldest = solveMemo.keys().next().value
  remember(solveMemo, key, value, SOLVE_MEMO_SIZE)
  fresh.add(key)
  if (oldest !== undefined && !solveMemo.has(oldest)) fresh.delete(oldest)
}

/** Keeps an answer as the memo's newest, the oldest forgotten beyond `size` */
export function remember<T>(
  memo: Map<string, T>,
  key: string,
  entry: T,
  size: number
) {
  memo.delete(key)
  memo.set(key, entry)
  if (memo.size > size) memo.delete(memo.keys().next().value as string)
}

/** The solves kept since the last export, for a later run's worker (`importSolveMemo`) */
export function exportSolveMemo(): SolveMemoEntry[] {
  const entries = [...fresh].flatMap((key): SolveMemoEntry[] => {
    const value = solveMemo.get(key)
    return value ? [[key, value]] : []
  })
  fresh.clear()
  return entries
}

/**
 * Solves an earlier worker kept (its `exportSolveMemo`), while there is room: a best build known
 * stays, else the lowest bound. A problem's key holds what its answer depends on, but not the
 * engine's code: entries are only for the engine that found them.
 */
export function importSolveMemo(entries: readonly SolveMemoEntry[]) {
  for (const [key, { best, below }] of entries) {
    const known = solveMemo.get(key)
    if (known?.best) continue
    if (!known && solveMemo.size >= SOLVE_MEMO_SIZE) continue
    if (best) solveMemo.set(key, { best })
    else if (below !== undefined)
      solveMemo.set(key, { below: Math.min(below, known?.below ?? below) })
  }
}

export const PROBLEM_MEMO_SIZE = 1024

export const problemMemo = new Map<
  string,
  | {
      objective: OptNode
      constraints: {
        characterKey: CharacterKey
        value: OptNode
        min: number
        path: string[]
      }[]
      unmetOthers: Set<CharacterKey>
    }
  | undefined
>()

/** Forgets every solve and compiled problem cached across runs (tests; or clean benchmarks). */
export function clearTeamOptSolveMemo() {
  solveMemo.clear()
  problemMemo.clear()
  fresh.clear()
}

/** The highest of an input's floors (constraints on the objective itself, `objective ≥ x`) */
export const floorOf = ({
  objective,
  constraints,
}: Pick<TeamOptSolveInput, 'objective' | 'constraints'>): number =>
  constraints.reduce(
    (floor, { value, min }) =>
      value === objective ? Math.max(floor, min) : floor,
    Number.NEGATIVE_INFINITY
  )

/** What a problem is, whatever it must beat: `input` without its floors */
export function solveKey(input: TeamOptSolveInput): string {
  const constraints = input.constraints
    .filter(({ value }) => value !== input.objective)
    .map(({ value, min }) => `${nodePrint(value)}>=${min}`)
  const arts = input.arts
    .map((a) =>
      [
        a.id,
        a.setKey,
        a.slotKey,
        a.rarity,
        a.level,
        a.mainStatKey,
        ...a.substats.map((sub) => `${sub.key}:${sub.accurateValue}`),
      ].join('|')
    )
    .sort()
    .join(';')
  return [
    input.characterKey,
    nodePrint(input.objective),
    constraints.sort().join(','),
    hash53(arts),
    hash53(JSON.stringify(input.exclusion)),
    input.mainStatAssumptionLevel,
  ].join('#')
}
