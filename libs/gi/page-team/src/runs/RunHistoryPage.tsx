import { InfoTooltipInline, PageHeader } from '@genshin-optimizer/common/ui'
import { useDatabase } from '@genshin-optimizer/gi/db-ui'
import {
  type AgentComparison,
  type AgentRun,
  MAX_AGENT_COMPARISONS,
  MAX_AGENT_RUNS,
  useAgentHistory,
} from '@genshin-optimizer/gi/ui'
import { Box } from '@mui/material'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { riseInSx } from '../TeamOptimize/motion'
import { EmptyLine, hairline, numSx, Panel, Pill } from '../TeamOptimize/ui'
import { ComparisonRow } from './ComparisonEntry'
import { RunRow, runScore } from './RunEntry'

type Entry =
  | { kind: 'run'; id: string; teamId: string; at: number; run: AgentRun }
  | {
      kind: 'comparison'
      id: string
      teamId: string
      at: number
      comparison: AgentComparison
    }

const timeOf = (iso: string | undefined) => {
  const time = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(time) ? 0 : time
}
const idNumber = (id: string) => Number(id.slice(1)) || 0

/**
 * What the AI agent has seen in this browser (`#/teams/runs`), newest first: its Team optimize runs
 * (each with its team, its DPS against the best run shown, and on opening its members' gear and
 * the settings it was found with) and its Investment comparisons (the best ways to spend each number
 * of pulls, from a run). A team's page keeps only its latest result: this keeps them all.
 */
export default function RunHistoryPage() {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const { runs, comparisons } = useAgentHistory(database.dbIndex)
  const [teamId, setTeamId] = useState<string>()
  const teamName = (entry: { teamId: string; teamName?: string }) =>
    database.teams.get(entry.teamId)?.name || entry.teamName || entry.teamId
  const entries = useMemo<Entry[]>(
    () =>
      [
        ...runs.map((run) => ({
          kind: 'run' as const,
          id: run.runId,
          teamId: run.teamId,
          at: timeOf(run.foundAt),
          run,
        })),
        ...comparisons.map((comparison) => ({
          kind: 'comparison' as const,
          id: comparison.id,
          teamId: comparison.teamId,
          at: timeOf(comparison.foundAt),
          comparison,
        })),
      ].sort((a, b) => b.at - a.at || idNumber(b.id) - idNumber(a.id)),
    [runs, comparisons]
  )
  const teams = useMemo(() => {
    const seen = new Map<
      string,
      { teamId: string; teamName?: string; count: number }
    >()
    for (const run of runs) {
      const team = seen.get(run.teamId)
      if (team) team.count++
      else seen.set(run.teamId, { ...run, count: 1 })
    }
    for (const comparison of comparisons) {
      const team = seen.get(comparison.teamId)
      if (team) team.count++
      else seen.set(comparison.teamId, { ...comparison, count: 1 })
    }
    return [...seen.values()]
  }, [runs, comparisons])
  // (a team whose entries are all gone shows all again)
  const activeTeam = teams.some((team) => team.teamId === teamId)
    ? teamId
    : undefined
  const shown = activeTeam
    ? entries.filter((entry) => entry.teamId === activeTeam)
    : entries

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        maxWidth: 1200,
        mx: 'auto',
        width: '100%',
      }}
    >
      <PageHeader
        title={
          <Box
            component="span"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}
          >
            {t('runs.title', 'Run history')}
            <InfoTooltipInline
              title={t('runs.info', {
                defaultValue:
                  'What the AI agent has seen in this browser: its Team optimize results (the latest {{runs}}), with the settings and constellations each was found with, and its Investment comparisons (the latest {{comparisons}}). A team’s page keeps only its latest result and comparison; here they all stay.',
                runs: MAX_AGENT_RUNS,
                comparisons: MAX_AGENT_COMPARISONS,
              })}
            />
          </Box>
        }
        count={entries.length || undefined}
      />
      {teams.length > 1 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          <Pill selected={!activeTeam} onClick={() => setTeamId(undefined)}>
            {t('runs.allTeams', 'All teams')}
          </Pill>
          {teams.map((team) => (
            <Pill
              key={team.teamId}
              selected={activeTeam === team.teamId}
              onClick={() => setTeamId(team.teamId)}
            >
              {teamName(team)}
              <Box component="span" sx={{ ...numSx, opacity: 0.6 }}>
                {team.count}
              </Box>
            </Pill>
          ))}
        </Box>
      )}
      {entries.length ? (
        <HistoryList entries={shown} runs={runs} teamName={teamName} />
      ) : (
        <EmptyLine
          info={t(
            'runs.emptyInfo',
            'A run is kept each time the AI agent runs Team optimize (run_team_optimize) or reads a team’s result, and a comparison each time it runs or reads an Investment comparison (run_investment).'
          )}
        >
          {t('runs.empty', 'No runs yet')}
        </EmptyLine>
      )}
    </Box>
  )
}

/** The entries, newest first: each run against the best run shown */
export function HistoryList({
  entries,
  runs,
  teamName,
}: {
  entries: Entry[]
  /** Every run kept (a comparison's own run can be filtered out) */
  runs: AgentRun[]
  teamName: (entry: { teamId: string; teamName?: string }) => string
}) {
  const shownRuns = entries.flatMap((entry) =>
    entry.kind === 'run' ? [entry.run] : []
  )
  const best = shownRuns.length
    ? shownRuns.reduce((a, b) => (runScore(b) > runScore(a) ? b : a))
    : undefined
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) =>
    setOpen((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return (
    <Panel sx={{ p: 0, m: 0, overflow: 'hidden' }} component="ol">
      {entries.map((entry, i) => (
        <Box
          component="li"
          key={entry.id}
          sx={{
            listStyle: 'none',
            borderTop: i ? hairline : undefined,
            ...riseInSx(Math.min(i, 8) * 45),
          }}
        >
          {entry.kind === 'run' ? (
            <RunRow
              run={entry.run}
              best={best}
              teamName={teamName(entry.run)}
              open={open.has(entry.id)}
              onToggle={() => toggle(entry.id)}
            />
          ) : (
            <ComparisonRow
              comparison={entry.comparison}
              baseRun={
                entry.comparison.resultSavedAt === undefined
                  ? undefined
                  : runs.find(
                      (run) =>
                        run.teamId === entry.teamId &&
                        run.savedAt === entry.comparison.resultSavedAt
                    )
              }
              teamName={teamName(entry.comparison)}
              open={open.has(entry.id)}
              onToggle={() => toggle(entry.id)}
            />
          )}
        </Box>
      ))}
    </Panel>
  )
}
