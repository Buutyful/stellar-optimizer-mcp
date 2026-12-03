import { databaseSnapshot, type Snapshot } from '@genshin-optimizer/engine/team'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { kqmWorkersBusy, releaseKqmWorkers } from '@genshin-optimizer/gi/solver'
import { kqmBuildersBusy, releaseKqmBuilders } from './kqmBuildPool'
import type {
  SensitivityArgs,
  SensitivityJob,
  SensitivityTotals,
} from './sensitivityJobs'

export interface SensitivityRequest {
  snapshot: Snapshot
  args: SensitivityArgs
  jobs: readonly SensitivityJob[]
}
export type SensitivityResponse =
  | { base: number | undefined }
  | { index: number; totals: SensitivityTotals }
  | { done: true }
  | { error: string }

/** The team's part of the database, with the result's artifacts and weapons (whoever has them) */
export function sensitivitySnapshot(
  database: ArtCharDatabase,
  { teamId, subject }: SensitivityArgs
): Snapshot {
  return databaseSnapshot(database, {
    teamId,
    ...('result' in subject
      ? {
          extraArtifactIds: Object.values(subject.result.builds).flatMap(
            (build) => Object.values(build ?? {})
          ),
          extraWeaponIds: Object.values(subject.result.weapons ?? {}),
        }
      : {}),
  })
}

/** How often a table waiting for a run's workers looks again */
const WAIT_MS = 500

/**
 * The jobs of a sensitivity table (`sensitivityJobs`) in a worker of their own, on a snapshot of
 * the team's part of the database: `base` first, then each job's totals as it finishes, then
 * `end` (with the error when the worker failed, its jobs still to do). Undefined where workers
 * are missing; the returned function stops it. It waits while a KQM run or pick has its workers
 * busy, and ends them (kept a while for the next pick) before it starts: one more worker beside
 * them can run the tab out of memory (every worker's heap shares one ~4 GB cage in Chrome).
 */
export function backgroundSensitivity(
  database: ArtCharDatabase,
  args: SensitivityArgs,
  jobs: readonly SensitivityJob[],
  on: {
    base: (total: number | undefined) => void
    job: (index: number, totals: SensitivityTotals) => void
    end: (error?: unknown) => void
  }
): (() => void) | undefined {
  if (typeof Worker === 'undefined') return undefined
  const snapshot = sensitivitySnapshot(database, args)
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let ended = false
  const stop = () => {
    ended = true
    clearTimeout(timer)
    worker?.terminate()
  }
  const end = (error?: unknown) => {
    if (ended) return
    stop()
    on.end(error)
  }
  const runBusy = () => kqmWorkersBusy() || kqmBuildersBusy()
  /** False when no worker could be made */
  const spawn = () => {
    releaseKqmWorkers(0)
    releaseKqmBuilders(0)
    let started: Worker
    try {
      // @ts-expect-error TS1470 (the app's bundler loads this as an ES module)
      started = new Worker(new URL('./sensitivity.worker.ts', import.meta.url), {
        type: 'module',
      })
    } catch {
      return false
    }
    worker = started
    started.onmessage = ({ data }: MessageEvent<SensitivityResponse>) => {
      if (ended) return
      if ('error' in data) end(new Error(data.error))
      else if ('done' in data) end()
      else if ('index' in data) on.job(data.index, data.totals)
      else on.base(data.base)
    }
    started.onerror = (event) => {
      event.preventDefault()
      end(new Error(event.message || 'The sensitivity worker could not load.'))
    }
    try {
      started.postMessage({ snapshot, args, jobs } satisfies SensitivityRequest)
    } catch (error) {
      end(error)
    }
    return true
  }
  const wait = () => {
    if (ended) return
    if (runBusy()) timer = setTimeout(wait, WAIT_MS)
    else if (!spawn()) end(new Error('The sensitivity worker could not start.'))
  }
  if (runBusy()) timer = setTimeout(wait, WAIT_MS)
  else if (!spawn()) return undefined
  return stop
}
