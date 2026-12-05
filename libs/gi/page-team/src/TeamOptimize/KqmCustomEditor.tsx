import type {
  CharacterKey,
  KqmCustomStandard,
  KqmRollLimit,
  SubstatKey,
} from '@genshin-optimizer/gi/consts'
import {
  kqmCustomMaxRolls,
  kqmCustomRollRange,
  kqmLimitMax,
} from '@genshin-optimizer/gi/consts'
import type { KqmStandard } from '@genshin-optimizer/gi/solver'
import {
  kqmCustomOf,
  kqmCustomTier,
  kqmStandardOf,
  sameKqmStandard,
} from '@genshin-optimizer/gi/solver'
import CloseIcon from '@mui/icons-material/Close'
import TuneIcon from '@mui/icons-material/Tune'
import {
  Badge,
  Box,
  Button,
  IconButton,
  InputAdornment,
  MenuItem,
  Popover,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mainStatCaption } from './format'
import { MemberAvatar } from './MemberAvatar'
import { FieldLabel, hairline, numSx, Segmented, tokens, type } from './ui'

/*
 * A member's Custom artifacts in full: its wanted rolls, whether its pieces start with 3 or 4
 * lines, every roll at the average or the highest value, and per substat the wanted rolls it must
 * get (Free: KQM places them; Exactly; or a range, either end open)
 */

/** The substats in the editor's order: crit, the scaling stats, EM and ER */
const SUBSTATS: readonly SubstatKey[] = [
  'critRate_',
  'critDMG_',
  'atk_',
  'atk',
  'hp_',
  'hp',
  'def_',
  'def',
  'eleMas',
  'enerRech_',
]

type Mode = 'free' | 'exact' | 'range'
interface Row {
  mode: Mode
  min: string
  max: string
}
interface Draft {
  rolls: string
  liners: 3 | 4
  highest: boolean
  rows: Partial<Record<SubstatKey, Row>>
}

function draftOf(standard: KqmStandard): Draft {
  const custom = kqmCustomOf(standard) ?? { rolls: 30 }
  const rows: Draft['rows'] = {}
  for (const k of SUBSTATS) {
    const limit = custom.limits?.[k]
    if (!limit) continue
    const least = limit.min ?? 0
    rows[k] =
      limit.max === least
        ? { mode: 'exact', min: `${least}`, max: '' }
        : {
            mode: 'range',
            min: limit.min ? `${limit.min}` : '',
            max: limit.max !== undefined ? `${limit.max}` : '',
          }
  }
  return {
    rolls: `${custom.rolls}`,
    liners: custom.liners === 3 ? 3 : 4,
    highest: !!custom.highest,
    rows,
  }
}

/**
 * The most wanted rolls a substat can get: a line and every upgrade on each piece that can have it
 * (not flat HP on the flower, nor flat ATK on the plume), within each piece's share
 */
function mostRollsOf(key: SubstatKey, rolls: number, liners: 3 | 4) {
  const ups = liners === 3 ? 4 : 5
  return kqmCustomTier({ rolls, ...(liners === 3 && { liners }) })
    .pieces!.filter(
      (_, i) => !(key === 'hp' && i === 0) && !(key === 'atk' && i === 1)
    )
    .reduce(
      (sum, { lines, ups: wanted }) => sum + Math.min(lines + wanted, 1 + ups),
      0
    )
}

/** A typed whole number: none when blank, NaN when not one */
const whole = (text: string) =>
  text.trim() === ''
    ? undefined
    : /^\d+$/.test(text.trim())
      ? Number(text)
      : Number.NaN

