import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { signatureWeapons } from '@genshin-optimizer/gi/consts'
import { WeaponName } from '@genshin-optimizer/gi/ui'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import {
  Box,
  Button,
  IconButton,
  LinearProgress,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  energyRelief,
  type InvestmentEval,
  type InvestmentState,
  investmentStateKey,
} from './consInvestment'
import { formatGain, formatRateFull } from './format'
import { MemberAvatar } from './MemberAvatar'
import { focusSx, insetSx, numSx, smallLabelSx, tokens, type } from './ui'

/** The highest constellation and refinement */
const MAX_CONS = 6
const MAX_REFINEMENT = 5
/** Steps in a row are worked out once, at the last one */
const SETTLE_MS = 180

export interface CopiesCalculatorProps {
  /** The members, in the comparison's order */
  keys: readonly CharacterKey[]
  /** Who can take copies here (the comparison's own rule: pullable members with room) */
  steppable: readonly boolean[]
  baseCons: readonly number[]
  baseSig: readonly number[]
  /** Who can take (more of) their signature weapon */
  sigRoom: readonly boolean[]
  baseDps: number
  baseSeconds?: number
  /** Each member's damage per rotation in the result */
  baseMembers: Partial<Record<CharacterKey, number>>
  charName: (ck: CharacterKey) => string
  unitLabel: string
  evaluate: (
    state: InvestmentState,
    isCancelled: () => boolean
  ) => Promise<InvestmentEval | undefined>
  /** Each member's Energy Recharge target with no copy added (inventory mode) */
  baseEnergy: (
    isCancelled: () => boolean
  ) => Promise<Partial<Record<CharacterKey, number>> | undefined>
  disabled?: boolean
  /** The steppers go back to the result's own copies when it changes */
  resetKey: string
}

type Outcome =
  | { status: 'working' }
  | { status: 'failed' }
  | {
      status: 'done'
      ev: InvestmentEval
      baseEnergy?: Partial<Record<CharacterKey, number>>
    }

/**
 * Pick constellations and signature refinements and see the team's DPS with them: the damage
 * formulas on the hits this result played, with its artifacts and weapons (a copy that changes
 * the rotation is played again), so every choice has a number
 */
