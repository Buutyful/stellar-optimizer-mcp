import type { ArtifactSetKey } from '@genshin-optimizer/gi/consts'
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
import TuneIcon from '@mui/icons-material/Tune'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BuildTcContext, type SetBuildTcAction } from '../BuildTcContext'
import { ArtifactSetsEditor } from '../CharacterDisplay/Tabs/TabTheorycraft/ArtifactMainStatAndSetEditor/ArtifactSetsEditor'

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
  const { gender } = useDBMeta()
  const [selected, setSelected] = useState<string>()
  const member = members.find(({ teamCharId }) => teamCharId === selected)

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
        onClose={() => setSelected(undefined)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="direct-stats-title"
      >
        <DialogTitle id="direct-stats-title">
          {t('teamOpt.directStats.title', 'Enter character stats')}
        </DialogTitle>
        {member && (
          <>
            {members.length > 1 && (
              <Box sx={{ px: 3, pb: 1 }}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label={t('teamOpt.directStats.character', 'Character')}
                  value={member.teamCharId}
                  onChange={(e) => setSelected(e.target.value)}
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
              </Box>
            )}
            <DirectStatsForm
              key={member.teamCharId}
              teamId={teamId}
              member={member}
              onClose={() => setSelected(undefined)}
            />
          </>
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
  onClose,
}: {
  teamId: string
  member: TeamOptMember
  onClose: () => void
}) {
  const { t } = useTranslation('page_team')
  const database = useDatabase()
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
    build.artifact.sets = Object.fromEntries(
      Object.entries(setNum ?? {}).flatMap<[ArtifactSetKey, 1 | 2 | 4]>(
        ([key, count]) => {
          if (count >= 2) return [[key, count >= 4 ? 4 : 2]]
          return key.startsWith('PrayersFor') ? [[key, 1]] : []
        }
      )
    )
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

  const elementKey = `${getCharEle(characterKey)}_dmg_` as const
  const primary = [...directStatKeys.slice(0, 7), elementKey]
  const field = (key: DirectStatKey) => (
    <TextField
      key={key}
      value={text[key] ?? ''}
      onChange={(e) => {
        setText((current) => ({ ...current, [key]: e.target.value }))
        setError(false)
      }}
      label={statName(key)}
      size="small"
      fullWidth
      error={!!text[key]?.trim() && !Number.isFinite(numberFormat(text[key]!))}
      inputProps={{ inputMode: 'decimal' }}
    />
  )
  const fieldGrid = {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: 1.5,
  }

  return (
    <BuildTcContext.Provider value={{ buildTc: draft, setBuildTc }}>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t(
              'teamOpt.directStats.hint',
              'Enter the totals from your character sheet with the character alone and temporary buffs off. Use 72.5 for 72.5%. Leave a field blank to use its unbuffed value without artifacts.'
            )}
          </Typography>
          <Box sx={fieldGrid}>{primary.map(field)}</Box>
          <Box component="details">
            <Typography
              component="summary"
              variant="body2"
              sx={{ cursor: 'pointer' }}
            >
              {t('teamOpt.directStats.more', 'More stats')}
            </Typography>
            <Box sx={{ ...fieldGrid, mt: 1.5 }}>
              {directStatKeys
                .filter((key) => !primary.includes(key))
                .map(field)}
            </Box>
          </Box>
          <Stack spacing={1.25}>
            <Typography variant="subtitle2">
              {t('teamOpt.directStats.effects', 'Weapon and set effects')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t(
                'teamOpt.directStats.effectsHint',
                'Choose the weapon and sets from that sheet. Their conditional effects still apply during the rotation.'
              )}
            </Typography>
            <WeaponSelectionModal
              show={weaponOpen}
              onHide={() => setWeaponOpen(false)}
              onSelect={(key) => setWeapon({ key })}
              ascension={draft.weapon.ascension}
              weaponTypeFilter={getCharWeaponType(characterKey)}
            />
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button variant="outlined" onClick={() => setWeaponOpen(true)}>
                <WeaponName weaponKey={draft.weapon.key} />
              </Button>
              {weaponHasRefinement(draft.weapon.key) && (
                <RefinementDropdown
                  refinement={draft.weapon.refinement}
                  setRefinement={(refinement) => setWeapon({ refinement })}
                />
              )}
            </Box>
            <WeaponLevelSelect
              level={draft.weapon.level}
              ascension={draft.weapon.ascension}
              setBoth={setWeapon}
              useLow={!weaponHasRefinement(draft.weapon.key)}
            />
            <ArtifactSetsEditor hideEffects />
          </Stack>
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
      <DialogActions sx={{ flexWrap: 'wrap', px: 3, pb: 2 }}>
        {existing && isTc && (
          <Button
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
          disabled={!entries.length || invalid}
          onClick={submit}
        >
          {t('teamOpt.directStats.use', 'Use these stats')}
        </Button>
      </DialogActions>
    </BuildTcContext.Provider>
  )
}