/** A draft as a standard (none while something in it is wrong: its errors say what) */
function readDraft(t: TFunction, draft: Draft) {
  const most = kqmCustomMaxRolls(draft.liners)
  const rolls = whole(draft.rolls)
  const errors: { rolls?: string; total?: string } & Partial<
    Record<SubstatKey, string>
  > = {}
  if (
    rolls === undefined ||
    !Number.isInteger(rolls) ||
    rolls < kqmCustomRollRange.min ||
    rolls > most
  )
    errors.rolls = t('teamOpt.kqm.custom.rollsRange', {
      defaultValue: '{{min}} to {{max}}',
      min: kqmCustomRollRange.min,
      max: most,
    })
  const limits: Partial<Record<SubstatKey, KqmRollLimit>> = {}
  let set = 0
  const inRange = (n: number | undefined) =>
    n === undefined || (Number.isInteger(n) && n >= 0 && n <= kqmLimitMax)
  for (const k of SUBSTATS) {
    const row = draft.rows[k]
    if (!row || row.mode === 'free') continue
    const least = whole(row.min)
    const top = row.mode === 'exact' ? least : whole(row.max)
    if (
      (row.mode === 'exact' && least === undefined) ||
      !inRange(least) ||
      !inRange(top)
    ) {
      errors[k] = t('teamOpt.kqm.custom.limitRange', {
        defaultValue: '0 to {{max}}',
        max: kqmLimitMax,
      })
      continue
    }
    if (least !== undefined && top !== undefined && least > top) {
      errors[k] = t('teamOpt.kqm.custom.limitOrder', 'Least above most')
      continue
    }
    const reach =
      rolls !== undefined && !errors.rolls
        ? mostRollsOf(k, rolls, draft.liners)
        : kqmLimitMax
    if (least !== undefined && least > reach) {
      errors[k] = t('teamOpt.kqm.custom.limitReach', {
        defaultValue: 'At most {{max}}',
        max: reach,
      })
      continue
    }
    set += least ?? 0
    if (!least && top === undefined) continue
    limits[k] = {
      ...(least ? { min: least } : {}),
      ...(top !== undefined && { max: top }),
    }
  }
  if (rolls !== undefined && !errors.rolls && set > rolls)
    errors.total = t('teamOpt.kqm.custom.tooMany', {
      defaultValue: 'The set rolls ({{set}}) are more than the wanted rolls',
      set,
    })
  const wrong = Object.keys(errors).length > 0
  const standard: KqmStandard | undefined = wrong
    ? undefined
    : kqmStandardOf({
        rolls,
        ...(draft.liners === 3 && { liners: 3 }),
        ...(draft.highest && { highest: true }),
        limits,
      } satisfies Partial<KqmCustomStandard>)
  return { standard, errors, set, rolls, most }
}

/** A Custom standard in a few marks: 3L (3-liners), MAX (highest rolls), and its set substats */
export function kqmCustomMarks(t: TFunction, standard: KqmStandard) {
  const custom = kqmCustomOf(standard)
  if (!custom) return []
  const limited = Object.keys(custom.limits ?? {}).length
  return [
    ...(custom.liners === 3 ? [t('teamOpt.kqm.custom.mark3', '3L')] : []),
    ...(custom.highest ? [t('teamOpt.kqm.custom.markMax', 'MAX')] : []),
    ...(limited
      ? [
          t('teamOpt.kqm.custom.markSet', {
            defaultValue: '{{count}} set',
            count: limited,
          }),
        ]
      : []),
  ]
}

/** A Custom standard's set substat rolls in words: CRIT Rate 10, ATK 0, ER 4–8, EM 2+ */
export function kqmCustomLimitsText(t: TFunction, standard: KqmStandard) {
  const limits = kqmCustomOf(standard)?.limits ?? {}
  return SUBSTATS.filter((k) => limits[k])
    .map((k) => {
      const { min, max } = limits[k]!
      const name = mainStatCaption(k, t)
      if (max === (min ?? 0)) return `${name} ${max}`
      if (max === undefined) return `${name} ${min}+`
      return `${name} ${min ?? 0}–${max}`
    })
    .join(', ')
}

/**
 * A member's Custom artifacts in its row: its wanted rolls typed in, its marks, and a button for
 * the rest (the editor)
 */
