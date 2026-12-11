import { InfoTooltipInline, PageHeader } from '@genshin-optimizer/common/ui'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import {
  type AgentComparison,
  type AgentRun,
  CharacterName,
  MAX_AGENT_COMPARISONS,
  MAX_AGENT_RUNS,
  useAgentHistory,
} from '@genshin-optimizer/gi/ui'
import { Box } from '@mui/material'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MemberAvatar } from '../TeamOptimize/MemberAvatar'
import { riseInSx } from '../TeamOptimize/motion'
import {
  EmptyLine,
  hairline,
  numSx,
  Panel,
  Pill,
  type,
} from '../TeamOptimize/ui'
import { ComparisonRow } from './ComparisonEntry'
import { HistoryTransfer } from './HistoryTransfer'
import { RunRow, runScore } from './RunEntry'
import { runCost } from './runCost'

type Entry = {
  id: string
  teamId: string
  at: number
  /** The team's members */
  keys: CharacterKey[]
} & (
  | { kind: 'run'; run: AgentRun }
  | { kind: 'comparison'; comparison: AgentComparison }
)

const timeOf = (iso: string | undefined) => {
  const time = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(time) ? 0 : time
}
const idNumber = (id: string) => Number(id.slice(1)) || 0

/** A comparison's team: its own run's members, else a run of the same team's, else the members it compared */
function comparisonMembers(
  comparison: AgentComparison,
  runs: AgentRun[]
): CharacterKey[] {
  const ofTeam = runs.filter((run) => run.teamId === comparison.teamId)
  const run =
    (comparison.resultSavedAt === undefined
      ? undefined
      : ofTeam.find((run) => run.savedAt === comparison.resultSavedAt)) ??
    ofTeam.at(-1)
  return run ? run.members.map((member) => member.key) : comparison.keys
}

/**
 * What the AI agent has seen in this browser (`#/teams/runs`), newest first: its Team optimize runs
 * (each with its team, its DPS against the best run shown, and on opening its members' gear and
 * the settings it was found with) and its Investment comparisons (the best ways to spend each number
 * of pulls, from a run). A team's page keeps only its latest result: this keeps them all.
 */
