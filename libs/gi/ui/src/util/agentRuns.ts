import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useMemo, useSyncExternalStore } from 'react'

/**
 * The Team optimize results the agent has seen (gi/page-team agent/runHistory.ts keeps them, compare_runs and
 * the Run history page read them): in this browser (localStorage), the latest 40, each compact
 * with the settings and constellations it was found with.
 */
const STORAGE_KEY = 'agentRuns'
export const MAX_AGENT_RUNS = 40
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
  dps: number | null
  damage: number
  rotationSeconds: number | null
  members: AgentRunMember[]
}

export interface StoredAgentRuns {
  next: number
  runs: AgentRun[]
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

/** A database's runs, newest first */
export function agentRunsOf(stored: StoredAgentRuns, dbIndex: number) {
  return stored.runs
    .filter((run) => run.db === dbIndex)
    .sort((a, b) => runNumber(b) - runNumber(a))
}

const runNumber = (run: AgentRun) => Number(run.runId.slice(1)) || 0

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

/** A database's runs, newest first, kept up to date while the agent adds more */
export function useAgentRuns(dbIndex: number) {
  const raw = useSyncExternalStore(subscribe, rawRuns, () => null)
  return useMemo(() => agentRunsOf(readStored(raw), dbIndex), [raw, dbIndex])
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