export function KqmCustomField({
  characterKey,
  standard,
  tip,
  onChange,
}: {
  characterKey: CharacterKey
  standard: KqmStandard
  /** What its artifacts are, on hover (not while the editor is open) */
  tip?: ReactNode
  onChange: (standard: KqmStandard) => void
}) {
  const { t } = useTranslation('page_team')
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const field = useRef<HTMLDivElement>(null)
  const custom = kqmCustomOf(standard) ?? { rolls: 30 }
  const marks = kqmCustomMarks(t, standard)
  const most = kqmCustomMaxRolls(custom.liners)
  const [text, setText] = useState(`${custom.rolls}`)
  useEffect(() => setText(`${custom.rolls}`), [custom.rolls])
  const valid = (n: number) =>
    Number.isInteger(n) && n >= kqmCustomRollRange.min && n <= most
  const invalid = !valid(Number(text))
  return (
    <>
      <Tooltip
        arrow
        title={
          anchor
            ? ''
            : invalid
              ? t('teamOpt.kqm.standardRange', {
                  defaultValue: '{{min}} to {{max}}',
                  min: kqmCustomRollRange.min,
                  max: most,
                })
              : (tip ?? '')
        }
      >
        <TextField
          ref={field}
          size="small"
          fullWidth
          value={text}
          error={invalid}
          onChange={(e) => {
            setText(e.target.value)
            const n = Number(e.target.value)
            if (!valid(n)) return
            const next = kqmStandardOf({ ...custom, rolls: n })
            if (!sameKqmStandard(next, standard)) onChange(next)
          }}
          inputProps={{
            inputMode: 'numeric',
            'aria-label': t('teamOpt.kqm.memberRollsInput', {
              defaultValue: '{{character}} artifact rolls',
              character: characterKey,
            }),
          }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end" sx={{ ml: 0.5 }}>
                {/* (more than its wanted rolls set: a dot, its marks in the button's name) */}
                <IconButton
                  size="small"
                  edge="end"
                  aria-haspopup="dialog"
                  aria-label={[
                    t('teamOpt.kqm.custom.open', {
                      defaultValue: 'More {{character}} artifact settings',
                      character: characterKey,
                    }),
                    ...marks,
                  ].join(' · ')}
                  onClick={() => setAnchor(field.current)}
                >
                  <Badge
                    variant="dot"
                    color="primary"
                    invisible={!marks.length}
                  >
                    <TuneIcon sx={{ fontSize: 17 }} />
                  </Badge>
                </IconButton>
              </InputAdornment>
            ),
          }}
          sx={{
            '& .MuiInputBase-root': {
              fontSize: 14,
              pl: { xs: 1, sm: 1.25 },
              pr: 0.75,
            },
            '& .MuiInputBase-input': {
              py: 0.875,
              px: 0,
              minWidth: '2.5ch',
              textAlign: 'right',
              ...numSx,
            },
          }}
        />
      </Tooltip>
      {anchor && (
        <Popover
          open
          anchorEl={anchor}
          onClose={() => setAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transitionDuration={{ enter: 120, exit: 80 }}
          PaperProps={{
            role: 'dialog',
            'aria-label': t('teamOpt.kqm.custom.title', {
              defaultValue: 'Custom artifacts for {{character}}',
              character: characterKey,
            }),
            sx: {
              width: 360,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 'min(620px, calc(100vh - 32px))',
              display: 'flex',
              flexDirection: 'column',
              bgcolor: tokens.raised,
              backgroundImage: 'none',
              border: hairline,
              borderRadius: 2,
              overflow: 'hidden',
            },
          }}
        >
          <KqmCustomEditor
            characterKey={characterKey}
            standard={standard}
            onChange={onChange}
            onClose={() => setAnchor(null)}
          />
        </Popover>
      )}
    </>
  )
}