export default function RunHistoryPage() {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const { gender } = useDBMeta()
  const { runs, comparisons } = useAgentHistory(database.dbIndex)
  const [picked, setPicked] = useState<CharacterKey[]>([])
  const [teamId, setTeamId] = useState<string>()
  const [cost, setCost] = useState<number>()
  const teamName = (entry: { teamId: string; teamName?: string }) =>
    database.teams.get(entry.teamId)?.name || entry.teamName || entry.teamId
  const entries = useMemo<Entry[]>(
    () =>
      [
        ...runs.map(
          (run): Entry => ({
            kind: 'run',
            id: run.runId,
            teamId: run.teamId,
            at: timeOf(run.foundAt),
            keys: run.members.map((member) => member.key),
            run,
          })
        ),
        ...comparisons.map(
          (comparison): Entry => ({
            kind: 'comparison',
            id: comparison.id,
            teamId: comparison.teamId,
            at: timeOf(comparison.foundAt),
            keys: comparisonMembers(comparison, runs),
            comparison,
          })
        ),
      ].sort((a, b) => b.at - a.at || idNumber(b.id) - idNumber(a.id)),
    [runs, comparisons]
  )
  // every character in a kept team, the most kept first
  const characters = useMemo(() => {
    const counts = new Map<CharacterKey, number>()
    for (const entry of entries)
      for (const key of entry.keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    return [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([key, count]) => ({ key, count }))
  }, [entries])
  // (a character no entry has any more is dropped)
  const activePicked = picked.filter((key) =>
    characters.some((character) => character.key === key)
  )
  const togglePicked = (key: CharacterKey) =>
    setPicked(
      activePicked.includes(key)
        ? activePicked.filter((k) => k !== key)
        : [...activePicked, key]
    )
  // teams with every character picked
  const withPicked = activePicked.length
    ? entries.filter((entry) =>
        activePicked.every((key) => entry.keys.includes(key))
      )
    : entries
  const seenTeams = new Map<
    string,
    { teamId: string; teamName?: string; count: number }
  >()
  for (const entry of withPicked) {
    const team = seenTeams.get(entry.teamId)
    if (team) team.count++
    else
      seenTeams.set(entry.teamId, {
        teamId: entry.teamId,
        teamName:
          entry.kind === 'run' ? entry.run.teamName : entry.comparison.teamName,
        count: 1,
      })
  }
  const teams = [...seenTeams.values()]
  // (a team whose entries are all gone, or that lacks a character picked, shows all again)
  const activeTeam = teams.some((team) => team.teamId === teamId)
    ? teamId
    : undefined
  const ofTeam = activeTeam
    ? withPicked.filter((entry) => entry.teamId === activeTeam)
    : withPicked
  const costs = [
    ...new Set(
      ofTeam.flatMap((entry) =>
        entry.kind === 'run' ? [runCost(entry.run)] : []
      )
    ),
  ].sort((a, b) => a - b)
  // (a cost no run shown has any more shows everything again)
  const activeCost =
    cost !== undefined && costs.includes(cost) ? cost : undefined
  // a cost: its runs only, highest DPS first
  const shown =
    activeCost === undefined
      ? ofTeam
      : ofTeam
          .filter(
            (entry) => entry.kind === 'run' && runCost(entry.run) === activeCost
          )
          .sort(
            (a, b) =>
              (b.kind === 'run' ? runScore(b.run) : 0) -
              (a.kind === 'run' ? runScore(a.run) : 0)
          )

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
                  'What the AI agent has seen in this browser: its Team optimize results (the latest {{runs}}), with the settings and constellations each was found with, and its Investment comparisons (the latest {{comparisons}}). A team’s page keeps only its latest result and comparison; here they all stay. They are kept in this browser only, not in the database: export them as a JSON file to keep older ones or move them to another browser, and import the file to add back what is missing.',
                runs: MAX_AGENT_RUNS,
                comparisons: MAX_AGENT_COMPARISONS,
              })}
            />
          </Box>
        }
        count={entries.length || undefined}
        actions={<HistoryTransfer />}
      />
      {characters.length > 1 && (
        <Box
          role="group"
          aria-label={t('runs.with', 'Teams with')}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 0.75,
          }}
        >
          <Box
            component="span"
            sx={{ ...type.label, display: 'inline-flex', mr: 0.5 }}
          >
            {t('runs.with', 'Teams with')}
            <InfoTooltipInline
              title={t(
                'runs.withInfo',
                'The runs and comparisons of teams with every character picked. Pick one more to narrow them down, or a picked one again to drop it.'
              )}
            />
          </Box>
          <Pill selected={!activePicked.length} onClick={() => setPicked([])}>
            {t('runs.anyone', 'Anyone')}
          </Pill>
          {characters.map(({ key, count }) => (
            <Pill
              key={key}
              selected={activePicked.includes(key)}
              onClick={() => togglePicked(key)}
              icon={<MemberAvatar characterKey={key} size={20} />}
              sx={{ pl: 0.5 }}
            >
              <CharacterName characterKey={key} gender={gender} />
              <Box component="span" sx={{ ...numSx, opacity: 0.6 }}>
                {count}
              </Box>
            </Pill>
          ))}
        </Box>
      )}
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
      {costs.length > 1 && (
        <Box
          role="group"
          aria-label={t('runs.cost', 'Team cost')}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 0.75,
          }}
        >
          <Box
            component="span"
            sx={{ ...type.label, display: 'inline-flex', mr: 0.5 }}
          >
            {t('runs.cost', 'Team cost')}
            <InfoTooltipInline
              title={t(
                'runs.costInfo',
                'The team’s cost in each run, in pulls: each limited 5★ is 1 + its constellation (C2 = 3), and a limited member’s signature weapon its refinement (R1 = 1). One constellation of one free constellation event 5★ is free (Yae Miko C1 = 1). Standard and free 5★, 4★ and other weapons cost nothing. A cost shows its runs only, highest DPS first.'
              )}
            />
          </Box>
          <Pill
            selected={activeCost === undefined}
            onClick={() => setCost(undefined)}
          >
            {t('runs.anyCost', 'Any')}
          </Pill>
          {costs.map((c) => (
            <Pill
              key={c}
              selected={activeCost === c}
              onClick={() => setCost(c)}
            >
              {c}
            </Pill>
          ))}
        </Box>
      )}
      {shown.length ? (
        <HistoryList entries={shown} runs={runs} teamName={teamName} />
      ) : entries.length ? (
        <EmptyLine>
          {t('runs.noneWith', 'No team with all these characters')}
        </EmptyLine>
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
