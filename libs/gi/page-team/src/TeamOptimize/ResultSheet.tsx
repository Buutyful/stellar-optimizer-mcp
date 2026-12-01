import { appliedStygianPreset } from '@genshin-optimizer/engine/fight'
import type { TeamOptResult } from '@genshin-optimizer/engine/optimizers/team'
import type { TeamOptMember } from '@genshin-optimizer/engine/team'
import {
  artifactDefIcon,
  characterAsset,
  weaponAsset,
} from '@genshin-optimizer/gi/assets'
import type {
  ArtifactSetKey,
  CharacterKey,
  WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { charKeyToLocGenderedCharKey } from '@genshin-optimizer/gi/consts'
import type { TeamOpt } from '@genshin-optimizer/gi/db'
import { useDatabase, useDBMeta, useTeam } from '@genshin-optimizer/gi/db-ui'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { giTokens } from '@genshin-optimizer/gi/theme'
import type { KqmCardData, RunEnemy } from '@genshin-optimizer/gi/ui'
import {
  ArtifactSetName,
  BENTO_EASE,
  BETA_LABEL,
  bentoTileInSx,
  bentoTileSx,
  CardImageDialog,
  CharacterName,
  EnemySummary,
  KQM_CARD_HEIGHT,
  KQM_CARD_WIDTH,
  kqmCardFace,
  renderKqmCard,
  safeName,
  stygianBossName,
  TILE,
  WeaponName,
} from '@genshin-optimizer/gi/ui'
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined'
import {
  alpha,
  Box,
  Button,
  ButtonBase,
  Typography,
  useTheme,
} from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import type { ReactNode } from 'react'
import { Fragment, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatRateFull } from './format'
import { betaOf, rotationTurns, shareStamp } from './KqmShareMenu'
import type { ResultDetailsData } from './ResultDetails'
import { focusSx, numSx } from './ui'

/** The sheet's grid lines, and a cell's surface tinted toward a color */
const LINE = alpha(giTokens.parchment, 0.1)
const tint = (color: string, amount: number) =>
  `color-mix(in srgb, ${color} ${amount}%, ${TILE})`
const HEAD = tint(giTokens.parchment, 6)
/** A block of cells with a line between each (its gaps show the line color) */
const gridSx = {
  display: 'grid',
  gap: '1px',
  bgcolor: LINE,
  border: `1px solid ${LINE}`,
  borderRadius: '12px',
  overflow: 'hidden',
  minWidth: 0,
} as const
const cellSx = {
  minWidth: 0,
  px: 1.25,
  py: 1,
  display: 'flex',
  alignItems: 'center',
  fontSize: { xs: 12.5, sm: 14 },
  ...numSx,
} as const

type Row = {
  characterKey: CharacterKey
  color: string
  constellation: number | undefined
  weapon?: { key: WeaponKey; refinement: number }
  sets: [ArtifactSetKey, number][]
  damage: number
  share: number
  field?: string
  er?: string
}

/** What the sheet shows (its picture too): the members' rows, the written rotation, the totals */
function useSheetData({
  teamId,
  members,
  result,
  details,
  runTeamOpt,
  rotationTime,
}: {
  teamId: string
  members: readonly TeamOptMember[]
  result: TeamOptResult
  details: ResultDetailsData | undefined
  runTeamOpt: TeamOpt
  rotationTime?: number
}) {
  const { t } = useTranslation(['page_team', 'charNames_gen'])
  const theme = useTheme()
  const database = useDatabase()
  const { gender } = useDBMeta()
  const team = useTeam(teamId)
  const document = team?.rotationDocuments?.inventory
  // (a member written by its key, "TravelerCryo": by its name)
  const names = members.map(
    ({ characterKey }) =>
      [
        characterKey,
        t(
          `charNames_gen:${charKeyToLocGenderedCharKey(characterKey, gender)}`
        ) as string,
      ] as const
  )
  const turns = rotationTurns(
    document?.UseAttacks === '1' ? undefined : document?.Text
  ).map((turn) =>
    names.reduce(
      (text, [key, name]) =>
        text.replace(new RegExp(`\\b${key}\\b`, 'g'), name),
      turn
    )
  )
  const { total } = result.after
  const fieldTimes = runTeamOpt.energyCalculator?.members
  const rows: Row[] = members.map(({ characterKey, isTc, loadoutDatum }) => {
    const element = getCharEle(characterKey)
    const palette = (
      theme.palette as unknown as Record<string, { main: string } | undefined>
    )[element]
    const build = result.builds[characterKey]
    const tc =
      !build && isTc ? database.buildTcs.get(loadoutDatum.buildTcId) : undefined
    const weaponId = result.weapons?.[characterKey]
    const weapon = tc
      ? tc.weapon
      : weaponId
        ? database.weapons.get(weaponId)
        : undefined
    const count: Partial<Record<ArtifactSetKey, number>> = tc
      ? { ...tc.artifact.sets }
      : {}
    if (!tc)
      for (const id of Object.values(build ?? {})) {
        const setKey = id ? database.arts.get(id)?.setKey : undefined
        if (setKey) count[setKey] = (count[setKey] ?? 0) + 1
      }
    const damage = result.after.members[characterKey] ?? 0
    const fieldTime = fieldTimes?.[characterKey]?.fieldTime
    const er = details?.after[characterKey]?.find(
      ([k]) => k === 'enerRech_'
    )?.[1]
    return {
      characterKey,
      color: palette?.main ?? giTokens.parchment,
      constellation: isTc
        ? database.buildTcs.get(loadoutDatum.buildTcId)?.character
            ?.constellation
        : database.chars.get(characterKey)?.constellation,
      weapon: weapon && { key: weapon.key, refinement: weapon.refinement },
      sets: (Object.entries(count) as [ArtifactSetKey, number][])
        .filter(([, n]) => n >= 2)
        .sort(([, a], [, b]) => b - a),
      damage,
      share: total > 0 ? damage / total : 0,
      field:
        rotationTime && fieldTime !== undefined
          ? `${((fieldTime / 100) * rotationTime).toFixed(1)}s`
          : undefined,
      er: er && `${Math.round(er.value * 100)}%`,
    }
  })
  const hasField = rows.some((r) => r.field)
  const optimized = result.optimized.length > 0
  return { team, names, turns, rows, total, hasField, optimized }
}

/**
 * A result as a theorycrafting sheet (the simple view): the members' faces with their weapon and
 * sets, beside a table of their damage, share, time on the field and ER, the team's totals, then
 * the written rotation and what the result is. A member opens its stats.
 */
export function ResultSheet({
  teamId,
  members,
  result,
  details,
  runTeamOpt,
  rotationTime,
  enemy,
  reveal,
  onViewStats,
  onPicture,
  selected,
  onSelect,
}: {
  teamId: string
  /** In the team's order */
  members: readonly TeamOptMember[]
  result: TeamOptResult
  details: ResultDetailsData | undefined
  runTeamOpt: TeamOpt
  rotationTime?: number
  enemy?: RunEnemy
  /** A fresh result: it comes in */
  reveal?: boolean
  onViewStats: (characterKey: CharacterKey) => void
  /** Opens the sheet as a picture to share */
  onPicture: () => void
  /** The member whose equipment is compared below (the inspector) */
  selected?: CharacterKey
  /** Picks a member for it (undefined for one it can't compare: kept, TC) */
  onSelect?: (characterKey: CharacterKey) => (() => void) | undefined
}) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
  const { team, turns, rows, total, hasField, optimized } = useSheetData({
    teamId,
    members,
    result,
    details,
    runTeamOpt,
    rotationTime,
  })
  const viewLabel = t('teamOpt.result.viewStats', 'View stats')

  return (
    <Box
      className="bento-full"
      sx={{
        ...bentoTileSx,
        ...(reveal && { ...bentoTileInSx, animationDelay: '120ms' }),
        p: { xs: 1.5, sm: 2.5 },
        containerType: 'inline-size',
        display: 'grid',
        // (one column the tile's width: a long team name truncates, not widens the page)
        gridTemplateColumns: 'minmax(0, 1fr)',
        gap: 1.5,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <Typography
          component="h3"
          noWrap
          sx={{
            flex: 1,
            minWidth: 0,
            fontSize: { xs: 15, sm: 17 },
            fontWeight: 700,
          }}
        >
          {team?.name}
        </Typography>
        <Button
          size="small"
          color="inherit"
          startIcon={<ImageOutlinedIcon sx={{ fontSize: 17 }} />}
          onClick={onPicture}
          sx={{
            flexShrink: 0,
            color: 'text.secondary',
            '&:hover': { color: 'text.primary' },
          }}
        >
          {t('teamOpt.sheet.pictureButton', 'Picture')}
        </Button>
      </Box>
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: 'minmax(0, 1fr)',
          '@container (min-width: 900px)': {
            gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)',
            alignItems: 'start',
          },
        }}
      >
        {/* the members: face, weapon, sets, one column each */}
        <Box
          sx={{
            ...gridSx,
            gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`,
            gridTemplateRows: 'auto auto auto',
            gridAutoFlow: 'column',
          }}
        >
          {rows.map((row) => (
            <Fragment key={row.characterKey}>
              <ButtonBase
                onClick={() => onViewStats(row.characterKey)}
                sx={{
                  aspectRatio: '230 / 190',
                  minWidth: 0,
                  overflow: 'hidden',
                  bgcolor: tint(row.color, 22),
                  backgroundImage: `radial-gradient(80% 70% at 50% 35%, ${alpha(row.color, 0.28)}, transparent 75%)`,
                  transition: 'background-color .2s, filter .2s',
                  '& img': { transition: `transform .35s ${BENTO_EASE}` },
                  '@media (hover: hover)': {
                    '&:hover': { filter: 'brightness(1.12)' },
                    '&:hover img': {
                      transform: 'translateY(-3px) scale(1.04)',
                    },
                  },
                  '&:active img': { transform: 'scale(.98)' },
                  ...focusSx,
                  '&.Mui-focusVisible': { outlineOffset: -2 },
                  '@media (prefers-reduced-motion: reduce)': {
                    '& img': { transition: 'none' },
                    '&:hover img, &:active img': { transform: 'none' },
                  },
                }}
              >
                <Box component="span" sx={visuallyHidden}>
                  {viewLabel}:{' '}
                  <CharacterName
                    characterKey={row.characterKey}
                    gender={gender}
                  />
                </Box>
                <Box
                  component="img"
                  src={characterAsset(row.characterKey, 'icon', gender)}
                  alt=""
                  loading="lazy"
                  sx={{
                    height: '100%',
                    width: 'auto',
                    maxWidth: '100%',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              </ButtonBase>
              <ItemCell
                color={row.color}
                icon={row.weapon && weaponAsset(row.weapon.key, true)}
              >
                {row.weapon && (
                  <>
                    <WeaponName weaponKey={row.weapon.key} /> R
                    {row.weapon.refinement}
                  </>
                )}
              </ItemCell>
              <ItemCell
                color={row.color}
                icons={row.sets.map(([key]) => artifactDefIcon(key))}
              >
                {row.sets.map(([key], i) => (
                  <Fragment key={key}>
                    {i > 0 && <br />}
                    <ArtifactSetName setKey={key} />
                  </Fragment>
                ))}
              </ItemCell>
            </Fragment>
          ))}
        </Box>

        {/* their damage, share, field time and ER; the team's damage per rotation and per second */}
        <Box
          role="table"
          aria-label={t('teamOpt.sheet.table', 'Team damage')}
          sx={{
            ...gridSx,
            gridTemplateColumns: hasField
              ? 'minmax(0, 1.5fr) minmax(0, 1.2fr) minmax(0, .8fr) minmax(0, .7fr) minmax(0, .7fr)'
              : 'minmax(0, 1.5fr) minmax(0, 1.2fr) minmax(0, .85fr) minmax(0, .75fr)',
            '& [role="row"]': { display: 'contents' },
          }}
        >
          <Box role="row">
            {[
              t('teamOpt.kqm.share.colTeam', 'Team'),
              t('teamOpt.kqm.share.colDamage', 'Damage'),
              t('teamOpt.kqm.share.colShare', 'Share'),
              ...(hasField ? [t('teamOpt.kqm.share.colField', 'Field')] : []),
              'ER',
            ].map((label) => (
              <Box
                key={label}
                role="columnheader"
                sx={{
                  ...cellSx,
                  justifyContent: 'center',
                  bgcolor: HEAD,
                  fontWeight: 700,
                }}
              >
                {label}
              </Box>
            ))}
          </Box>
          {rows.map((row) => (
            // (a row picks its member for the equipment compared below; one it can't compare
            // opens its stats)
            <Box
              key={row.characterKey}
              role="row"
              aria-selected={row.characterKey === selected}
              onClick={
                onSelect?.(row.characterKey) ??
                (() => onViewStats(row.characterKey))
              }
              sx={{
                cursor: 'pointer',
                '&:hover > *': { filter: 'brightness(1.15)' },
                ...(row.characterKey === selected && {
                  '& > *': { bgcolor: `${tint(row.color, 22)} !important` },
                }),
              }}
            >
              <ButtonBase
                role="cell"
                aria-pressed={row.characterKey === selected}
                title={
                  onSelect?.(row.characterKey)
                    ? t(
                        'teamOpt.sheet.compareTip',
                        'Compare its equipment below'
                      )
                    : viewLabel
                }
                sx={{
                  ...cellSx,
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  fontWeight: 650,
                  bgcolor: tint(row.color, 12),
                  boxShadow:
                    row.characterKey === selected
                      ? `inset 3px 0 0 ${giTokens.parchment}`
                      : 'none',
                  transition: 'filter .15s, box-shadow .15s',
                  ...focusSx,
                  '&.Mui-focusVisible': { outlineOffset: -2 },
                }}
              >
                <Box component="span" sx={{ minWidth: 0 }}>
                  {row.constellation !== undefined && `C${row.constellation} `}
                  <CharacterName
                    characterKey={row.characterKey}
                    gender={gender}
                  />
                </Box>
              </ButtonBase>
              <Cell color={row.color}>
                {formatRateFull(row.damage, undefined)}
              </Cell>
              <Cell
                color={row.color}
              >{`${(row.share * 100).toFixed(1)}%`}</Cell>
              {hasField && <Cell color={row.color}>{row.field ?? '–'}</Cell>}
              <Cell color={row.color}>{row.er ?? '…'}</Cell>
            </Box>
          ))}
          <Box role="row">
            <TotalCell>{t('teamOpt.kqm.share.total', 'Total')}</TotalCell>
            <TotalCell end>{formatRateFull(total, undefined)}</TotalCell>
            <TotalCell span={hasField ? 3 : 2} center>
              DPR
            </TotalCell>
          </Box>
          {!!rotationTime && (
            <Box role="row">
              <TotalCell>
                {t('teamOpt.kqm.share.seconds', {
                  defaultValue: '{{seconds}}s rotation',
                  seconds: rotationTime,
                })}
              </TotalCell>
              <TotalCell end>{formatRateFull(total, rotationTime)}</TotalCell>
              <TotalCell span={hasField ? 3 : 2} center>
                DPS
              </TotalCell>
            </Box>
          )}
        </Box>
      </Box>

      {/* the rotation as written, and what the result is */}
      <Box
        sx={{
          ...gridSx,
          gridTemplateColumns: {
            xs: 'minmax(84px, auto) minmax(0, 1fr)',
            sm: '160px minmax(0, 1fr)',
          },
        }}
      >
        {!!turns.length && (
          <>
            <LabelCell>{t('teamOpt.kqm.share.rotation', 'Rotation')}</LabelCell>
            <Box
              sx={{
                ...cellSx,
                justifyContent: 'center',
                flexWrap: 'wrap',
                columnGap: 1.25,
                rowGap: 0.5,
                py: 1.5,
                bgcolor: TILE,
                fontSize: { xs: 13.5, sm: 16 },
                fontWeight: 700,
                textAlign: 'center',
              }}
            >
              {turns.map((turn, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the rotation's turns in order (a member can come twice)
                <Fragment key={i}>
                  {i > 0 && (
                    <Box
                      component="span"
                      aria-hidden
                      sx={{ color: 'text.disabled', fontWeight: 500 }}
                    >
                      ›
                    </Box>
                  )}
                  <span>{turn}</span>
                </Fragment>
              ))}
            </Box>
          </>
        )}
        <LabelCell>{t('teamOpt.kqm.share.notes', 'Notes')}</LabelCell>
        <Box
          sx={{
            ...cellSx,
            justifyContent: 'center',
            flexWrap: 'wrap',
            columnGap: 0.75,
            bgcolor: TILE,
            color: 'text.secondary',
            fontSize: 13,
            textAlign: 'center',
          }}
        >
          <span>
            {optimized
              ? t(
                  'teamOpt.sheet.notesOptimized',
                  'Optimized with your artifacts'
                )
              : t('teamOpt.sheet.notesAsIs', 'Builds run as they are')}
          </span>
          {enemy && (
            <>
              <span aria-hidden>·</span>
              <span>{t('teamOpt.result.enemy', 'Enemy')}</span>
              <EnemySummary enemy={enemy} />
            </>
          )}
        </Box>
      </Box>
    </Box>
  )
}

/** A member's weapon or sets: its icons, then its name in the rest of the cell */
function ItemCell({
  color,
  icon,
  icons,
  children,
}: {
  color: string
  icon?: string
  icons?: string[]
  children: ReactNode
}) {
  const shown = icon ? [icon] : (icons ?? [])
  return (
    <Box
      sx={{
        minWidth: 0,
        minHeight: { xs: 48, sm: 56 },
        px: { xs: 0.5, sm: 1 },
        py: 0.75,
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 0.5, sm: 1 },
        bgcolor: tint(color, 8),
      }}
    >
      {!!shown.length && (
        <Box
          aria-hidden
          sx={{
            display: { xs: 'none', sm: 'flex' },
            flexShrink: 0,
            '& img + img': { ml: '-14px' },
          }}
        >
          {shown.map((src) => (
            <Box
              key={src}
              component="img"
              src={src}
              alt=""
              loading="lazy"
              sx={{ width: 32, height: 32, objectFit: 'contain' }}
            />
          ))}
        </Box>
      )}
      <Typography
        component="span"
        sx={{
          flex: 1,
          minWidth: 0,
          textAlign: 'center',
          fontSize: { xs: 10.5, sm: 12.5 },
          fontWeight: 600,
          lineHeight: 1.3,
          overflowWrap: 'break-word',
          hyphens: 'auto',
        }}
      >
        {children}
      </Typography>
    </Box>
  )
}

/** A member's figure in the table: right-aligned on its color's tint */
function Cell({ color, children }: { color: string; children: ReactNode }) {
  return (
    <Box
      role="cell"
      sx={{
        ...cellSx,
        justifyContent: 'flex-end',
        bgcolor: tint(color, 6),
        transition: 'filter .15s',
      }}
    >
      {children}
    </Box>
  )
}

/** The team's total rows: bold, on the header's surface */
function TotalCell({
  children,
  end,
  center,
  span,
}: {
  children: ReactNode
  end?: boolean
  center?: boolean
  span?: number
}) {
  return (
    <Box
      role="cell"
      sx={{
        ...cellSx,
        justifyContent: end ? 'flex-end' : center ? 'center' : 'flex-start',
        bgcolor: HEAD,
        fontWeight: 700,
        ...(span && { gridColumn: `span ${span}` }),
      }}
    >
      {children}
    </Box>
  )
}

/** A label at the left of the rotation and notes rows */
function LabelCell({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        ...cellSx,
        justifyContent: 'center',
        bgcolor: HEAD,
        fontWeight: 700,
      }}
    >
      {children}
    </Box>
  )
}

/**
 * The sheet as a picture to share (the KQM tab's team card): the members' faces, weapons and sets
 * beside their damage, the totals, the written rotation and what the result is
 */
export function SheetPictureDialog({
  teamId,
  members,
  result,
  details,
  runTeamOpt,
  rotationTime,
  enemy,
  onClose,
}: {
  teamId: string
  members: readonly TeamOptMember[]
  result: TeamOptResult
  details: ResultDetailsData | undefined
  runTeamOpt: TeamOpt
  rotationTime?: number
  enemy?: RunEnemy
  onClose: () => void
}) {
  const { t } = useTranslation([
    'page_team',
    'charNames_gen',
    'weaponNames_gen',
    'artifactNames_gen',
    'stygian',
  ])
  const { gender } = useDBMeta()
  const { team, names, turns, rows, total, optimized } = useSheetData({
    teamId,
    members,
    result,
    details,
    runTeamOpt,
    rotationTime,
  })
  const teamName = team?.name ?? ''
  const name = new Map(names)
  const preset = enemy && appliedStygianPreset(enemy)
  const data: KqmCardData = {
    name: teamName,
    members: rows.map((row) => ({
      ...kqmCardFace(row.characterKey, gender),
      name: name.get(row.characterKey) ?? row.characterKey,
      constellation: row.constellation ?? 0,
      weapon: row.weapon
        ? {
            name: t(`weaponNames_gen:${row.weapon.key}`),
            refinement: row.weapon.refinement,
            icon: weaponAsset(row.weapon.key, true),
          }
        : { name: '–', refinement: 1 },
      sets: row.sets.map(([key]) => ({
        name: t(`artifactNames_gen:${key}`),
        icon: artifactDefIcon(key),
      })),
      damage: formatRateFull(row.damage, undefined),
      share: row.share,
      field: row.field,
      er: row.er ?? '–',
    })),
    total: formatRateFull(total, undefined),
    dps: rotationTime ? formatRateFull(total, rotationTime) : undefined,
    seconds: rotationTime
      ? t('page_team:teamOpt.kqm.share.seconds', {
          defaultValue: '{{seconds}}s rotation',
          seconds: rotationTime,
        })
      : undefined,
    rotation: turns,
    notes: [
      optimized
        ? t(
            'page_team:teamOpt.sheet.notesOptimized',
            'Optimized with your artifacts'
          )
        : t('page_team:teamOpt.sheet.notesAsIs', 'Builds run as they are'),
      enemy &&
        `${preset ? stygianBossName(t as never, preset.boss.id) : t('page_team:teamOpt.result.enemy', 'Enemy')} Lv. ${enemy.enemyOverride.enemyLevel ?? 100}`,
    ]
      .filter(Boolean)
      .join(' · '),
    beta: betaOf(
      rows.flatMap((row) => [
        row.characterKey,
        ...(row.weapon ? [row.weapon.key] : []),
        ...row.sets.map(([key]) => key),
      ])
    ).length
      ? BETA_LABEL
      : undefined,
    labels: {
      team: t('page_team:teamOpt.kqm.share.colTeam', 'Team'),
      damage: t('page_team:teamOpt.kqm.share.colDamage', 'Damage'),
      dist: t('page_team:teamOpt.kqm.share.colShare', 'Share'),
      field: t('page_team:teamOpt.kqm.share.colField', 'Field'),
      er: 'ER',
      total: t('page_team:teamOpt.kqm.share.total', 'Total'),
      dpr: 'DPR',
      dps: 'DPS',
      rotation: t('page_team:teamOpt.kqm.share.rotation', 'Rotation'),
      notes: t('page_team:teamOpt.kqm.share.notes', 'Notes'),
      siteName: shareStamp(),
    },
  }
  // (drawn again only when what it shows changes, e.g. the members' ER once worked out)
  const key = JSON.stringify(data)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `data`
  const render = useMemo(() => () => renderKqmCard(data), [key])
  return (
    <CardImageDialog
      title={t('page_team:teamOpt.sheet.pictureTitle', 'Team sheet')}
      alt={t('page_team:teamOpt.sheet.pictureAlt', {
        defaultValue: 'The builds and rotation of {{team}}',
        team: teamName,
      })}
      fileName={`${safeName(teamName)}-sheet`}
      aspectRatio={`${KQM_CARD_WIDTH} / ${KQM_CARD_HEIGHT}`}
      render={render}
      onClose={onClose}
    />
  )
}
