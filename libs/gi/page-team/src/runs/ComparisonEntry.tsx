import {
  allWeaponKeys,
  type CharacterKey,
  type WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { useDBMeta } from '@genshin-optimizer/gi/db-ui'
import {
  type AgentComparison,
  type AgentComparisonPath,
  type AgentRun,
  CharacterName,
  comparisonChanges,
  comparisonLadder,
  WeaponName,
} from '@genshin-optimizer/gi/ui'
import { Box, Typography } from '@mui/material'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MemberAvatar } from '../TeamOptimize/MemberAvatar'
import {
  Disclosure,
  EmptyLine,
  hairline,
  insetSx,
  numSx,
  Segmented,
  type,
} from '../TeamOptimize/ui'
import {
  ColumnHeader,
  dateText,
  HistoryRow,
  OpenTeam,
  percentText,
  whole,
} from './HistoryRow'

type Pulls = Pick<AgentComparisonPath, 'cons' | 'sig'>

/** The best path of the most pulls compared (the comparison's headline) */
function topPath(comparison: AgentComparison) {
  for (let i = comparison.byBudget.length - 1; i >= 0; i--) {
    const paths = comparison.byBudget[i].paths
    const best = paths.find((path) => !path.unmet) ?? paths[0]
    if (best) return best
  }
  return undefined
}

const gainOf = (comparison: AgentComparison, dps: number) =>
  comparison.base.dps ? (dps / comparison.base.dps - 1) * 100 : 0

/**
 * An Investment comparison: the best its pulls reach; open, the paths one pull at a time and the
 * best path for each number of pulls
 */