/** The editor: wanted rolls, start lines, roll value, then each substat's set rolls */
function KqmCustomEditor({
  characterKey,
  standard,
  onChange,
  onClose,
}: {
  characterKey: CharacterKey
  standard: KqmStandard
  onChange: (standard: KqmStandard) => void
  onClose: () => void
}) {
  const { t } = useTranslation('page_team')
  const [draft, setDraft] = useState(() => draftOf(standard))
  const { errors, set, rolls, most } = readDraft(t, draft)
  const wrongStat = SUBSTATS.find((k) => errors[k])
  // (each change kept at once when it all holds; a wrong one stays here, marked, until put right)
  const update = (next: Draft) => {
    setDraft(next)
    const read = readDraft(t, next)
    if (read.standard && !sameKqmStandard(read.standard, standard))
      onChange(read.standard)
  }
  const setRow = (k: SubstatKey, row: Partial<Row>) =>
    update({
      ...draft,
      rows: {
        ...draft.rows,
        [k]: {
          ...(draft.rows[k] ?? { mode: 'free', min: '', max: '' }),
          ...row,
        },
      },
    })
  const numberField = (
    value: string,
    onText: (text: string) => void,
    label: string,
    error: boolean,
    placeholder?: string
  ) => (
    <TextField
      size="small"
      value={value}
      error={error}
      placeholder={placeholder}
      onChange={(e) => onText(e.target.value)}
      inputProps={{ inputMode: 'numeric', 'aria-label': label }}
      sx={{
        width: 52,
        '& .MuiInputBase-input': {
          py: 0.5,
          px: 0.75,
          textAlign: 'right',
          fontSize: 13.5,
          ...numSx,
        },
      }}
    />
  )
  const anyLimit = Object.values(draft.rows).some((r) => r?.mode !== 'free')
  return (
    <>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 1,
          borderBottom: hairline,
        }}
      >
        <MemberAvatar characterKey={characterKey} size={26} />
        <Typography sx={{ ...type.title, flex: 1 }}>
          {t('teamOpt.kqm.custom.heading', 'Custom artifacts')}
        </Typography>
        <IconButton
          size="small"
          onClick={onClose}
          aria-label={t('teamOpt.kqm.custom.close', 'Close')}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ overflowY: 'auto', px: 1.5, py: 1.25 }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr',
            alignItems: 'center',
            columnGap: 1.5,
            rowGap: 1,
          }}
        >
          <FieldLabel
            tip={t(
              'teamOpt.kqm.custom.rollsTip',
              'How many of the set’s rolls land on stats the build wants (lines and upgrades), shared evenly over the five pieces; the rest are random, on stats it does not use.'
            )}
          >
            {t('teamOpt.kqm.custom.rolls', 'Wanted rolls')}
          </FieldLabel>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            {numberField(
              draft.rolls,
              (text) => update({ ...draft, rolls: text }),
              t('teamOpt.kqm.custom.rolls', 'Wanted rolls'),
              !!errors.rolls
            )}
            <Typography component="span" sx={type.label}>
              {errors.rolls ??
                t('teamOpt.kqm.custom.ofRolls', {
                  defaultValue: 'of {{max}}',
                  max: most,
                })}
            </Typography>
          </Box>
          <FieldLabel
            tip={t(
              'teamOpt.kqm.custom.linersTip',
              'A 5★ artifact that drops with 4 lines gets 5 upgrades (9 rolls); one with 3 gets its 4th line at +4 and 4 upgrades (8 rolls). 4★ pieces have 2 fewer either way.'
            )}
          >
            {t('teamOpt.kqm.custom.liners', 'Pieces start as')}
          </FieldLabel>
          <Segmented
            size="small"
            value={draft.liners}
            aria-label={t('teamOpt.kqm.custom.liners', 'Pieces start as')}
            options={[
              {
                value: 4,
                label: t('teamOpt.kqm.custom.liner4', '4-liners'),
              },
              {
                value: 3,
                label: t('teamOpt.kqm.custom.liner3', '3-liners'),
              },
            ]}
            onChange={(liners) => {
              const n = whole(draft.rolls)
              const cap = kqmCustomMaxRolls(liners)
              update({
                ...draft,
                liners,
                rolls: n !== undefined && n > cap ? `${cap}` : draft.rolls,
              })
            }}
          />
          <FieldLabel
            tip={t(
              'teamOpt.kqm.custom.valueTip',
              'Average: KQM’s average roll (CRIT Rate 3.31%, CRIT DMG 6.62%). Max: every roll at its highest value (3.89%, 7.77%).'
            )}
          >
            {t('teamOpt.kqm.custom.value', 'Roll value')}
          </FieldLabel>
          <Segmented
            size="small"
            value={draft.highest ? 'max' : 'avg'}
            aria-label={t('teamOpt.kqm.custom.value', 'Roll value')}
            options={[
              { value: 'avg', label: t('teamOpt.kqm.custom.avg', 'Average') },
              { value: 'max', label: t('teamOpt.kqm.custom.max', 'Max') },
            ]}
            onChange={(v) => update({ ...draft, highest: v === 'max' })}
          />
        </Box>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            mt: 1.75,
            mb: 0.5,
            pt: 1.25,
            borderTop: hairline,
          }}
        >
          <FieldLabel
            tip={t(
              'teamOpt.kqm.custom.substatsTip',
              'Free: KQM places that stat’s rolls where they help most. Exactly or a range: its wanted rolls (each line and upgrade on it) are held to that, counted in the wanted rolls; random rolls never land on it. A range may leave either end open.'
            )}
          >
            {t('teamOpt.kqm.custom.substats', 'Substat rolls')}
          </FieldLabel>
          {anyLimit && (
            <Button
              size="small"
              onClick={() => update({ ...draft, rows: {} })}
              sx={{ minWidth: 0, py: 0, fontSize: 12.5 }}
            >
              {t('teamOpt.kqm.custom.reset', 'All free')}
            </Button>
          )}
        </Box>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto auto',
            alignItems: 'center',
            columnGap: 0.75,
            rowGap: 0.5,
          }}
        >
          {SUBSTATS.map((k) => {
            const row = draft.rows[k] ?? { mode: 'free', min: '', max: '' }
            const name = mainStatCaption(k, t)
            return (
              <Box key={k} sx={{ display: 'contents' }}>
                <Typography
                  component="span"
                  sx={{
                    fontSize: 13.5,
                    color: errors[k] ? 'error.main' : undefined,
                  }}
                >
                  {name}
                </Typography>
                <TextField
                  select
                  size="small"
                  value={row.mode}
                  onChange={(e) => setRow(k, { mode: e.target.value as Mode })}
                  inputProps={{
                    'aria-label': t('teamOpt.kqm.custom.modeLabel', {
                      defaultValue: '{{stat}} rolls',
                      stat: name,
                    }),
                  }}
                  sx={{
                    width: 104,
                    '& .MuiSelect-select': { py: 0.5, fontSize: 13 },
                  }}
                >
                  <MenuItem value="free">
                    {t('teamOpt.kqm.custom.free', 'Free')}
                  </MenuItem>
                  <MenuItem value="exact">
                    {t('teamOpt.kqm.custom.exact', 'Exactly')}
                  </MenuItem>
                  <MenuItem value="range">
                    {t('teamOpt.kqm.custom.range', 'Range')}
                  </MenuItem>
                </TextField>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    width: 124,
                    justifyContent: 'flex-end',
                  }}
                >
                  {row.mode === 'exact' &&
                    numberField(
                      row.min,
                      (text) => setRow(k, { min: text }),
                      t('teamOpt.kqm.custom.exactLabel', {
                        defaultValue: '{{stat}} rolls, exactly',
                        stat: name,
                      }),
                      !!errors[k]
                    )}
                  {row.mode === 'range' && (
                    <>
                      {numberField(
                        row.min,
                        (text) => setRow(k, { min: text }),
                        t('teamOpt.kqm.custom.minLabel', {
                          defaultValue: '{{stat}} rolls, at least',
                          stat: name,
                        }),
                        !!errors[k],
                        '0'
                      )}
                      <Box component="span" sx={type.label}>
                        –
                      </Box>
                      {numberField(
                        row.max,
                        (text) => setRow(k, { max: text }),
                        t('teamOpt.kqm.custom.maxLabel', {
                          defaultValue: '{{stat}} rolls, at most',
                          stat: name,
                        }),
                        !!errors[k],
                        '∞'
                      )}
                    </>
                  )}
                </Box>
              </Box>
            )
          })}
        </Box>
      </Box>
      <Box
        role="status"
        sx={{
          px: 1.5,
          py: 1,
          borderTop: hairline,
          fontSize: 12.5,
          ...numSx,
          color: errors.total || wrongStat ? 'error.main' : 'text.secondary',
        }}
      >
        {errors.total ??
          (wrongStat
            ? t('teamOpt.kqm.custom.statError', {
                defaultValue: '{{stat}}: {{error}}',
                stat: mainStatCaption(wrongStat, t),
                error: errors[wrongStat],
              })
            : rolls !== undefined && !errors.rolls
              ? t('teamOpt.kqm.custom.summary', {
                  defaultValue:
                    '{{set}} of {{rolls}} wanted rolls set · {{free}} placed by KQM',
                  set,
                  rolls,
                  free: Math.max(0, rolls - set),
                })
              : t(
                  'teamOpt.kqm.custom.fixRolls',
                  'Fix the wanted rolls to keep these settings'
                ))}
      </Box>
    </>
  )
}
