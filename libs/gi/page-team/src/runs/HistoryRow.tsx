import { Fold } from '@genshin-optimizer/common/ui'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useDatabase } from '@genshin-optimizer/gi/db-ui'
import { giTokens } from '@genshin-optimizer/gi/theme'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded'
import { Box, Button, ButtonBase, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import { MemberAvatar } from '../TeamOptimize/MemberAvatar'
import {
  focusSx,
  numSx,
  quickSx,
  rowHoverSx,
  tokens,
  type,
} from '../TeamOptimize/ui'

/** Whole numbers with thousands separators: 207,455 */
export const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })

/** A relative change with one decimal: +19.9%, −56.5% */
export const percentText = (pct: number) =>
  `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`

/** When something was found, in the page's language */
export function dateText(iso: string | undefined, language: string) {
  const date = iso ? new Date(iso) : undefined
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
    : undefined
}

/**
 * One entry of the history: the members' portraits, a title and a meta line, a figure on the right
 * with a line under it; it opens to `children`
 */
export function HistoryRow({
  keys,
  title,
  meta,
  figure,
  unit,
  under,
  underColor = 'text.secondary',
  open,
  onToggle,
  children,
}: {
  keys: CharacterKey[]
  title: ReactNode
  meta: (string | undefined | false)[]
  figure: number
  unit: ReactNode
  under?: ReactNode
  underColor?: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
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
          {keys.map((key, i) => (
            <Box
              key={key}
              sx={{
                ml: i ? -0.75 : 0,
                borderRadius: '50%',
                boxShadow: `0 0 0 2px ${giTokens.panel}`,
                display: 'flex',
              }}
            >
              <MemberAvatar characterKey={key} size={28} />
            </Box>
          ))}
        </Box>
        <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
          <Typography sx={{ ...type.body, fontWeight: 600 }} noWrap>
            {title}
          </Typography>
          <Typography sx={type.label} noWrap>
            {meta.filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Box sx={{ textAlign: 'right', ml: 'auto' }}>
          <Typography sx={type.stat}>
            {whole.format(figure)}
            <Box
              component="span"
              sx={{ fontSize: 12.5, fontWeight: 500, ml: 0.5, opacity: 0.7 }}
            >
              {unit}
            </Box>
          </Typography>
          <Typography sx={{ ...type.label, ...numSx, color: underColor }}>
            {under}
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
      <Fold in={open} unmountOnExit>
        <Box
          sx={{
            px: tokens.pad,
            pb: 1.5,
            display: 'flex',
            flexDirection: 'column',
            gap: 1.25,
          }}
        >
          {children}
        </Box>
      </Fold>
    </>
  )
}

/** A table's column header */
export function ColumnHeader({
  children,
  right,
}: {
  children: ReactNode
  right?: boolean
}) {
  return (
    <Typography
      sx={{ ...type.label, fontSize: 12, textAlign: right ? 'right' : 'left' }}
    >
      {children}
    </Typography>
  )
}

/** The entry's team page, or that it was deleted since */
export function OpenTeam({ teamId }: { teamId: string }) {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  return database.teams.get(teamId) ? (
    <Button
      component={RouterLink}
      to={`/teams/${teamId}/optimize`}
      size="small"
      variant="outlined"
      color="inherit"
      endIcon={<OpenInNewRoundedIcon sx={{ fontSize: '16px !important' }} />}
      sx={{ ml: 'auto', borderColor: giTokens.hairlineStrong }}
    >
      {t('runs.openTeam', 'Open team')}
    </Button>
  ) : (
    <Typography sx={{ ...type.label, ml: 'auto' }}>
      {t('runs.teamGone', 'Team deleted')}
    </Typography>
  )
}
