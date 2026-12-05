import { InfoTooltipInline, PageHeader } from '@genshin-optimizer/common/ui'
import {
  type ArtifactSetKey,
  allArtifactSetKeys,
  allCharacterKeys,
  allWeaponKeys,
  type CharacterKey,
  type WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import { giTokens } from '@genshin-optimizer/gi/theme'
import {
  type AgentRun,
  type AgentRunMember,
  ArtifactSetName,
  CharacterName,
  MAX_AGENT_RUNS,
  readRunMainStats,
  readRunSets,
  readRunWeapon,
  useAgentRuns,
  WeaponName,
} from '@genshin-optimizer/gi/ui'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded'
import { Box, Button, ButtonBase, Collapse, Typography } from '@mui/material'
import { Fragment, type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import { mainStatCaption } from '../TeamOptimize/format'
import { MemberAvatar } from '../TeamOptimize/MemberAvatar'
import { riseInSx } from '../TeamOptimize/motion'
import {
  EmptyLine,
  focusSx,
  hairline,
  insetSx,
  numSx,
  Panel,
  Pill,
  quickSx,
  rowHoverSx,
  tokens,
  type,
} from '../TeamOptimize/ui'

/**
 * The Team optimize results the agent has seen in this browser (`#/teams/runs`): each run with its
 * team, when it was found, its DPS against the best one shown, and on opening its members' gear and
 * the settings it was found with. A team's page keeps only its latest result: this keeps them all.
 */
export default function RunHistoryPage() {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const runs = useAgentRuns(database.dbIndex)
  const [teamId, setTeamId] = useState<string>()
  const teamName = (run: AgentRun) =>
    database.teams.get(run.teamId)?.name || run.teamName || run.teamId
  const teams = useMemo(() => {
    const seen = new Map<string, { run: AgentRun; count: number }>()
    for (const run of runs) {
      const team = seen.get(run.teamId)
      if (team) team.count++
      else seen.set(run.teamId, { run, count: 1 })
    }
    return [...seen.values()]
  }, [runs])
  // (a team whose runs are all gone shows all again)
  const activeTeam = teams.some((team) => team.run.teamId === teamId)
    ? teamId
    : undefined
  const shown = activeTeam
    ? runs.filter((run) => run.teamId === activeTeam)
    : runs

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
                  'The Team optimize results the AI agent has seen in this browser, the latest {{max}}. A team’s page keeps only its latest result; here they all stay, with the settings and constellations each was found with.',
                max: MAX_AGENT_RUNS,
              })}
            />
          </Box>
        }
        count={runs.length || undefined}
      />
      {teams.length > 1 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          <Pill selected={!activeTeam} onClick={() => setTeamId(undefined)}>
            {t('runs.allTeams', 'All teams')}
          </Pill>
          {teams.map(({ run, count }) => (
            <Pill
              key={run.teamId}
              selected={activeTeam === run.teamId}
              onClick={() => setTeamId(run.teamId)}
            >
              {teamName(run)}
              <Box component="span" sx={{ ...numSx, opacity: 0.6 }}>
                {count}
              </Box>
            </Pill>
          ))}
        </Box>
      )}
      {runs.length ? (
        <RunList runs={shown} teamName={teamName} />
      ) : (
        <EmptyLine
          info={t(
            'runs.emptyInfo',
            'A run is kept each time the AI agent runs Team optimize (run_team_optimize) or reads a team’s result.'
          )}
        >
          {t('runs.empty', 'No runs yet')}
        </EmptyLine>
      )}
    </Box>
  )
}

const score = (run: AgentRun) => run.dps ?? run.damage

/** The runs, newest first, each against the best one */
export function RunList({
  runs,
  teamName,
}: {
  runs: AgentRun[]
  teamName: (run: AgentRun) => string
}) {
  const best = runs.length
    ? runs.reduce((a, b) => (score(b) > score(a) ? b : a))
    : undefined
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (runId: string) =>
    setOpen((was) => {
      const next = new Set(was)
      if (!next.delete(runId)) next.add(runId)
      return next
    })
  return (
    <Panel sx={{ p: 0, m: 0, overflow: 'hidden' }} component="ol">
      {runs.map((run, i) => (
        <Box
          component="li"
          key={run.runId}
          sx={{
            listStyle: 'none',
            borderTop: i ? hairline : undefined,
            ...riseInSx(Math.min(i, 8) * 45),
          }}
        >
          <RunRow
            run={run}
            best={best}
            teamName={teamName(run)}
            open={open.has(run.runId)}
            onToggle={() => toggle(run.runId)}
          />
        </Box>
      ))}
    </Panel>
  )
}

const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })

