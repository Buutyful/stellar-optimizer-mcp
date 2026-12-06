import { databaseSnapshot } from '@genshin-optimizer/engine/team'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import type { TeamOptRunJob } from './runTeam'
import { hash53 } from './solveMemo'

/**
 * What a job carries that changes how its run goes, not the question it answers (a warm start
 * only sets where its search begins, the solves kept only spare searches)
 */
const NOT_INPUTS = new Set<string>([
  'maxWorkers',
  'lowImpact',
  'warmStarts',
  'solveMemo',
  'coldMemo',
])

function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_, inner) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
      : inner
  )
}

/** A stored value without `lastEdit`: written on every edit, read by no run */
function withoutLastEdit(value: string) {
  if (!value.includes('"lastEdit"')) return value
  try {
    const parsed: unknown = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const { lastEdit: _, ...rest } = parsed as Record<string, unknown>
      return JSON.stringify(rest)
    }
  } catch {
    // (not JSON: as it is)
  }
  return value
}

/**
 * A run's fingerprint: the engine's version, the job, and the database snapshot its worker is sent
 * (`startTeamOptWorker`). Runs with the same fingerprint find the same result, so one found before
 * answers them. Undefined for a job that only evaluates or ranks a result.
 */
export function teamOptRunFingerprint(
  database: ArtCharDatabase,
  job: TeamOptRunJob,
  engineVersion: string
): string | undefined {
  if (job.refreshFrom || job.rankFrom) return undefined
  const inputs = Object.fromEntries(
    Object.entries(job).filter(([key]) => !NOT_INPUTS.has(key))
  )
  const { entries } = databaseSnapshot(database, {
    teamId: job.teamId,
    artifacts: 'all',
    allEquipment: true,
  })
  const stored = Object.keys(entries)
    .sort()
    .map((key) => `${key}=${withoutLastEdit(entries[key])}`)
    .join('\n')
  return [engineVersion, sortedJson(inputs), stored].map(hash53).join('-')
}
