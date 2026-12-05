import type {
  SolveMemoEntry,
  TeamOptRunJob,
} from '@genshin-optimizer/engine/optimizers/team'
import {
  clearTeamOptSolveMemo,
  disposeTeamOptWorkerPool,
  teamOptRunFingerprint,
} from '@genshin-optimizer/engine/optimizers/team'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import type { DoneRunState } from './cacheStore'
import { runCacheStore } from './cacheStore'

/**
 * How a run uses the cache: `use` takes a result found before with the same fingerprint; `refresh`
 * searches again, from builds earlier runs found when they beat the members' own (`warmStartsFor`);
 * `off` searches again from the members' own gear (a cold reference run)
 */
export type RunCacheMode = 'use' | 'refresh' | 'off'

const nextModes = new Map<string, RunCacheMode>()

/** How the team's next run uses the cache (the agent's `cache`, the run dialog's Start fresh) */
export function setNextRunCache(teamId: string, mode: RunCacheMode) {
  nextModes.set(teamId, mode)
}

/** How this run uses the cache: as set for it, else `use` */
export function takeRunCache(teamId: string): RunCacheMode {
  const mode = nextModes.get(teamId) ?? 'use'
  nextModes.delete(teamId)
  return mode
}

/** (a cache that fails, as IndexedDB can, is a cache that has nothing) */
async function quietly<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work()
  } catch (error) {
    console.warn('Team optimize run cache:', error)
    return undefined
  }
}

/**
 * The result a run with this job would find, found before: with the same fingerprint, or for a Quick
 * search the same with a Full one (with the fingerprint it is kept under)
 */
export async function findCachedRun(
  database: ArtCharDatabase,
  job: TeamOptRunJob,
  version: string
): Promise<DoneRunState | undefined> {
  const keys = [
    teamOptRunFingerprint(database, job, version),
    job.teamOpt.fullSearch
      ? undefined
      : teamOptRunFingerprint(
          database,
          { ...job, teamOpt: { ...job.teamOpt, fullSearch: true } },
          version
        ),
  ]
  for (const key of keys) {
    if (!key) continue
    const entry = await quietly(() => runCacheStore().getRun(key))
    if (entry) return { ...entry.state, fingerprint: key }
  }
  return undefined
}

const dpsOf = ({ result }: DoneRunState) =>
  result.after.total / (result.rotationTime || 1)

/**
 * Keeps a run's result under its fingerprint. A better one already kept for it stays: a run can
 * settle below a team another one found.
 */
export async function saveCachedRun(
  fingerprint: string,
  version: string,
  teamId: string,
  state: DoneRunState
) {
  const store = runCacheStore()
  const known = await quietly(() => store.getRun(fingerprint))
  if (known && dpsOf(known.state) > dpsOf(state)) return
  const {
    cache: _hit,
    fingerprint: _key,
    optionsRunning: _running,
    ...kept
  } = state
  const now = Date.now()
  await quietly(() =>
    store.putRun({
      fingerprint,
      engineVersion: version,
      teamId,
      state: kept,
      createdAt: known?.createdAt ?? now,
      lastUsedAt: now,
    })
  )
}

/** The solves kept for this engine (as many as a worker keeps) */
export const MAX_KEPT_SOLVES = 2000

/** The solves earlier runs kept with this engine, for the next run's worker */
export async function loadSolveMemo(
  version: string
): Promise<SolveMemoEntry[]> {
  return (await quietly(() => runCacheStore().getMemo(version))) ?? []
}

/** Keeps a run's new solves with the ones kept before, the latest `MAX_KEPT_SOLVES` */
export async function saveSolveMemo(
  version: string,
  fresh: readonly SolveMemoEntry[],
  max = MAX_KEPT_SOLVES
) {
  const kept = new Map(await loadSolveMemo(version))
  for (const [key, value] of fresh) {
    kept.delete(key)
    kept.set(key, value)
  }
  const entries = [...kept].slice(-max)
  await quietly(() => runCacheStore().putMemo(version, entries))
}

/**
 * Forgets every result, build and solve kept, the warm worker's and this page's solves too (a
 * running worker finishes as it is)
 */
export async function clearRunCache() {
  disposeTeamOptWorkerPool()
  clearTeamOptSolveMemo()
  await quietly(() => runCacheStore().clear())
}
