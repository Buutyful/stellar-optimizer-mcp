import { InfoTooltipInline } from '@genshin-optimizer/common/ui'
import type {
  TeamOptMemberOptions,
  TeamOptOption,
  TeamOptPick,
  TeamOptPicks,
  TeamOptPickView,
  TeamOptResult,
  TeamOptSession,
  TeamOptSetChoice,
} from '@genshin-optimizer/engine/optimizers/team'
import { teamOptSetKey } from '@genshin-optimizer/engine/optimizers/team'
import type {
  ArtifactSetKey,
  CharacterKey,
  WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import type { KqmSets } from '@genshin-optimizer/gi/solver'
import { giCtaSx, giTokens } from '@genshin-optimizer/gi/theme'
import {
  bentoTileSx,
  CharacterName,
  MemberArt,
  TILE,
  WeaponName,
} from '@genshin-optimizer/gi/ui'
import LeaderboardRoundedIcon from '@mui/icons-material/LeaderboardRounded'
import UndoIcon from '@mui/icons-material/Undo'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import {
  alpha,
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { startTransition, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AutoRankToggle } from './AutoRankToggle'
import { formatGain, formatRateFull } from './format'
import { SetLines } from './KqmBuildView'
import {
  CopyRankingButton,
  compactFieldSx,
  RankList,
  type RankOption,
  WeaponLabel,
} from './KqmComparison'
import { capsLabelSx, numSx, quickSx, tokens, type } from './ui'

/** Per result: a pick set's team and each member's rankings under it */
const worked = new WeakMap<
  TeamOptResult,
  Map<string, TeamOptPickView & { rankings?: TeamOptMemberOptions }>
>()
const picksKey = (picks: TeamOptPicks, characterKey: CharacterKey) =>
  `${JSON.stringify(Object.entries(picks))}#${characterKey}`

/** A Team optimize option as the KQM tab's rankings show one */
type Ranked = RankOption & { option: TeamOptOption }

function pickedSets({ set, setPair }: TeamOptSetChoice): KqmSets {
  const sets: KqmSets = {}
  if (set) sets[set as ArtifactSetKey] = 4
  for (const key of setPair ?? []) sets[key] = 2
  return sets
}

/**
 * The set rankings with the build the team has (found with any sets) among them when it is not 4
 * pieces of one set, best first: the best is then the build the team has, not the best 4 pieces
 */
export function withFoundBuild<
  T extends { total: number; sets: Partial<Record<string, number>> },
>(rows: readonly T[], found: T | undefined): T[] {
  const own =
    found && !Object.values(found.sets).some((n) => n === 4) ? [found] : []
  return [...own, ...rows].sort((a, b) => b.total - a.total)
}

/**
 * A member's equipment, as the KQM tab's inspector: pick a weapon or an artifact set (or both) and
 * its build is searched again from the inventory for it, teammates keeping the run's builds; the
 * page's figures follow. Beside it, the rankings under the pick: each weapon (with the set
 * picked), each set (with the weapon picked). Picks on several members add up.
 */
export function TeamOptInspector({
  characterKey,
  result,
  optionsRunning,
  onRank,
  session,
  picks,
  onPicks,
  view,
  onView,
  rotationTime,
  preview,
}: {
  characterKey: CharacterKey
  /** The run's best team build */
  result: TeamOptResult
  /** Its first rankings are still being searched */
  optionsRunning: boolean
  onRank?: () => void
  session: () => Promise<TeamOptSession | undefined>
  picks: TeamOptPicks
  onPicks: (picks: TeamOptPicks) => void
  /** The team with the picks (undefined: the run's) */
  view: TeamOptPickView | undefined
  onView: (view: TeamOptPickView | undefined) => void
  rotationTime?: number
  preview?: TeamOptResult
}) {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const { gender } = useDBMeta()
  const own: TeamOptPick = { weaponId: result.weapons[characterKey] ?? '' }
  const none = !Object.keys(picks).length
  const key = picksKey(picks, characterKey)
  // (the pick as soon as it is made: the page's update, heavier, comes after it)
  const [optimistic, setOptimistic] = useState<TeamOptPick>()
  useEffect(() => setOptimistic(undefined), [key])
  const pick = optimistic ??
    picks[characterKey] ?? {
      weaponId: (view?.weapons ?? result.weapons)[characterKey] ?? '',
    }
  const [rankings, setRankings] = useState<TeamOptMemberOptions | undefined>(
    () =>
      none
        ? result.options?.[characterKey]
        : worked.get(result)?.get(key)?.rankings
  )
  const [pending, setPending] = useState<'figures' | 'rankings'>()

  // (the page's figures follow in the background: the inspector answers first)
  const show = useCallback(
    (next: TeamOptPickView | undefined) => startTransition(() => onView(next)),
    [onView]
  )
  useEffect(() => {
    if (none) {
      show(undefined)
      setRankings(result.options?.[characterKey])
      setPending(undefined)
      return undefined
    }
    const cache = worked.get(result) ?? new Map()
    worked.set(result, cache)
    const hit = cache.get(key)
    if (hit) {
      show(hit)
      if (hit.rankings) {
        setRankings(hit.rankings)
        setPending(undefined)
        return undefined
      }
    }
    let cancelled = false
    setPending(hit ? 'rankings' : 'figures')
    session()
      .then((s) =>
        s?.pick(picks, characterKey, {
          isCancelled: () => cancelled,
          onFigures: (next) => {
            if (cancelled) return
            cache.set(key, next)
            show(next)
            setPending('rankings')
          },
        })
      )
      .then((found) => {
        if (cancelled) return
        setPending(undefined)
        if (!found) return
        cache.set(key, found)
        setRankings(found.rankings)
      })
      .catch(() => !cancelled && setPending(undefined))
    return () => {
      cancelled = true
    }
  }, [key, none, result, characterKey, session, show, picks])

  const choose = (next: TeamOptPick) => {
    const rest = { ...picks }
    if (next.weaponId === own.weaponId && !teamOptSetKey(next))
      delete rest[characterKey]
    else rest[characterKey] = next
    setOptimistic(next)
    setPending(Object.keys(rest).length ? 'figures' : undefined)
    startTransition(() => onPicks(rest))
  }
  // (as the KQM rankings show them: the team's damage, its weapon and sets)
  const ranked = (options: TeamOptOption[] | undefined): Ranked[] =>
    (options ?? []).flatMap((option) => {
      const weapon = database.weapons.get(option.weaponId)
      if (!weapon) return []
      const sets = pickedSets(option)
      if (!teamOptSetKey(option)) {
        const count: Record<string, number> = {}
        for (const id of Object.values(option.artifactIds ?? {})) {
          const setKey = id ? database.arts.get(id)?.setKey : undefined
          if (setKey) count[setKey] = (count[setKey] ?? 0) + 1
        }
        for (const [setKey, n] of Object.entries(count))
          if (n >= 2) sets[setKey as ArtifactSetKey] = n >= 4 ? 4 : 2
      }
      return [
        {
          option,
          weapon: {
            key: weapon.key as WeaponKey,
            refinement: weapon.refinement,
          },
          sets,
          // (the run's team value as shown: options ranked on its scale)
          total:
            rankings && Number.isFinite(option.value)
              ? (option.value / rankings.best) * result.after.total
              : 0,
          unmet: !!option.unmet || !option.artifactIds,
        },
      ]
    })
  const weapons = ranked(rankings?.weapons)
  const total = (view ?? result).after.total
  const setRows = ranked(rankings?.sets)
  const found =
    rankings && !teamOptSetKey(pick)
      ? ranked([
          {
            weaponId: pick.weaponId,
            artifactIds: (view ?? result).builds[characterKey] as
              | TeamOptOption['artifactIds']
              | undefined,
            value: (rankings.best * total) / result.after.total,
          },
        ])[0]
      : undefined
  const represented =
    found &&
    setRows.some(({ option }) =>
      option.setPair?.every((key) => found.sets[key] === 2)
    )
  const sets = withFoundBuild(setRows, represented ? undefined : found)
  const busy = !!pending || (!rankings && optionsRunning)
  const changed = !!picks[characterKey]
  const weaponIds = [
    ...new Set([pick.weaponId, ...weapons.map((o) => o.option.weaponId)]),
  ]
  const setChoices = new Map<string, TeamOptSetChoice>()
  for (const { set, setPair } of [pick, ...sets.map(({ option }) => option)]) {
    const choice = { set, setPair }
    const key = teamOptSetKey(choice)
    if (key) setChoices.set(key, choice)
  }
  const shortfalls =
    (preview ?? view ?? result).after.shortfalls?.[characterKey] ?? []
  const shownTime = preview?.rotationTime ?? rotationTime
  const equipment = (
    <Box
      sx={{
        display: 'grid',
        gap: 1.25,
        gridTemplateColumns: 'minmax(0, 1fr)',
        '@container (min-width: 520px)': {
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        },
      }}
    >
      <TextField
        select
        size="small"
        label={t('teamOpt.kqm.weaponLabel', 'Weapon')}
        value={pick.weaponId}
        disabled={weaponIds.length < 2}
        sx={compactFieldSx}
        SelectProps={{ MenuProps: { PaperProps: { sx: { maxHeight: 380 } } } }}
        onChange={(e) => choose({ ...pick, weaponId: e.target.value })}
      >
        {weaponIds.map((id) => {
          const weapon = database.weapons.get(id)
          return (
            weapon && (
              <MenuItem key={id} value={id}>
                <Box
                  component="span"
                  sx={{ color: 'text.secondary', mr: 0.75, ...numSx }}
                >
                  R{weapon.refinement}
                </Box>
                <WeaponName weaponKey={weapon.key as WeaponKey} />
              </MenuItem>
            )
          )
        })}
      </TextField>
      <TextField
        select
        size="small"
        label={t('teamOpt.kqm.setLabel', 'Artifact set')}
        value={teamOptSetKey(pick)}
        sx={compactFieldSx}
        InputLabelProps={{ shrink: true }}
        SelectProps={{
          displayEmpty: true,
          MenuProps: { PaperProps: { sx: { maxHeight: 380 } } },
        }}
        onChange={(e) =>
          choose({ weaponId: pick.weaponId, ...setChoices.get(e.target.value) })
        }
      >
        <MenuItem value="">
          {t('teamOpt.inspect.bestSet', 'Best of any set')}
        </MenuItem>
        {[...setChoices].map(([key, choice]) => (
          <MenuItem key={key} value={key}>
            <SetLines sets={pickedSets(choice)} />
          </MenuItem>
        ))}
      </TextField>
    </Box>
  )

  /** A ranking: each row is the team with that weapon (or set) on this member */
  const column = (kind: 'weapons' | 'sets') => {
    const options = kind === 'weapons' ? weapons : sets
    return (
      <Box
        component="section"
        aria-label={
          kind === 'weapons'
            ? t('teamOpt.kqm.rankWeapons', 'Weapons')
            : t('teamOpt.kqm.rankSets', 'Artifact sets')
        }
        sx={{ ...bentoTileSx, p: { xs: 1.25, sm: 1.5 }, minWidth: 0 }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            minHeight: 32,
            px: 0.5,
            mb: 0.5,
          }}
        >
          <Typography component="h4" sx={capsLabelSx}>
            {kind === 'weapons'
              ? t('teamOpt.kqm.rankWeapons', 'Weapons')
              : t('teamOpt.kqm.rankSets', 'Artifact sets')}
          </Typography>
          {kind === 'weapons' && (
            <InfoTooltipInline
              title={t(
                'teamOpt.inspect.compareTip',
                'Choose a set to re-rank weapons, or a weapon to re-rank sets. Its artifacts are searched again from your inventory. Teammates keep the builds from this run.'
              )}
            />
          )}
          <Box sx={{ flex: 1 }} />
          {options.length > 0 && (
            <CopyRankingButton
              options={options}
              kind={kind}
              rotationTime={rotationTime}
            />
          )}
        </Box>
        {/* (a thin line while the rankings update) */}
        <Box sx={{ height: 2, mb: 0.5 }}>
          {busy && (
            <LinearProgress
              aria-label={t(
                'teamOpt.kqm.updatingRankings',
                'Updating rankings'
              )}
              sx={{ height: 2, borderRadius: 1 }}
            />
          )}
        </Box>
        {!options.length && !busy ? (
          <Typography sx={{ ...type.label, fontWeight: 400, px: 0.5, py: 1.5 }}>
            {kind === 'weapons'
              ? t(
                  'teamOpt.inspect.noWeapons',
                  'No other weapons were compared in this run: tick more in the run’s weapons.'
                )
              : t(
                  'teamOpt.inspect.noSets',
                  'No other artifact sets were compared in this run.'
                )}
          </Typography>
        ) : (
          <Box sx={{ opacity: busy ? 0.55 : 1, transition: 'opacity .18s' }}>
            <RankList
              options={options}
              rotationTime={rotationTime}
              selected={(o) =>
                kind === 'weapons'
                  ? o.option.weaponId === pick.weaponId
                  : teamOptSetKey(o.option) === teamOptSetKey(pick)
              }
              onSelect={(o) =>
                choose(
                  kind === 'weapons'
                    ? { ...pick, weaponId: o.option.weaponId }
                    : {
                        weaponId: pick.weaponId,
                        set: o.option.set,
                        setPair: o.option.setPair,
                      }
                )
              }
              disabled={false}
              label={(o) => {
                const weapon = database.weapons.get(o.option.weaponId)
                return kind === 'weapons' && weapon ? (
                  <WeaponLabel weapon={weapon} />
                ) : (
                  <SetLines sets={o.sets} tooltipPlacement="left" />
                )
              }}
            />
          </Box>
        )}
      </Box>
    )
  }

  return (
    <Box
      component="section"
      aria-label={t('teamOpt.kqm.compareEquipment', 'Compare equipment')}
      sx={{
        scrollMarginTop: 88,
        containerType: 'inline-size',
        display: 'grid',
        gap: 1.5,
      }}
    >
      {/* the member: its art, the team's damage with the pick, and the pick (weapon, set) */}
      <Box
        sx={{
          ...bentoTileSx,
          overflow: 'hidden',
          containerType: 'inline-size',
          p: { xs: 1.5, sm: 2 },
          // (dimmed until the pick's build is found)
          opacity: pending === 'figures' ? 0.6 : 1,
          transition: 'opacity .18s',
        }}
      >
        <MemberArt
          characterKey={characterKey}
          zoom={1.05}
          anchorX={0.86}
          anchorY={0.42}
          sizes="(max-width: 700px) 380px, 1400px"
        />
        <Box
          aria-hidden
          sx={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            background: `linear-gradient(90deg, ${TILE} 0%, ${alpha(TILE, 0.94)} 52%, ${alpha(TILE, 0.55)} 78%, ${alpha(TILE, 0.3)} 100%)`,
          }}
        />
        <Box
          sx={{
            position: 'relative',
            display: 'grid',
            gap: 2,
            alignItems: 'center',
            '@container (min-width: 760px)': {
              gridTemplateColumns: 'minmax(220px, .8fr) minmax(0, 1.6fr)',
              columnGap: 3,
              pr: '14%',
            },
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                component="h3"
                noWrap
                sx={{
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: '-0.015em',
                }}
              >
                <CharacterName characterKey={characterKey} gender={gender} />
              </Typography>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'baseline',
                  flexWrap: 'wrap',
                  columnGap: 0.75,
                  mt: 0.25,
                }}
              >
                <Typography
                  sx={{
                    fontSize: 24,
                    fontWeight: 700,
                    letterSpacing: '-0.03em',
                    lineHeight: 1.15,
                    ...numSx,
                  }}
                >
                  {formatRateFull(preview?.after.total ?? total, shownTime)}
                </Typography>
                <Typography sx={{ ...type.label, fontSize: 12 }}>
                  {shownTime
                    ? t('teamOpt.kqm.teamDps', 'team DPS')
                    : t('teamOpt.kqm.teamDmg', 'team DMG')}
                </Typography>
                {!none && (
                  <Typography
                    sx={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      ...numSx,
                      color:
                        total >= result.after.total
                          ? 'success.main'
                          : 'text.secondary',
                    }}
                  >
                    {formatGain(total / result.after.total - 1)}
                  </Typography>
                )}
              </Box>
            </Box>
            {changed && (
              <Button
                size="small"
                variant="text"
                color="inherit"
                startIcon={<UndoIcon sx={{ fontSize: 16 }} />}
                onClick={() => choose(own)}
                sx={{ color: 'text.secondary', ...quickSx }}
              >
                {t('teamOpt.kqm.resetShort', 'Reset')}
              </Button>
            )}
          </Box>
          {equipment}
        </Box>
        {!!view?.teammatesEr?.length && (
          <Tooltip
            arrow
            title={t(
              'teamOpt.kqm.teammatesErHelp',
              'The Energy Recharge the teammates need with this pick, and before it: its energy (Favonius particles, a weapon’s or set’s energy) changes theirs, and their artifacts are searched again'
            )}
          >
            <Box
              sx={{
                position: 'relative',
                mt: 1.5,
                cursor: 'help',
                display: 'flex',
                flexWrap: 'wrap',
                columnGap: 2,
                rowGap: 0.25,
                alignItems: 'baseline',
                width: 'fit-content',
                maxWidth: '100%',
              }}
            >
              <Typography
                sx={{
                  fontSize: 12.5,
                  fontWeight: 500,
                  color: 'text.secondary',
                }}
              >
                {t('teamOpt.kqm.teammatesEr', 'Teammates’ ER required')}
              </Typography>
              {view.teammatesEr.map(({ characterKey: ck, from, to }) => (
                <Box
                  key={ck}
                  sx={{
                    display: 'flex',
                    gap: 0.75,
                    color: 'text.secondary',
                    fontSize: 12.5,
                    ...numSx,
                  }}
                >
                  <CharacterName characterKey={ck} gender={gender} />
                  <span>
                    {from.toFixed(1)}% →{' '}
                    <Box
                      component="span"
                      sx={{
                        fontWeight: 600,
                        color: to < from ? 'success.main' : 'warning.main',
                      }}
                    >
                      {to.toFixed(1)}%
                    </Box>
                  </span>
                </Box>
              ))}
            </Box>
          </Tooltip>
        )}
        {!!shortfalls.length && (
          <Typography
            sx={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              color: 'warning.main',
              fontSize: 12.5,
              mt: 1.5,
            }}
          >
            <WarningAmberRoundedIcon sx={{ fontSize: 16 }} />
            {t('teamOpt.kqm.requirementsUnmet', 'Requirements unmet')}
          </Typography>
        )}
      </Box>

      {/* the rankings: weapons and sets side by side (one under the other when narrow) */}
      {rankings ? (
        <Box
          aria-busy={busy}
          sx={{
            display: 'grid',
            gap: 1.5,
            alignItems: 'start',
            '@container (min-width: 900px)': {
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            },
          }}
        >
          {column('weapons')}
          {column('sets')}
        </Box>
      ) : (
        <Box
          aria-busy={busy}
          sx={{
            ...bentoTileSx,
            minHeight: 120,
            px: { xs: 2, sm: 2.5 },
            py: 2.25,
            display: 'flex',
            flexDirection: { xs: 'column', sm: 'row' },
            alignItems: { xs: 'flex-start', sm: 'center' },
            justifyContent: 'space-between',
            gap: 2,
            backgroundImage: `radial-gradient(420px 180px at 0% 0%, ${alpha(giTokens.parchment, 0.06)}, transparent 70%)`,
          }}
        >
          {busy ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <CircularProgress
                size={20}
                thickness={4.5}
                sx={{ color: 'text.primary', flexShrink: 0 }}
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                  {t('teamOpt.kqm.updatingRankings', 'Updating rankings')}
                </Typography>
                <Typography sx={{ ...type.label, mt: 0.25 }}>
                  {t(
                    'teamOpt.inspect.rankingWait',
                    'Searching alternative weapons and artifact sets from your inventory…'
                  )}
                </Typography>
              </Box>
            </Box>
          ) : onRank ? (
            <>
              <Box sx={{ minWidth: 0 }}>
                <Typography component="span" sx={capsLabelSx}>
                  {t('teamOpt.kqm.rankings', 'Equipment rankings')}
                </Typography>
                <Typography
                  sx={{
                    mt: 0.5,
                    fontSize: 17,
                    fontWeight: 700,
                    letterSpacing: '-0.01em',
                  }}
                >
                  {t(
                    'teamOpt.inspect.rankTitle',
                    'Rank weapons & artifact sets'
                  )}
                </Typography>
                <Typography
                  sx={{
                    ...type.label,
                    mt: 0.5,
                    lineHeight: 1.45,
                    maxWidth: 460,
                  }}
                >
                  {t(
                    'teamOpt.inspect.rankBody',
                    'Compare alternative weapons and artifact sets from your inventory while teammates keep their builds.'
                  )}
                </Typography>
              </Box>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 1.25,
                  flexShrink: 0,
                }}
              >
                <AutoRankToggle />
                <Button
                  size="small"
                  variant="contained"
                  onClick={onRank}
                  startIcon={<LeaderboardRoundedIcon sx={{ fontSize: 16 }} />}
                  sx={{
                    ...giCtaSx,
                    flexShrink: 0,
                    minHeight: 34,
                    px: 1.75,
                    borderRadius: tokens.radius.control,
                    fontSize: 13,
                  }}
                >
                  {t('teamOpt.result.rankEquipment', 'Rank equipment')}
                </Button>
              </Box>
            </>
          ) : (
            <Typography sx={type.label}>
              {t(
                'teamOpt.inspect.rankStale',
                'Run Team optimize again to rank equipment for these settings.'
              )}
            </Typography>
          )}
        </Box>
      )}
    </Box>
  )
}
