import { weaponAsset } from '@genshin-optimizer/gi/assets'
import {
  type BuildTc,
  type DirectStatKey,
  type DirectStats,
  directStatKeys,
  initCharTC,
} from '@genshin-optimizer/gi/db'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import {
  getCharEle,
  getCharWeaponType,
  weaponHasRefinement,
} from '@genshin-optimizer/gi/stats'
import { StatIcon } from '@genshin-optimizer/gi/svgicons'
import { giCtaSx } from '@genshin-optimizer/gi/theme'
import {
  CharacterName,
  calibrateDirectStats,
  RefinementDropdown,
  statName,
  type TeamOptMember,
  WeaponLevelSelect,
  WeaponName,
  WeaponSelectionModal,
} from '@genshin-optimizer/gi/ui'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded'
import TuneIcon from '@mui/icons-material/Tune'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BuildTcContext, type SetBuildTcAction } from '../BuildTcContext'
import { ArtifactSetsEditor } from '../CharacterDisplay/Tabs/TabTheorycraft/ArtifactMainStatAndSetEditor/ArtifactSetsEditor'
import { DirectStatsEnkaImport } from './DirectStatsEnkaImport'
import { directStatsSets, type EnkaStatDraft } from './directStatsEnka'
import { MemberAvatar } from './MemberAvatar'
import { hairline, insetSx, numSx, type } from './ui'

export function DirectStatsButton({
  teamId,
  members,
  disabled,
}: {
  teamId: string
  members: readonly TeamOptMember[]
  disabled?: boolean
}) {
  const { t } = useTranslation('page_team')
  const theme = useTheme()
  const phone = useMediaQuery(theme.breakpoints.down('sm'))
  const [selected, setSelected] = useState<string>()
  const member = members.find(({ teamCharId }) => teamCharId === selected)
  const close = () => setSelected(undefined)

  return (
    <>
      <Button
        variant="outlined"
        color="inherit"
        size="small"
        startIcon={<TuneIcon />}
        onClick={() => setSelected(members[0]?.teamCharId)}
        disabled={disabled}
      >
        {t('teamOpt.directStats.title', 'Enter character stats')}
      </Button>
      <Dialog
        open={!!member}
        onClose={close}
        fullWidth
        fullScreen={phone}
        maxWidth="md"
        aria-labelledby="direct-stats-title"
        PaperProps={{ sx: { borderRadius: { xs: 0, sm: 3 } } }}
      >
        <DialogTitle
          id="direct-stats-title"
          sx={{
            fontSize: { xs: 21, sm: 23 },
            fontWeight: 650,
            letterSpacing: '-0.018em',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            borderBottom: hairline,
            px: { xs: 2, sm: 3 },
            py: { xs: 1.25, sm: 1.5 },
          }}
        >
          {t('teamOpt.directStats.title', 'Enter character stats')}
          <IconButton
            onClick={close}
            aria-label={t('teamOpt.directStats.close', 'Close')}
          >
            <CloseRoundedIcon />
          </IconButton>
        </DialogTitle>
        {member && (
          <DirectStatsForm
            key={member.teamCharId}
            teamId={teamId}
            member={member}
            members={members}
            onSelect={setSelected}
            onClose={close}
          />
        )}
      </Dialog>
    </>
  )
}

const numberFormat = (s: string) =>
  Number(
    s
      .trim()
      .replace(/,(?=\d{3}(?:\D|$))/g, '')
      .replace(',', '.')
      .replace(/%$/, '')
  )

