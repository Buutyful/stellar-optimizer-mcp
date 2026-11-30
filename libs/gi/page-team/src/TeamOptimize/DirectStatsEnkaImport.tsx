import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import {
  enkaErrorMessage,
  fetchEnkaShowcase,
  readEnkaUid,
} from '@genshin-optimizer/gi/ui'
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import {
  Box,
  Button,
  CircularProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { type EnkaStatDraft, enkaStatDraft } from './directStatsEnka'
import { insetSx } from './ui'

export function DirectStatsEnkaImport({
  children,
  characterKey,
  onImport,
}: {
  children: ReactNode
  characterKey: CharacterKey
  onImport: (draft: EnkaStatDraft) => void
}) {
  const { t } = useTranslation('page_team')
  const { t: tUi } = useTranslation('ui')
  const [open, setOpen] = useState(false)
  const [uid, setUid] = useState(readEnkaUid)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [imported, setImported] = useState<'complete' | 'incomplete'>()
  const trigger = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])

  const load = async (event: FormEvent) => {
    event.preventDefault()
    if (loading) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    const fetched = await fetchEnkaShowcase(uid, controller.signal)
    if (controller.signal.aborted) return
    setLoading(false)
    if ('error' in fetched) {
      setError(enkaErrorMessage(tUi, fetched.error))
      return
    }
    const draft = enkaStatDraft(fetched.showcase, characterKey)
    if ('error' in draft) {
      setError(
        {
          missingCharacter: t(
            'teamOpt.directStats.enka.missingCharacter',
            'This character is missing from that showcase. Add the character in-game and enable Show Character Details.'
          ),
          missingStats: t(
            'teamOpt.directStats.enka.missingStats',
            'The showcase is missing this character’s stat totals. Try again after updating the showcase.'
          ),
          missingWeapon: t(
            'teamOpt.directStats.enka.missingWeapon',
            'The showcase weapon could not be read. You can still enter the build manually.'
          ),
        }[draft.error]
      )
      return
    }
    onImport(draft)
    setImported(draft.incompleteSets ? 'incomplete' : 'complete')
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <Box sx={{ ...insetSx, p: { xs: 1.5, sm: 2 } }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        alignItems={{ xs: 'stretch', sm: 'center' }}
        justifyContent="space-between"
        spacing={1.5}
      >
        {children}
        <Button
          ref={trigger}
          size="small"
          variant="outlined"
          sx={{
            flexShrink: 0,
            alignSelf: { xs: 'flex-start', sm: 'center' },
            minHeight: 36,
          }}
          startIcon={<DownloadRoundedIcon />}
          endIcon={
            <ExpandMoreRoundedIcon
              sx={{ rotate: open ? '180deg' : undefined }}
            />
          }
          aria-expanded={open}
          aria-controls="direct-stats-enka"
          onClick={() => {
            if (open && loading) {
              request.current?.abort()
              setLoading(false)
            }
            setOpen(!open)
          }}
        >
          {t('teamOpt.directStats.enka.open', 'Import from Enka')}
        </Button>
      </Stack>
      <Box id="direct-stats-enka" hidden={!open} sx={{ mt: 1.25 }}>
        <Stack
          component="form"
          onSubmit={load}
          spacing={1.25}
          sx={{ ...insetSx, p: 1.5 }}
        >
          <Typography variant="body2" color="text.secondary">
            {t(
              'teamOpt.directStats.enka.hint',
              'Add this character to your in-game Character Showcase and turn on Show Character Details.'
            )}
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField
              label={t('teamOpt.directStats.enka.uid', 'Genshin UID')}
              value={uid}
              onChange={(event) => {
                setUid(event.target.value)
                setError('')
              }}
              fullWidth
              size="small"
              inputProps={{
                inputMode: 'numeric',
                'aria-describedby': error
                  ? 'direct-stats-enka-error'
                  : undefined,
              }}
              error={!!error}
              disabled={loading}
            />
            <Button
              type="submit"
              variant="outlined"
              color="inherit"
              disabled={loading || !uid.trim()}
              startIcon={
                loading ? (
                  <CircularProgress size={14} color="inherit" />
                ) : undefined
              }
              sx={{ whiteSpace: 'nowrap' }}
            >
              {loading
                ? t('teamOpt.directStats.enka.loading', 'Loading…')
                : t('teamOpt.directStats.enka.load', 'Load character')}
            </Button>
          </Stack>
          {error && (
            <Typography
              id="direct-stats-enka-error"
              variant="body2"
              color="error"
              role="alert"
            >
              {error}
            </Typography>
          )}
        </Stack>
      </Box>
      {imported && (
        <Typography
          role="status"
          variant="body2"
          color={imported === 'incomplete' ? 'warning.main' : 'success.main'}
          sx={{ mt: 1 }}
        >
          {imported === 'incomplete'
            ? t(
                'teamOpt.directStats.enka.incompleteSets',
                'Stats loaded. Check the artifact sets before applying this build.'
              )
            : t(
                'teamOpt.directStats.enka.loaded',
                'Showcase loaded. Review the stats and gear below.'
              )}
        </Typography>
      )}
    </Box>
  )
}
