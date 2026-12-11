import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useMemo, useSyncExternalStore } from 'react'

/**
 * What the agent has seen, for the Run history page and compare_runs, kept in this browser
 * (localStorage): the Team optimize results (the latest 100, each compact with the settings and
 * constellations it was found with; gi/page-team agent/runHistory.ts keeps them) and the Investment
 * comparisons (the latest 50, each with its best paths per pull budget; agent/investment.ts). The
 * Run history page exports them as a JSON file and imports one back.
 */
const STORAGE_KEY = 'agentRuns'
export const MAX_AGENT_RUNS = 100
export const MAX_AGENT_COMPARISONS = 50
/** Sent in this tab when the runs change (the storage event only reaches the other tabs) */
const CHANGED = 'agentRunsChanged'

export interface AgentRunMember {
  key: CharacterKey
  optimized: boolean
  dps: number | null
  damage: number
  sharePercent: number
  /** runWeaponText: its key and refinement */
  weapon: string | null
  /** runSetsText: its set bonuses */
  sets: string
  /** runMainStatsText: sands / goblet / circlet */
  mainStats: string
  energyRecharge?: number
  /** The Energy Recharge the run asked of it (the ER calculator's target or the manual minimum); kept since December 2026 */
  energyNeeded?: number
}

export interface AgentRun {
  runId: string
  db: number
  teamId: string
  teamName?: string
  label?: string
  foundAt?: string
  savedAt?: number
  search: string
  settings: Record<string, unknown>
  constellations: Partial<Record<CharacterKey, number>>
  /** Each member's talents (normal attack, skill, burst); not kept before December 2026 */
  talents?: Partial<Record<CharacterKey, [number, number, number]>>
  /** The written rotation it played, when the team's page uses one */
  rotation?: string
  /** The first rotation, when the team's page writes one apart from the loop; kept since December 2026 */
  opener?: string
  dps: number | null
  damage: number
  rotationSeconds: number | null
  members: AgentRunMember[]
}

/** A way to spend some pulls: each compared member's constellation and signature refinement */
export interface AgentComparisonPath {
  cons: number[]
  /** 0: its own weapon; 1–5: its signature at that refinement */
  sig: number[]
  /** Pulls (1 constellation or 1 refinement each) */
  cost: number
  dps: number
  /** Misses an Energy Recharge or other minimum */
  unmet?: boolean
  /** The rotation it was played with, when not the team's own */
  rotation?: string
  seconds?: number
  /** Members whose Energy Recharge target these copies lower: `[from, to]` in % */
  energyLowered?: Partial<Record<CharacterKey, [number, number]>>
}

/** One constellation or refinement on its own */
export interface AgentComparisonSingle {
  dps: number
  unmet?: boolean
  /** Members whose Energy Recharge target this copy lowers: `[from, to]` in % */
  energyLowered?: Partial<Record<CharacterKey, [number, number]>>
}

/** An Investment comparison: the best ways to spend each number of pulls, from a result */
export interface AgentComparison {
  id: string
  db: number
  teamId: string
  teamName?: string
  foundAt: string
  /** When the Team optimize result it compares from was saved (its run, if the agent kept it) */
  resultSavedAt?: number
  /** The members compared, in team order, and each one's signature weapon (null: none) */
  keys: CharacterKey[]
  signatures: (string | null)[]
  base: { cons: number[]; sig: number[]; dps: number; seconds?: number }
  /** The pulls compared */
  pulls: number
  /** For each budget, its best paths (best first) */
  byBudget: { pulls: number; paths: AgentComparisonPath[] }[]
  /** Each member's constellations and signature refinements on their own (by level) */
  singles: {
    cons: Record<number, AgentComparisonSingle>
    sig: Record<number, AgentComparisonSingle>
  }[]
  /** Every set of copies up to `pulls`, each one played, when the comparison was asked for all */
  points?: AgentComparisonPath[]
}

export interface StoredAgentRuns {
  next: number
  runs: AgentRun[]
  nextComparison?: number
  comparisons?: AgentComparison[]
}

function readStored(raw: string | null): StoredAgentRuns {
  try {
    const stored = JSON.parse(raw ?? 'null')
    if (stored && Array.isArray(stored.runs) && typeof stored.next === 'number')
      return stored as StoredAgentRuns
  } catch {
    // (unreadable: start again)
  }
  return { next: 1, runs: [] }
}

