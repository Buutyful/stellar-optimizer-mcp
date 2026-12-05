import { InfoTooltipInline } from '@genshin-optimizer/common/ui'
import {
  type ArtifactSetKey,
  allArtifactSetKeys,
  allCharacterKeys,
  allWeaponKeys,
  type CharacterKey,
  type WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { useDBMeta } from '@genshin-optimizer/gi/db-ui'
import {
  type AgentRun,
  type AgentRunMember,
  ArtifactSetName,
  CharacterName,
  readRunMainStats,
  readRunSets,
  readRunWeapon,
  WeaponName,
} from '@genshin-optimizer/gi/ui'
import { Box, Typography } from '@mui/material'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { mainStatCaption } from '../TeamOptimize/format'
import { MemberAvatar } from '../TeamOptimize/MemberAvatar'
import { insetSx, numSx, type } from '../TeamOptimize/ui'
import {
  ColumnHeader,
  dateText,
  HistoryRow,
  OpenTeam,
  percentText,
  whole,
} from './HistoryRow'
import { runCost } from './runCost'

export const runScore = (run: AgentRun) => run.dps ?? run.damage

/** A Team optimize run: its DPS against the best run shown; open, its members' gear */
export function RunRow({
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
    best && !isBest && runScore(best)
      ? ((runScore(run) - runScore(best)) / runScore(best)) * 100
      : undefined
  return (
    <HistoryRow
      keys={run.members.map((member) => member.key)}
      title={
        run.label ??
        t('runs.unlabelled', {
          defaultValue: 'Run {{runId}}',
          runId: run.runId,
        })
      }
      meta={[
        run.runId,
        teamName,
        dateText(run.foundAt, i18n.language),
        run.search === 'full'
          ? t('runs.full', 'Full search')
          : t('runs.quick', 'Quick search'),
        t('runs.costMeta', {
          defaultValue: 'cost {{count}}',
          count: runCost(run),
        }),
      ]}
      figure={runScore(run)}
      unit={
        run.dps === null
          ? t('runs.perRotation', 'per rotation')
          : t('runs.dps', 'DPS')
      }
      under={
        isBest
          ? t('runs.best', 'Best')
          : vsBest !== undefined
            ? t('runs.vsBest', {
                defaultValue: '{{gain}} vs best',
                gain: percentText(vsBest),
              })
            : null
      }
      underColor={isBest ? 'success.main' : undefined}
      open={open}
      onToggle={onToggle}
    >
      <RunDetails run={run} />
    </HistoryRow>
  )
}

const detailColumns =
  'minmax(150px, 1.3fr) minmax(150px, 1.3fr) minmax(170px, 1.6fr) minmax(130px, 1fr) 64px 84px 60px'

/** A run's members (weapon, sets, main stats, ER, DPS, share) and the settings it was found with */
function RunDetails({ run }: { run: AgentRun }) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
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
    kept.length > 0 &&
      t('runs.kept', {
        defaultValue: 'Builds kept: {{count}}',
        count: kept.length,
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
  return (
    <>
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
          <ColumnHeader>{t('runs.member', 'Member')}</ColumnHeader>
          <ColumnHeader>{t('runs.weapon', 'Weapon')}</ColumnHeader>
          <ColumnHeader>{t('runs.sets', 'Sets')}</ColumnHeader>
          <ColumnHeader>
            {t('runs.mainStats', 'Sands / goblet / circlet')}
          </ColumnHeader>
          <ColumnHeader right>{t('runs.er', 'ER')}</ColumnHeader>
          <ColumnHeader right>{t('runs.dps', 'DPS')}</ColumnHeader>
          <ColumnHeader right>{t('runs.share', 'Share')}</ColumnHeader>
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
        <Typography sx={type.label}>{facts.join(' · ')}</Typography>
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
        <OpenTeam teamId={run.teamId} />
      </Box>
    </>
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