export function ComparisonRow({
  comparison,
  baseRun,
  teamName,
  open,
  onToggle,
}: {
  comparison: AgentComparison
  baseRun: AgentRun | undefined
  teamName: string
  open: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation('page_team')
  const top = topPath(comparison)
  return (
    <HistoryRow
      keys={comparison.keys}
      title={t('runs.comparisonTitle', {
        defaultValue: 'Investment comparison, up to {{count}} pulls',
        count: comparison.pulls,
      })}
      meta={[
        comparison.id,
        teamName,
        dateText(comparison.foundAt, i18n.language),
        baseRun &&
          t('runs.fromRun', {
            defaultValue: 'from {{runId}}',
            runId: baseRun.runId,
          }),
      ]}
      figure={top?.dps ?? comparison.base.dps}
      unit={t('runs.dps', 'DPS')}
      under={
        top &&
        t('runs.withPulls', {
          defaultValue: '{{gain}} with {{count}} pulls',
          gain: percentText(gainOf(comparison, top.dps)),
          count: top.cost,
        })
      }
      underColor="success.main"
      open={open}
      onToggle={onToggle}
    >
      <ComparisonDetails comparison={comparison} />
    </HistoryRow>
  )
}

type View = 'ladder' | 'budgets'

const columns = '52px minmax(240px, 2.4fr) 96px 80px 80px'

function ComparisonDetails({ comparison }: { comparison: AgentComparison }) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
  const [view, setView] = useState<View>('ladder')
  const [singlesOpen, setSinglesOpen] = useState(false)
  const ladder = useMemo(() => comparisonLadder(comparison), [comparison])
  const bestPerPull = useMemo(() => {
    let best: AgentComparisonPath | undefined
    for (const { paths } of comparison.byBudget)
      for (const path of paths)
        if (
          !path.unmet &&
          (!best ||
            gainOf(comparison, path.dps) / path.cost >
              gainOf(comparison, best.dps) / best.cost)
        )
          best = path
    return best
  }, [comparison])
  const rows =
    view === 'ladder'
      ? ladder.map((path, i) => ({
          path,
          from: (i ? ladder[i - 1] : comparison.base) as Pulls,
          // (what this pull adds, of the base's DPS)
          last:
            gainOf(comparison, path.dps) -
            gainOf(comparison, i ? ladder[i - 1].dps : comparison.base.dps),
          others: [] as AgentComparisonPath[],
        }))
      : comparison.byBudget.flatMap(({ paths }) => {
          const best = paths.find((path) => !path.unmet) ?? paths[0]
          return best
            ? [
                {
                  path: best,
                  from: comparison.base as Pulls,
                  last: gainOf(comparison, best.dps) / best.cost,
                  others: paths.filter((path) => path !== best).slice(0, 2),
                },
              ]
            : []
        })
  return (
    <>
      <Box
        sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}
      >
        <Segmented<View>
          size="small"
          value={view}
          onChange={setView}
          aria-label={t('runs.comparisonView', 'Paths shown')}
          options={[
            {
              value: 'ladder',
              label: t('runs.ladder', 'One pull at a time'),
              tip: t(
                'runs.ladderTip',
                'From the base, each step the best path kept that keeps the pulls before it, so it can be followed copy by copy'
              ),
            },
            {
              value: 'budgets',
              label: t('runs.budgets', 'Best for each budget'),
              tip: t(
                'runs.budgetsTip',
                'For each number of pulls, the best way to spend exactly that many (one budget’s best need not build on the one before)'
              ),
            },
          ]}
        />
        <Typography sx={{ ...type.label, ml: 'auto' }}>
          {t('runs.base', {
            defaultValue: 'Base {{dps}} DPS',
            dps: whole.format(comparison.base.dps),
          })}
          {' · '}
          {comparison.keys.map((key, i) => (
            <Fragment key={key}>
              {i > 0 && ', '}
              <CharacterName characterKey={key} gender={gender} /> C
              {comparison.base.cons[i]}
              {comparison.base.sig[i] > 0 && ` R${comparison.base.sig[i]}`}
            </Fragment>
          ))}
        </Typography>
      </Box>
      <Box sx={{ ...insetSx, overflowX: 'auto' }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: columns,
            columnGap: 1.5,
            minWidth: 620,
            px: 1.5,
            '& > *': { py: 0.75, alignSelf: 'center', minWidth: 0 },
          }}
        >
          <ColumnHeader>{t('runs.pulls', 'Pulls')}</ColumnHeader>
          <ColumnHeader>
            {view === 'ladder'
              ? t('runs.adds', 'Adds')
              : t('runs.path', 'Path')}
          </ColumnHeader>
          <ColumnHeader right>{t('runs.teamDps', 'Team DPS')}</ColumnHeader>
          <ColumnHeader right>{t('runs.gain', 'Gain')}</ColumnHeader>
          <ColumnHeader right>
            {view === 'ladder'
              ? t('runs.thisPull', 'This pull')
              : t('runs.perPull', 'Per pull')}
          </ColumnHeader>
          {rows.map(({ path, from, last, others }) => (
            <PathCells
              key={`${path.cost}:${path.cons.join()}|${path.sig.join()}`}
              comparison={comparison}
              path={path}
              from={from}
              last={last}
              others={others}
              bestPerPull={view === 'budgets' && path === bestPerPull}
            />
          ))}
        </Box>
      </Box>
      {view === 'ladder' && ladder.length < comparison.byBudget.length && (
        <EmptyLine
          info={t(
            'runs.ladderEndsInfo',
            'The paths kept for the next budget all drop a pull of this step: the best for each budget shows them'
          )}
        >
          {t('runs.ladderEnds', {
            defaultValue:
              'Past {{count}} pulls, no path kept builds on this one',
            count: ladder.length,
          })}
        </EmptyLine>
      )}
      <Disclosure
        label={t('runs.singles', 'Each pull on its own')}
        open={singlesOpen}
        onToggle={() => setSinglesOpen((was) => !was)}
      >
        <Singles comparison={comparison} />
      </Disclosure>
      <Box sx={{ display: 'flex' }}>
        <OpenTeam teamId={comparison.teamId} />
      </Box>
    </>
  )
}