function rawRuns() {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function loadAgentRuns(): StoredAgentRuns {
  return readStored(rawRuns())
}

export function saveAgentRuns(stored: StoredAgentRuns) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // (storage full or off: the history is only not kept)
    return
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED))
}

const EXPORT_FORMAT = 'stellar-agent-runs'

/** The whole history (every database's), as a JSON file to keep or move to another browser */
export function exportAgentRuns(stored: StoredAgentRuns) {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      ...stored,
    },
    null,
    2
  )
}

const runKey = (run: AgentRun) =>
  `${run.db}|${run.teamId}|${run.foundAt}|${run.dps ?? run.damage}|${run.label ?? ''}`
const comparisonKey = (comparison: AgentComparison) =>
  `${comparison.db}|${comparison.teamId}|${comparison.foundAt}|${comparison.base.dps}|${comparison.pulls}`

/** `id`, or when another entry has it, the first number past `next` and every id taken */
function freeId(id: string, prefix: string, taken: Set<string>, next: number) {
  if (id.startsWith(prefix) && idNumber(id) > 0 && !taken.has(id)) return id
  return `${prefix}${Math.max(next, ...[...taken].map((t) => idNumber(t) + 1))}`
}

/**
 * `current` with the runs and comparisons of an exported file it does not have yet (the same
 * database, team, time and result), each keeping its id unless one here has it; the caps then keep
 * the latest. Throws on a file that is not an exported history.
 */
export function importAgentRuns(current: StoredAgentRuns, json: string) {
  let file: unknown
  try {
    file = JSON.parse(json)
  } catch {
    throw new Error('Not a JSON file')
  }
  const imported = file as Partial<StoredAgentRuns> & { format?: unknown }
  if (
    !imported ||
    typeof imported !== 'object' ||
    imported.format !== EXPORT_FORMAT ||
    !Array.isArray(imported.runs)
  )
    throw new Error('Not an exported Run history')

  const runs = [...current.runs]
  const comparisons = [...(current.comparisons ?? [])]
  const runKeys = new Set(runs.map(runKey))
  const comparisonKeys = new Set(comparisons.map(comparisonKey))
  const runIds = new Set(runs.map((run) => run.runId))
  const comparisonIds = new Set(comparisons.map((comparison) => comparison.id))
  let added = 0
  let addedComparisons = 0
  for (const run of imported.runs) {
    if (!run || typeof run.runId !== 'string' || runKeys.has(runKey(run)))
      continue
    const runId = freeId(run.runId, 'r', runIds, current.next)
    runIds.add(runId)
    runKeys.add(runKey(run))
    runs.push({ ...run, runId })
    added++
  }
  for (const comparison of imported.comparisons ?? []) {
    if (
      !comparison ||
      typeof comparison.id !== 'string' ||
      comparisonKeys.has(comparisonKey(comparison))
    )
      continue
    const id = freeId(
      comparison.id,
      'i',
      comparisonIds,
      current.nextComparison ?? 1
    )
    comparisonIds.add(id)
    comparisonKeys.add(comparisonKey(comparison))
    comparisons.push({ ...comparison, id })
    addedComparisons++
  }
  // (oldest first, as they were kept: the caps keep the latest)
  const byTime =
    <T extends { foundAt?: string }>(id: (entry: T) => string) =>
    (a: T, b: T) =>
      timeOf(a.foundAt) - timeOf(b.foundAt) || idNumber(id(a)) - idNumber(id(b))
  // (the next ids: past every id kept or imported)
  const after = (from: number, ids: Set<string>) =>
    Math.max(from, ...[...ids].map((id) => idNumber(id) + 1))
  const stored: StoredAgentRuns = {
    next: after(current.next, runIds),
    runs: runs.sort(byTime((run) => run.runId)).slice(-MAX_AGENT_RUNS),
    nextComparison: after(current.nextComparison ?? 1, comparisonIds),
    comparisons: comparisons
      .sort(byTime((comparison) => comparison.id))
      .slice(-MAX_AGENT_COMPARISONS),
  }
  return { stored, added, addedComparisons }
}

/** A database's runs, newest first */
export function agentRunsOf(stored: StoredAgentRuns, dbIndex: number) {
  return stored.runs
    .filter((run) => run.db === dbIndex)
    .sort((a, b) => idNumber(b.runId) - idNumber(a.runId))
}