function RunRow({
  run,
  best,
  teamName,
  open,
  onToggle,
}: {
  run: AgentRun
  best: AgentRun | undefined
  teamName: string
  open: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation('page_team')
  const isBest = best === run
  const vsBest =
    best && !isBest && score(best)
      ? ((score(run) - score(best)) / score(best)) * 100
      : undefined
  const foundAt = run.foundAt ? new Date(run.foundAt) : undefined
  const meta = [
    run.runId,
    teamName,
    foundAt && !Number.isNaN(foundAt.getTime())
      ? foundAt.toLocaleString(i18n.language, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : undefined,
    run.search === 'full'
      ? t('runs.full', 'Full search')
      : t('runs.quick', 'Quick search'),
  ].filter(Boolean)
  return (
    <>
      <ButtonBase
        onClick={onToggle}
        aria-expanded={open}
        sx={{
          ...rowHoverSx,
          ...focusSx,
          width: '100%',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: { xs: 1, sm: 1.5 },
          px: tokens.pad,
          py: 1.25,
          textAlign: 'left',
        }}
      >
        <Box sx={{ display: 'flex', flexShrink: 0 }}>
          {run.members.map((member, i) => (
            <Box
              key={member.key}
              sx={{
                ml: i ? -0.75 : 0,
                borderRadius: '50%',
                boxShadow: `0 0 0 2px ${giTokens.panel}`,
                display: 'flex',
              }}
            >
              <MemberAvatar characterKey={member.key} size={28} />
            </Box>
          ))}
        </Box>
        <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
          <Typography sx={{ ...type.body, fontWeight: 600 }} noWrap>
            {run.label ??
              t('runs.unlabelled', {
                defaultValue: 'Run {{runId}}',
                runId: run.runId,
              })}
          </Typography>
          <Typography sx={type.label} noWrap>
            {meta.join(' · ')}
          </Typography>
        </Box>
        <Box sx={{ textAlign: 'right', ml: 'auto' }}>
          <Typography sx={type.stat}>
            {whole.format(score(run))}
            <Box
              component="span"
              sx={{ fontSize: 12.5, fontWeight: 500, ml: 0.5, opacity: 0.7 }}
            >
              {run.dps === null
                ? t('runs.perRotation', 'per rotation')
                : t('runs.dps', 'DPS')}
            </Box>
          </Typography>
          <Typography
            sx={{
              ...type.label,
              ...numSx,
              color: isBest ? 'success.main' : 'text.secondary',
            }}
          >
            {isBest
              ? t('runs.best', 'Best')
              : vsBest !== undefined
                ? t('runs.vsBest', {
                    defaultValue: '{{gain}} vs best',
                    gain: `${vsBest > 0 ? '+' : '−'}${Math.abs(vsBest).toFixed(1)}%`,
                  })
                : null}
          </Typography>
        </Box>
        <ExpandMoreRoundedIcon
          sx={{
            ...quickSx,
            color: 'text.secondary',
            transform: open ? 'rotate(180deg)' : 'none',
          }}
        />
      </ButtonBase>
      <Collapse in={open} unmountOnExit>
        <RunDetails run={run} />
      </Collapse>
    </>
  )
}

const detailColumns =
  'minmax(150px, 1.3fr) minmax(150px, 1.3fr) minmax(170px, 1.6fr) minmax(130px, 1fr) 64px 84px 60px'

/** A run's members (weapon, sets, main stats, ER, DPS, share) and the settings it was found with */
function RunDetails({ run }: { run: AgentRun }) {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const { gender } = useDBMeta()
  const teamExists = !!database.teams.get(run.teamId)
  const settings = run.settings as {
    optimize?: string[]
    optimizeWeapons?: boolean
    useOtherCharacters?: boolean
    energy?: string
    sets?: Record<string, string>
    weapons?: Record<string, string>
  }
  const kept = run.members.filter((member) => !member.optimized)
  const facts = [
    settings.optimizeWeapons
      ? t('runs.weaponsChosen', 'Weapons chosen')
      : t('runs.ownWeapons', 'Own weapons'),
    settings.energy === 'manual'
      ? t('runs.energyManual', 'Energy Recharge set by hand')
      : t('runs.energyAuto', 'Energy Recharge from the rotation'),
    settings.useOtherCharacters &&
      t('runs.otherChars', 'Artifacts from other characters'),
    run.rotationSeconds &&
      t('runs.rotation', {
        defaultValue: '{{seconds}} s rotation',
        seconds: run.rotationSeconds,
      }),
  ].filter(Boolean)
  // (each member's set rule, then its weapon rule)
  const rules = (['sets', 'weapons'] as const).flatMap((kind) =>
    Object.entries(settings[kind] ?? {}).map(([key, rule]) => ({
      id: `${kind}:${key}`,
      key,
      rule,
    }))
  )
  const header = (label: ReactNode, right = false) => (
    <Typography
      sx={{
        ...type.label,
        fontSize: 12,
        textAlign: right ? 'right' : 'left',
      }}
    >
      {label}
    </Typography>
  )
  return (
    <Box
      sx={{
        px: tokens.pad,
        pb: 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
      }}
    >
      <Box sx={{ ...insetSx, overflowX: 'auto' }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: detailColumns,
            columnGap: 1.5,
            minWidth: 860,
            px: 1.5,
            '& > *': { py: 0.75, alignSelf: 'center', minWidth: 0 },
          }}
        >
          {header(t('runs.member', 'Member'))}
          {header(t('runs.weapon', 'Weapon'))}
          {header(t('runs.sets', 'Sets'))}
          {header(t('runs.mainStats', 'Sands / goblet / circlet'))}
          {header(t('runs.er', 'ER'), true)}
          {header(t('runs.dps', 'DPS'), true)}
          {header(t('runs.share', 'Share'), true)}
          {run.members.map((member) => (
            <MemberCells
              key={member.key}
              member={member}
              constellation={run.constellations[member.key]}
            />
          ))}
        </Box>
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 1,
          rowGap: 0.5,
        }}
      >
        <Typography sx={type.label}>
          {[
            ...facts,
            kept.length > 0 &&
              t('runs.kept', {
                defaultValue: 'Builds kept: {{count}}',
                count: kept.length,
              }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Typography>
        {rules.length > 0 && (
          <InfoTooltipInline
            title={
              <Box
                component="ul"
                sx={{ m: 0, pl: 2, display: 'grid', gap: 0.25 }}
              >
                {rules.map(({ id, key, rule }) => (
                  <li key={id}>
                    {allCharacterKeys.includes(key as CharacterKey) ? (
                      <CharacterName
                        characterKey={key as CharacterKey}
                        gender={gender}
                      />
                    ) : (
                      key
                    )}
                    : {rule}
                  </li>
                ))}
              </Box>
            }
          />
        )}
        {teamExists ? (
          <Button
            component={RouterLink}
            to={`/teams/${run.teamId}/optimize`}
            size="small"
            variant="outlined"
            color="inherit"
            endIcon={
              <OpenInNewRoundedIcon sx={{ fontSize: '16px !important' }} />
            }
            sx={{ ml: 'auto', borderColor: giTokens.hairlineStrong }}
          >
            {t('runs.openTeam', 'Open team')}
          </Button>
        ) : (
          <Typography sx={{ ...type.label, ml: 'auto' }}>
            {t('runs.teamGone', 'Team deleted')}
          </Typography>
        )}
      </Box>
    </Box>
  )
}

function MemberCells({
  member,
  constellation,
}: {
  member: AgentRunMember
  constellation: number | undefined
}) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
  const weapon = readRunWeapon(member.weapon)
  const sets = readRunSets(member.sets)
  const right = { ...type.body, ...numSx, textAlign: 'right' } as const
  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <MemberAvatar characterKey={member.key} size={24} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ ...type.body, fontWeight: 600 }} noWrap>
            <CharacterName characterKey={member.key} gender={gender} />
            {constellation !== undefined && (
              <Box
                component="span"
                sx={{ ...numSx, ml: 0.75, color: 'text.secondary' }}
              >
                C{constellation}
              </Box>
            )}
          </Typography>
          {!member.optimized && (
            <Typography sx={{ ...type.label, fontSize: 12 }}>
              {t('runs.buildKept', 'Build kept')}
            </Typography>
          )}
        </Box>
      </Box>
      <Typography sx={type.body}>
        {weapon && allWeaponKeys.includes(weapon.key as WeaponKey) ? (
          <>
            <WeaponName weaponKey={weapon.key as WeaponKey} />{' '}
            <Box component="span" sx={{ color: 'text.secondary' }}>
              R{weapon.refinement}
            </Box>
            {weapon.hypothetical && (
              <Box
                component="span"
                sx={{ ...type.label, display: 'block', fontSize: 12 }}
              >
                {t('runs.hypothetical', 'Hypothetical')}
              </Box>
            )}
          </>
        ) : (
          (member.weapon ?? '–')
        )}
      </Typography>
      <Typography sx={type.body}>
        {sets.length
          ? sets.map(({ key, pieces }, i) => (
              <Fragment key={key}>
                {i > 0 && ' + '}
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  {pieces}×{' '}
                </Box>
                {allArtifactSetKeys.includes(key as ArtifactSetKey) ? (
                  <ArtifactSetName setKey={key as ArtifactSetKey} />
                ) : (
                  key
                )}
              </Fragment>
            ))
          : t('runs.noSet', 'No set bonus')}
      </Typography>
      <Typography sx={type.body}>
        {readRunMainStats(member.mainStats)
          .map((stat) => (stat ? mainStatCaption(stat, t) : '–'))
          .join(' / ')}
      </Typography>
      <Typography sx={right}>
        {member.energyRecharge !== undefined
          ? `${member.energyRecharge.toFixed(1)}%`
          : '–'}
      </Typography>
      <Typography sx={right}>
        {whole.format(member.dps ?? member.damage)}
      </Typography>
      <Typography sx={{ ...right, color: 'text.secondary' }}>
        {`${member.sharePercent.toFixed(1)}%`}
      </Typography>
    </>
  )
}