function PathCells({
  comparison,
  path,
  from,
  last,
  others,
  bestPerPull,
}: {
  comparison: AgentComparison
  path: AgentComparisonPath
  from: Pulls
  /** This pull's gain (one pull at a time), or the gain per pull */
  last: number
  others: AgentComparisonPath[]
  bestPerPull: boolean
}) {
  const { t } = useTranslation('page_team')
  const right = { ...type.body, ...numSx, textAlign: 'right' } as const
  return (
    <>
      <Typography sx={{ ...type.body, ...numSx, fontWeight: 600 }}>
        {path.cost}
      </Typography>
      <Box sx={{ minWidth: 0 }}>
        <Changes comparison={comparison} from={from} to={path} />
        {(path.unmet || bestPerPull || path.rotation) && (
          <Typography
            sx={{
              ...type.label,
              fontSize: 12,
              color: path.unmet ? 'warning.main' : 'text.secondary',
            }}
          >
            {[
              path.unmet && t('runs.unmet', 'Requirements unmet'),
              bestPerPull && t('runs.bestPerPull', 'Best per pull'),
              path.rotation &&
                t('runs.rotationUsed', {
                  defaultValue: 'Rotation: {{name}}',
                  name: path.rotation,
                }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
        )}
        {others.map((other) => (
          <Typography
            key={`${other.cons.join()}|${other.sig.join()}`}
            component="div"
            sx={{ ...type.label, fontSize: 12, mt: 0.25 }}
          >
            {t('runs.or', 'or')}{' '}
            <Changes comparison={comparison} from={from} to={other} inline />{' '}
            <Box component="span" sx={numSx}>
              {whole.format(other.dps)} (
              {percentText(gainOf(comparison, other.dps))})
            </Box>
          </Typography>
        ))}
      </Box>
      <Typography sx={right}>{whole.format(path.dps)}</Typography>
      <Typography sx={{ ...right, color: 'success.main' }}>
        {percentText(gainOf(comparison, path.dps))}
      </Typography>
      <Typography sx={{ ...right, color: 'text.secondary' }}>
        {percentText(last)}
      </Typography>
    </>
  )
}

/** What a path adds: each member's constellations, then its signature's refinements */
function Changes({
  comparison,
  from,
  to,
  inline,
}: {
  comparison: AgentComparison
  from: Pulls
  to: Pulls
  inline?: boolean
}) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
  const changes = comparisonChanges(comparison, from, to)
  if (!changes.length) return <>{t('runs.nothing', 'Nothing')}</>
  return (
    <Box
      component="span"
      sx={{
        display: inline ? 'inline' : 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 1.25,
        rowGap: 0.25,
        ...(inline ? {} : type.body),
      }}
    >
      {changes.map((change, i) => (
        <Fragment key={`${change.key}:${change.kind}`}>
          {inline && i > 0 && (
            <Box component="span" sx={{ mx: 0.5 }}>
              +
            </Box>
          )}
          <Box
            component="span"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
          >
            {!inline && <MemberAvatar characterKey={change.key} size={18} />}
            {change.kind === 'cons' ? (
              <>
                <CharacterName characterKey={change.key} gender={gender} />
                <Box component="span" sx={numSx}>
                  C{change.from}→C{change.to}
                </Box>
              </>
            ) : (
              <>
                {change.weapon &&
                allWeaponKeys.includes(change.weapon as WeaponKey) ? (
                  <WeaponName weaponKey={change.weapon as WeaponKey} />
                ) : (
                  t('runs.signature', 'Signature')
                )}
                <Box component="span" sx={numSx}>
                  {change.from ? `R${change.from}→` : ''}R{change.to}
                </Box>
              </>
            )}
          </Box>
        </Fragment>
      ))}
    </Box>
  )
}

/** Each constellation and signature refinement on its own, member by member */
function Singles({ comparison }: { comparison: AgentComparison }) {
  const { t } = useTranslation('page_team')
  const { gender } = useDBMeta()
  const members = comparison.keys.flatMap((key, i) => {
    const single = comparison.singles[i]
    const cons = Object.entries(single?.cons ?? {})
    const sig = Object.entries(single?.sig ?? {})
    return cons.length || sig.length
      ? [{ key, i, cons, sig, weapon: comparison.signatures[i] }]
      : []
  })
  if (!members.length)
    return <EmptyLine>{t('runs.noSingles', 'None kept')}</EmptyLine>
  const step = (
    label: string,
    { dps, unmet }: { dps: number; unmet?: boolean }
  ) => (
    <Box
      component="span"
      key={label}
      sx={{
        ...numSx,
        whiteSpace: 'nowrap',
        color: unmet ? 'warning.main' : undefined,
      }}
    >
      {label}{' '}
      <Box component="span" sx={{ color: unmet ? undefined : 'success.main' }}>
        {percentText(gainOf(comparison, dps))}
      </Box>
    </Box>
  )
  return (
    <Box sx={{ ...insetSx, px: 1.5 }}>
      {members.map(({ key, cons, sig, weapon }, row) => (
        <Box
          key={key}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            columnGap: 1.5,
            rowGap: 0.25,
            py: 0.75,
            borderTop: row ? hairline : undefined,
            ...type.body,
          }}
        >
          <Box
            component="span"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              minWidth: 140,
            }}
          >
            <MemberAvatar characterKey={key as CharacterKey} size={20} />
            <Box component="span" sx={{ fontWeight: 600 }}>
              <CharacterName characterKey={key} gender={gender} />
            </Box>
          </Box>
          {cons.map(([level, single]) => step(`C${level}`, single))}
          {sig.length > 0 && (
            // (the signature's name stays with its refinements)
            <Box
              component="span"
              sx={{ display: 'inline-flex', columnGap: 1.5, ml: 0.5 }}
            >
              <Box component="span" sx={type.label}>
                {weapon && allWeaponKeys.includes(weapon as WeaponKey) ? (
                  <WeaponName weaponKey={weapon as WeaponKey} />
                ) : (
                  t('runs.signature', 'Signature')
                )}
              </Box>
              {sig.map(([level, single]) => step(`R${level}`, single))}
            </Box>
          )}
        </Box>
      ))}
    </Box>
  )
}