function DirectStatsForm({
  teamId,
  member,
  members,
  onSelect,
  onClose,
}: {
  teamId: string
  member: TeamOptMember
  members: readonly TeamOptMember[]
  onSelect: (id: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
  const { gender } = useDBMeta()
  const { characterKey, teamCharId, loadoutDatum, isTc } = member
  const saved = database.buildTcs.get(loadoutDatum.buildTcId)
  const existing = saved?.directStats ? saved : undefined
  const [draft, setDraft] = useState(() => {
    const source = isTc ? saved : existing
    if (source) return structuredClone(source)
    const { key, level, ascension, refinement } =
      database.teams.getLoadoutWeapon(loadoutDatum)
    const build = initCharTC(characterKey, key)
    build.weapon = { key, level, ascension, refinement }
    const { setNum } = database.teams.getLoadoutArtifactData(loadoutDatum)
    build.artifact.sets = directStatsSets(setNum ?? {})
    return build
  })
  const [text, setText] = useState<Partial<Record<DirectStatKey, string>>>(() =>
    Object.fromEntries(
      Object.entries(existing?.directStats?.totals ?? {}).map(
        ([key, value]) => [key, String(value)]
      )
    )
  )
  const [weaponOpen, setWeaponOpen] = useState(false)
  const [error, setError] = useState(false)
  const setBuildTc = (action: SetBuildTcAction) =>
    setDraft((current) => {
      const copy = structuredClone(current)
      return typeof action === 'function'
        ? { ...copy, ...action(copy) }
        : { ...copy, ...action }
    })
  const setWeapon = (fields: Partial<BuildTc['weapon']>) =>
    setBuildTc((value) => {
      value.weapon = { ...value.weapon, ...fields }
    })

  const entries = Object.entries(text).filter(([, raw]) => raw.trim())
  const invalid = entries.some(([, raw]) => !Number.isFinite(numberFormat(raw)))
  const submit = () => {
    const totals: DirectStats['totals'] = Object.fromEntries(
      entries.map(([key, raw]) => [key, numberFormat(raw)])
    )
    const build = database.buildTcs.validate({
      ...draft,
      name: existing?.name || t('teamOpt.directStats.build', 'Direct stats'),
      srcTeamCharId: teamCharId,
      character: draft.character ?? database.chars.get(characterKey),
    })
    const directStats = build && calibrateDirectStats(database, build, totals)
    if (!build || !directStats) {
      setError(true)
      return
    }
    const id = existing
      ? database.buildTcs.set(loadoutDatum.buildTcId, {
          ...build,
          directStats,
        }) && loadoutDatum.buildTcId
      : database.buildTcs.new({ ...build, directStats })
    if (!id) {
      setError(true)
      return
    }
    database.teams.setLoadoutDatum(teamId, teamCharId, {
      buildType: 'tc',
      buildTcId: id,
    })
    onClose()
  }

  const importStats = ({ totals, character, weapon, sets }: EnkaStatDraft) => {
    setText(
      Object.fromEntries(
        Object.entries(totals).map(([key, value]) => [
          key,
          String(Number(value.toFixed(2))),
        ])
      )
    )
    setDraft((current) => ({
      ...current,
      character,
      weapon,
      artifact: { ...current.artifact, sets },
    }))
    setError(false)
  }
  const character = draft.character ?? database.chars.get(characterKey)
  const elementKey = `${getCharEle(characterKey)}_dmg_` as const
  const primary = [...directStatKeys.slice(0, 7), elementKey]
  const field = (key: DirectStatKey) => {
    const id = `direct-stat-${key}`
    return (
      <Box key={key} sx={{ minWidth: 0 }}>
        <Typography
          component="label"
          htmlFor={id}
          sx={{
            ...type.label,
            fontWeight: 550,
            display: 'flex',
            alignItems: 'center',
            gap: 0.55,
            minHeight: 22,
            mb: 0.5,
          }}
        >
          <StatIcon
            statKey={key}
            iconProps={{ sx: { fontSize: 15, color: 'text.secondary' } }}
          />
          {statName(key)}
        </Typography>
        <TextField
          id={id}
          value={text[key] ?? ''}
          onChange={(e) => {
            setText((current) => ({ ...current, [key]: e.target.value }))
            setError(false)
          }}
          size="small"
          fullWidth
          error={
            !!text[key]?.trim() && !Number.isFinite(numberFormat(text[key]!))
          }
          inputProps={{ inputMode: 'decimal' }}
          InputProps={{
            endAdornment: key.endsWith('_') ? (
              <InputAdornment position="end" aria-hidden>
                %
              </InputAdornment>
            ) : undefined,
          }}
          sx={{
            '& .MuiOutlinedInput-root': { bgcolor: 'background.default' },
            '& input': { ...numSx, fontSize: 16, fontWeight: 550 },
          }}
        />
      </Box>
    )
  }
  const fieldGrid = {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    columnGap: 1.5,
    rowGap: 1.2,
  }

  return (
    <BuildTcContext.Provider value={{ buildTc: draft, setBuildTc }}>
      <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
        <Stack spacing={2}>
          <DirectStatsEnkaImport
            characterKey={characterKey}
            onImport={importStats}
          >
            <Stack
              direction="row"
              alignItems="center"
              spacing={1.25}
              sx={{ minWidth: 0 }}
            >
              <MemberAvatar characterKey={characterKey} size={42} />
              <Box sx={{ minWidth: 0 }}>
                {members.length > 1 ? (
                  <TextField
                    select
                    variant="standard"
                    value={teamCharId}
                    onChange={(event) => onSelect(event.target.value)}
                    SelectProps={{
                      inputProps: {
                        'aria-label': t(
                          'teamOpt.directStats.character',
                          'Character'
                        ),
                      },
                    }}
                    InputProps={{ disableUnderline: true }}
                    sx={{
                      display: 'block',
                      '& .MuiSelect-select': {
                        py: 0,
                        fontSize: 16,
                        fontWeight: 650,
                      },
                    }}
                  >
                    {members.map(({ characterKey, teamCharId }) => (
                      <MenuItem key={teamCharId} value={teamCharId}>
                        <CharacterName
                          characterKey={characterKey}
                          gender={gender}
                        />
                      </MenuItem>
                    ))}
                  </TextField>
                ) : (
                  <Typography sx={type.section}>
                    <CharacterName
                      characterKey={characterKey}
                      gender={gender}
                    />
                  </Typography>
                )}
                {character && (
                  <Typography sx={{ ...type.label, ...numSx, mt: 0.25 }}>
                    {t(
                      'teamOpt.directStats.characterLevel',
                      'Lv. {{level}} · C{{constellation}} · Talents {{auto}}/{{skill}}/{{burst}}',
                      {
                        level: character.level,
                        constellation: character.constellation,
                        ...character.talent,
                      }
                    )}
                  </Typography>
                )}
              </Box>
            </Stack>
          </DirectStatsEnkaImport>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: '1fr',
                sm: 'minmax(0, 1.35fr) minmax(0, 1fr)',
              },
              alignItems: 'start',
              gap: { xs: 2, sm: 2.5 },
            }}
          >
            <Stack
              component="section"
              aria-labelledby="direct-stats-sheet"
              spacing={1.5}
            >
              <Box>
                <Typography
                  component="h3"
                  id="direct-stats-sheet"
                  sx={type.section}
                >
                  {t('teamOpt.directStats.sheet', 'Character sheet')}
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 0.5 }}
                >
                  {t(
                    'teamOpt.directStats.hint',
                    'Use your character sheet totals with temporary buffs off. Blank fields use the unbuffed value without artifacts.'
                  )}
                </Typography>
              </Box>
              <Box sx={fieldGrid}>{primary.map(field)}</Box>
              <Box
                component="details"
                sx={{
                  borderTop: hairline,
                  pt: 1.25,
                  '& .direct-stats-chevron': { transition: 'rotate .15s' },
                  '&[open] .direct-stats-chevron': { rotate: '180deg' },
                }}
              >
                <Typography
                  component="summary"
                  sx={{
                    ...type.label,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    width: 'fit-content',
                    cursor: 'pointer',
                    py: 0.5,
                    listStyle: 'none',
                    '&::-webkit-details-marker': { display: 'none' },
                  }}
                >
                  <ExpandMoreRoundedIcon
                    className="direct-stats-chevron"
                    fontSize="small"
                  />
                  {t('teamOpt.directStats.more', 'More stats')}
                </Typography>
                <Box sx={{ ...fieldGrid, mt: 1 }}>
                  {directStatKeys
                    .filter((key) => !primary.includes(key))
                    .map(field)}
                </Box>
              </Box>
            </Stack>
            <Stack
              component="section"
              aria-labelledby="direct-stats-gear"
              spacing={1.5}
              sx={{ ...insetSx, p: { xs: 1.5, sm: 2 } }}
            >
              <Box>
                <Typography
                  component="h3"
                  id="direct-stats-gear"
                  sx={type.section}
                >
                  {t('teamOpt.directStats.equipment', 'Equipment')}
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 0.5 }}
                >
                  {t(
                    'teamOpt.directStats.effectsHint',
                    'Weapon and set effects still apply during the rotation.'
                  )}
                </Typography>
              </Box>
              <WeaponSelectionModal
                show={weaponOpen}
                onHide={() => setWeaponOpen(false)}
                onSelect={(key) => setWeapon({ key })}
                ascension={draft.weapon.ascension}
                weaponTypeFilter={getCharWeaponType(characterKey)}
              />
              <Stack spacing={1}>
                <Typography component="h4" sx={type.title}>
                  {t('teamOpt.directStats.weapon', 'Weapon')}
                </Typography>
                <Button
                  variant="outlined"
                  color="inherit"
                  onClick={() => setWeaponOpen(true)}
                  endIcon={<SwapHorizRoundedIcon />}
                  sx={{
                    textAlign: 'left',
                    gap: 1,
                    justifyContent: 'flex-start',
                    borderColor: 'divider',
                    px: 1,
                    '& .MuiButton-endIcon': {
                      ml: 'auto',
                      mr: 0,
                      color: 'text.secondary',
                    },
                  }}
                >
                  <Box
                    component="img"
                    src={weaponAsset(
                      draft.weapon.key,
                      draft.weapon.ascension >= 2
                    )}
                    alt=""
                    sx={{
                      width: 32,
                      height: 32,
                      objectFit: 'contain',
                      flexShrink: 0,
                    }}
                  />
                  <WeaponName weaponKey={draft.weapon.key} />
                </Button>
                <Stack
                  direction="row"
                  spacing={0.5}
                  flexWrap="wrap"
                  useFlexGap
                  alignItems="stretch"
                >
                  <Box sx={{ flex: '1 1 178px' }}>
                    <WeaponLevelSelect
                      level={draft.weapon.level}
                      ascension={draft.weapon.ascension}
                      setBoth={setWeapon}
                      useLow={!weaponHasRefinement(draft.weapon.key)}
                    />
                  </Box>
                  {weaponHasRefinement(draft.weapon.key) && (
                    <RefinementDropdown
                      refinement={draft.weapon.refinement}
                      setRefinement={(refinement) => setWeapon({ refinement })}
                    />
                  )}
                </Stack>
              </Stack>
              <Stack spacing={1} sx={{ borderTop: hairline, pt: 1.5 }}>
                <Typography component="h4" sx={type.title}>
                  {t('teamOpt.directStats.sets', 'Artifact sets')}
                </Typography>
                <ArtifactSetsEditor hideEffects />
              </Stack>
            </Stack>
          </Box>
          {error && (
            <Alert severity="error">
              {t(
                'teamOpt.directStats.error',
                'Could not match these totals. Check the entered numbers and weapon settings.'
              )}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions
        sx={{
          borderTop: hairline,
          flexWrap: 'wrap',
          gap: 0.75,
          px: { xs: 2, sm: 3 },
          pt: 1.25,
          pb: { xs: 'max(10px, env(safe-area-inset-bottom))', sm: 1.25 },
          '& > :not(style) ~ :not(style)': { ml: 0 },
        }}
      >
        {existing && isTc && (
          <Button
            size="small"
            sx={{ mr: 'auto' }}
            onClick={() => {
              database.teams.setLoadoutDatum(teamId, teamCharId, {
                buildType: 'equipped',
              })
              onClose()
            }}
          >
            {t('teamOpt.directStats.equipped', 'Use equipped build')}
          </Button>
        )}
        <Button color="inherit" onClick={onClose}>
          {t('teamOpt.editor.cancel', 'Cancel')}
        </Button>
        <Button
          variant="contained"
          sx={giCtaSx}
          disabled={!entries.length || invalid}
          onClick={submit}
        >
          {t('teamOpt.directStats.use', 'Use these stats')}
        </Button>
      </DialogActions>
    </BuildTcContext.Provider>
  )
}