export function CopiesCalculator({
  keys,
  steppable,
  baseCons,
  baseSig,
  sigRoom,
  baseDps,
  baseSeconds,
  baseMembers,
  charName,
  unitLabel,
  evaluate,
  baseEnergy,
  disabled = false,
  resetKey,
}: CopiesCalculatorProps) {
  const { t } = useTranslation('page_team')
  const [state, setState] = useState<InvestmentState>(() => ({
    cons: [...baseCons],
    sig: [...baseSig],
  }))
  const [outcome, setOutcome] = useState<Outcome>()

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new result or team resets the choice
  useEffect(() => {
    setState({ cons: [...baseCons], sig: [...baseSig] })
    setOutcome(undefined)
  }, [resetKey])

  const stateKey = investmentStateKey(state)
  const baseKey = investmentStateKey({ cons: [...baseCons], sig: [...baseSig] })
  const atBase = stateKey === baseKey

  // biome-ignore lint/correctness/useExhaustiveDependencies: `stateKey` stands for `state`; `evaluate` is new every render
  useEffect(() => {
    if (atBase || disabled) {
      setOutcome(undefined)
      return
    }
    let cancelled = false
    const isCancelled = () => cancelled
    setOutcome({ status: 'working' })
    const timer = setTimeout(async () => {
      try {
        const ev = await evaluate(state, isCancelled)
        if (cancelled) return
        if (!ev) return setOutcome({ status: 'failed' })
        const energy = ev.point?.energyNeeded
          ? await baseEnergy(isCancelled)
          : undefined
        if (!cancelled) setOutcome({ status: 'done', ev, baseEnergy: energy })
      } catch {
        if (!cancelled) setOutcome({ status: 'failed' })
      }
    }, SETTLE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [stateKey, atBase, disabled])

  const step = (field: 'cons' | 'sig', i: number, by: number) =>
    setState((prev) => {
      const next = [...prev[field]]
      const floor = field === 'cons' ? baseCons[i] : baseSig[i]
      const ceiling = field === 'cons' ? MAX_CONS : MAX_REFINEMENT
      next[i] = Math.max(floor, Math.min(ceiling, next[i] + by))
      return { ...prev, [field]: next }
    })

  const pulls = keys.reduce(
    (sum, _, i) =>
      sum + state.cons[i] - baseCons[i] + state.sig[i] - baseSig[i],
    0
  )
  const done = outcome?.status === 'done' ? outcome : undefined
  const dps = atBase ? baseDps : done?.ev.dps
  const gain = dps !== undefined && baseDps > 0 ? dps / baseDps - 1 : undefined
  const relief = done
    ? energyRelief({ energyNeeded: done.baseEnergy }, done.ev.point)
    : []
  const seconds = done?.ev.seconds
  const memberDps = (ck: CharacterKey) => {
    const point = done?.ev.point
    if (atBase || !point) {
      const damage = baseMembers[ck]
      return damage === undefined
        ? undefined
        : baseSeconds
          ? damage / baseSeconds
          : damage
    }
    const damage = point.members[ck]
    return damage === undefined
      ? undefined
      : point.seconds
        ? damage / point.seconds
        : damage
  }
  const baseMemberDps = (ck: CharacterKey) => {
    const damage = baseMembers[ck]
    return damage === undefined
      ? undefined
      : baseSeconds
        ? damage / baseSeconds
        : damage
  }

  if (!keys.some((_, i) => steppable[i])) return null

  return (
    <Box
      component="section"
      aria-labelledby="copies-calculator-title"
      sx={{ mt: 2.25 }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: 1,
          mb: 1,
        }}
      >
        <Typography
          id="copies-calculator-title"
          component="h3"
          sx={smallLabelSx}
        >
          {t('teamOpt.invest.calcTitle', 'Try copies')}
        </Typography>
        <Typography sx={{ ...type.label, color: 'text.secondary' }}>
          {t(
            'teamOpt.invest.calcHint',
            'Add constellations and signature refinements: the DPS is worked out on this result’s artifacts and weapons.'
          )}
        </Typography>
        <Button
          size="small"
          color="inherit"
          disabled={atBase}
          onClick={() => setState({ cons: [...baseCons], sig: [...baseSig] })}
          sx={{ ml: 'auto', fontSize: 12.5, ...focusSx }}
        >
          {t('teamOpt.invest.calcReset', 'Reset')}
        </Button>
      </Box>

      <Box sx={{ ...insetSx, p: { xs: 1.5, sm: 2 }, position: 'relative' }}>
        {outcome?.status === 'working' && (
          <LinearProgress
            aria-label={t('teamOpt.invest.calcWorking', 'Working it out')}
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 2,
              borderRadius: 0,
            }}
          />
        )}
        <Box
          sx={{
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: {
              xs: 'repeat(2, minmax(0, 1fr))',
              md: `repeat(${keys.length}, minmax(0, 1fr))`,
            },
          }}
        >
          {keys.map((ck, i) => {
            const signature = signatureWeapons[ck]
            const member = memberDps(ck)
            const before = baseMemberDps(ck)
            const memberGain =
              !atBase && member !== undefined && before
                ? member / before - 1
                : undefined
            return (
              <Box key={ck} sx={{ minWidth: 0, display: 'grid', gap: 0.75 }}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.75,
                    minWidth: 0,
                  }}
                >
                  <MemberAvatar characterKey={ck} size={24} />
                  <Typography noWrap sx={{ fontSize: 13, fontWeight: 650 }}>
                    {charName(ck)}
                  </Typography>
                </Box>
                {steppable[i] ? (
                  <Stepper
                    label={`C${state.cons[i]}`}
                    canDown={!disabled && state.cons[i] > baseCons[i]}
                    canUp={!disabled && state.cons[i] < MAX_CONS}
                    downLabel={t('teamOpt.invest.calcConsDown', {
                      defaultValue: 'One constellation less for {{name}}',
                      name: charName(ck),
                    })}
                    upLabel={t('teamOpt.invest.calcConsUp', {
                      defaultValue: 'One constellation more for {{name}}',
                      name: charName(ck),
                    })}
                    onStep={(by) => step('cons', i, by)}
                  />
                ) : (
                  <Typography
                    sx={{ fontSize: 12.5, color: 'text.secondary', ...numSx }}
                  >
                    C{baseCons[i]}
                  </Typography>
                )}
                {steppable[i] &&
                  signature &&
                  (sigRoom[i] || baseSig[i] > 0) && (
                    <Tooltip arrow title={<WeaponName weaponKey={signature} />}>
                      <Box>
                        <Stepper
                          label={
                            state.sig[i] > 0
                              ? `R${state.sig[i]}`
                              : t('teamOpt.invest.calcOwnWeapon', 'Own weapon')
                          }
                          canDown={!disabled && state.sig[i] > baseSig[i]}
                          canUp={
                            !disabled &&
                            sigRoom[i] &&
                            state.sig[i] < MAX_REFINEMENT
                          }
                          downLabel={t('teamOpt.invest.calcSigDown', {
                            defaultValue:
                              'One refinement less of {{name}}’s signature weapon',
                            name: charName(ck),
                          })}
                          upLabel={t('teamOpt.invest.calcSigUp', {
                            defaultValue:
                              'One refinement more of {{name}}’s signature weapon',
                            name: charName(ck),
                          })}
                          onStep={(by) => step('sig', i, by)}
                        />
                      </Box>
                    </Tooltip>
                  )}
                <Typography
                  sx={{ fontSize: 12, color: 'text.secondary', ...numSx }}
                >
                  {member === undefined
                    ? '–'
                    : `${formatRateFull(member, undefined)} ${unitLabel}`}
                  {memberGain !== undefined && (
                    <Box
                      component="span"
                      sx={{
                        ml: 0.5,
                        color:
                          memberGain > 0.0005
                            ? 'success.main'
                            : 'text.secondary',
                      }}
                    >
                      {formatGain(memberGain)}
                    </Box>
                  )}
                </Typography>
              </Box>
            )
          })}
        </Box>

        <Box
          aria-live="polite"
          sx={{
            mt: 1.75,
            pt: 1.5,
            borderTop: `1px solid ${tokens.hairlineStrong}`,
            display: 'flex',
            alignItems: 'baseline',
            flexWrap: 'wrap',
            gap: 1.25,
          }}
        >
          <Typography
            sx={{
              fontSize: { xs: 20, sm: 24 },
              fontWeight: 700,
              letterSpacing: '-0.02em',
              ...numSx,
              opacity: outcome?.status === 'working' ? 0.5 : 1,
            }}
          >
            {dps === undefined
              ? '–'
              : `${formatRateFull(dps, undefined)} ${unitLabel}`}
          </Typography>
          {!atBase && gain !== undefined && (
            <Typography
              sx={{
                fontSize: 14,
                fontWeight: 700,
                ...numSx,
                color: gain > 0.0005 ? 'success.main' : 'text.secondary',
              }}
            >
              {formatGain(gain)}
            </Typography>
          )}
          <Typography sx={{ ...type.label, color: 'text.secondary', ...numSx }}>
            {atBase
              ? t('teamOpt.invest.calcAtBase', 'This result, no copies added')
              : `+${pulls} ${pulls === 1 ? t('teamOpt.invest.pullOne', 'pull') : t('teamOpt.invest.pullMany', 'pulls')}${
                  gain !== undefined && pulls > 0
                    ? ` · ${formatGain(gain / pulls)}/${t('teamOpt.invest.pullShort', 'pull')}`
                    : ''
                }`}
          </Typography>
          {outcome?.status === 'failed' && (
            <Typography sx={{ ...type.label, color: 'warning.main' }}>
              {t(
                'teamOpt.invest.calcFailed',
                'These copies could not be worked out.'
              )}
            </Typography>
          )}
          {done?.ev.rotationLabel && (
            <Typography sx={{ ...type.label, color: 'text.secondary' }}>
              {done.ev.rotationLabel}
            </Typography>
          )}
          {!done?.ev.rotationLabel &&
            seconds !== undefined &&
            baseSeconds !== undefined &&
            Math.abs(seconds - baseSeconds) >= 0.05 && (
              <Typography
                sx={{ ...type.label, color: 'text.secondary', ...numSx }}
              >
                {baseSeconds.toFixed(1)}s → {seconds.toFixed(1)}s
              </Typography>
            )}
          {done?.ev.unmet && (
            <Tooltip
              arrow
              title={t(
                'teamOpt.invest.erUnmetTip',
                'A member missed an ER/stat target with this upgrade (e.g. swapping off an ER weapon).'
              )}
            >
              <Box
                component="span"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.375,
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'warning.main',
                }}
              >
                <WarningAmberRoundedIcon sx={{ fontSize: 14 }} />
                {t('teamOpt.invest.erShortfall', 'ER unmet')}
              </Box>
            </Tooltip>
          )}
          {relief.length > 0 && (
            <Tooltip
              arrow
              title={t('teamOpt.invest.erReliefTip', {
                defaultValue:
                  'Needs less Energy Recharge: {{needs}}. These numbers keep the current artifacts; optimizing gear at these constellations can find more.',
                needs: relief
                  .map((r) => `${charName(r.key)} ${r.from}% → ${r.to}%`)
                  .join(', '),
              })}
            >
              <Box
                component="span"
                sx={{ fontSize: 12, fontWeight: 600, color: 'info.main' }}
              >
                {t('teamOpt.invest.erRelief', 'Needs less ER: may gain more')}
              </Box>
            </Tooltip>
          )}
        </Box>
      </Box>
    </Box>
  )
}

function Stepper({
  label,
  canDown,
  canUp,
  downLabel,
  upLabel,
  onStep,
}: {
  label: string
  canDown: boolean
  canUp: boolean
  downLabel: string
  upLabel: string
  onStep: (by: number) => void
}) {
  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        border: `1px solid ${tokens.hairlineStrong}`,
        borderRadius: tokens.radius.control,
        px: 0.25,
      }}
    >
      <IconButton
        size="small"
        aria-label={downLabel}
        disabled={!canDown}
        onClick={() => onStep(-1)}
        sx={focusSx}
      >
        <RemoveRoundedIcon sx={{ fontSize: 16 }} />
      </IconButton>
      <Typography
        sx={{
          flex: 1,
          minWidth: 44,
          textAlign: 'center',
          fontSize: 13,
          fontWeight: 700,
          ...numSx,
        }}
      >
        {label}
      </Typography>
      <IconButton
        size="small"
        aria-label={upLabel}
        disabled={!canUp}
        onClick={() => onStep(1)}
        sx={focusSx}
      >
        <AddRoundedIcon sx={{ fontSize: 16 }} />
      </IconButton>
    </Box>
  )
}