/** A database's Investment comparisons, newest first */
export function agentComparisonsOf(stored: StoredAgentRuns, dbIndex: number) {
  return (stored.comparisons ?? [])
    .filter((comparison) => comparison.db === dbIndex)
    .sort((a, b) => idNumber(b.id) - idNumber(a.id))
}

const idNumber = (id: string) => Number(id.slice(1)) || 0
const timeOf = (iso: string | undefined) => {
  const time = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(time) ? 0 : time
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onChange()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(CHANGED, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(CHANGED, onChange)
  }
}

/**
 * A database's runs and Investment comparisons, newest first, kept up to date while the agent adds
 * more
 */
export function useAgentHistory(dbIndex: number) {
  const raw = useSyncExternalStore(subscribe, rawRuns, () => null)
  return useMemo(() => {
    const stored = readStored(raw)
    return {
      runs: agentRunsOf(stored, dbIndex),
      comparisons: agentComparisonsOf(stored, dbIndex),
    }
  }, [raw, dbIndex])
}

/* ---------- an Investment comparison's paths ---------- */

type Pulls = Pick<AgentComparisonPath, 'cons' | 'sig'>

/** Whether `path` keeps every pull of `from` (each member as far or further) */
const keepsPulls = (path: Pulls, from: Pulls) =>
  path.cons.every((cons, i) => cons >= from.cons[i]) &&
  path.sig.every((sig, i) => sig >= from.sig[i])

/**
 * One pull at a time: from the base, for each budget the best path kept that keeps the previous
 * step's pulls (one that meets the requirements first). It stops at a budget where none does.
 */
export function comparisonLadder(comparison: AgentComparison) {
  const steps: AgentComparisonPath[] = []
  let from: Pulls = comparison.base
  for (const { pulls, paths } of comparison.byBudget) {
    if (pulls !== steps.length + 1) break
    const keeping = paths.filter((path) => keepsPulls(path, from))
    const next = keeping.find((path) => !path.unmet) ?? keeping[0]
    if (!next) break
    steps.push(next)
    from = next
  }
  return steps
}

/** What `to` adds to `from`: each member's constellations, then its signature's refinements */
export function comparisonChanges(
  comparison: AgentComparison,
  from: Pulls,
  to: Pulls
) {
  return comparison.keys.flatMap((key, i) => [
    ...(to.cons[i] > from.cons[i]
      ? [{ key, kind: 'cons' as const, from: from.cons[i], to: to.cons[i] }]
      : []),
    ...(to.sig[i] > from.sig[i]
      ? [
          {
            key,
            kind: 'sig' as const,
            weapon: comparison.signatures[i],
            from: from.sig[i],
            to: to.sig[i],
          },
        ]
      : []),
  ])
}

/* ---------- a member's gear, as text ---------- */

export function runWeaponText(weapon: {
  key: string
  refinement: number
  hypothetical?: boolean
}) {
  return `${weapon.key} R${weapon.refinement}${weapon.hypothetical ? ' (hypothetical)' : ''}`
}

export function readRunWeapon(text: string | null) {
  const match = text?.match(/^(\w+) R(\d)( \(hypothetical\))?$/)
  return match
    ? { key: match[1], refinement: Number(match[2]), hypothetical: !!match[3] }
    : undefined
}

const NO_SET = 'no set bonus'

export function runSetsText(sets: Record<string, number> | undefined) {
  return (
    Object.entries(sets ?? {})
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([set, count]) => `${count >= 4 ? 4 : 2}pc ${set}`)
      .join(' + ') || NO_SET
  )
}

/** The set bonuses: each set with 2 or 4 pieces */
export function readRunSets(text: string) {
  if (text === NO_SET) return []
  return text.split(' + ').flatMap((part) => {
    const match = part.match(/^(\d)pc (\w+)$/)
    return match ? [{ key: match[2], pieces: Number(match[1]) }] : []
  })
}

const mainStatSlots = ['sands', 'goblet', 'circlet'] as const

export function runMainStatsText(
  mainStats: Record<string, string> | undefined
) {
  return mainStatSlots.map((slot) => mainStats?.[slot] ?? '-').join(' / ')
}

/** Sands, goblet and circlet's main stats (undefined: no piece) */
export function readRunMainStats(text: string) {
  const stats = text.split(' / ')
  return mainStatSlots.map((_, i) =>
    stats[i] && stats[i] !== '-' ? stats[i] : undefined
  )
}
