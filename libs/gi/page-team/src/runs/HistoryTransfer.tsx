import { downloadJson } from '@genshin-optimizer/common/ui'
import { useDatabase } from '@genshin-optimizer/gi/db-ui'
import { giTokens } from '@genshin-optimizer/gi/theme'
import {
  exportAgentRuns,
  importAgentRuns,
  loadAgentRuns,
  saveAgentRuns,
} from '@genshin-optimizer/gi/ui'
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import FileDownloadIcon from '@mui/icons-material/FileDownload'
import FileUploadIcon from '@mui/icons-material/FileUpload'
import InsertChartOutlinedIcon from '@mui/icons-material/InsertChartOutlined'
import TimelineIcon from '@mui/icons-material/Timeline'
import { Alert, alpha, Box, Button } from '@mui/material'
import { type ChangeEvent, type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { withTeamRecord } from '../agent/runHistory'
import { transferBtnSx } from '../TeamOptimize/RotationTransfer'
import { clearRunCache } from '../TeamOptimize/runCache/runCache'
import { tokens } from '../TeamOptimize/ui'
import {
  downloadHtml,
  englishNames,
  type ReportKind,
  renderReport,
} from './report/siteReport'

const groupSx = {
  display: 'inline-flex',
  alignItems: 'center',
  height: 30,
  borderRadius: tokens.radius.control,
  border: `1px solid ${tokens.hairlineStrong}`,
  bgcolor: alpha(giTokens.parchment, 0.02),
  overflow: 'hidden',
} as const

const divider = (
  <Box
    aria-hidden
    sx={{ width: '1px', height: 16, bgcolor: tokens.hairlineStrong }}
  />
)

function GroupButton({
  icon,
  onClick,
  children,
  title,
}: {
  icon: ReactNode
  onClick: () => void
  children: ReactNode
  title?: string
}) {
  return (
    <Button
      size="small"
      variant="text"
      color="inherit"
      startIcon={icon}
      onClick={onClick}
      title={title}
      sx={transferBtnSx}
    >
      {children}
    </Button>
  )
}

/**
 * The Run history as a JSON file: exported whole (every database's runs and comparisons), and
 * imported back here or in another browser, adding only what is not kept yet. And Team optimize's
 * cache emptied (its results, build library and solves; the Run history stays).
 */
export function HistoryTransfer() {
  const { t, i18n } = useTranslation('page_team')
  const database = useDatabase()
  const input = useRef<HTMLInputElement>(null)
  const [outcome, setOutcome] = useState<{
    severity: 'success' | 'info' | 'error'
    text: string
  }>()

  // (with what the shown database's teams know of their older runs, as the sheets read them)
  const exportFile = () => {
    const stored = loadAgentRuns()
    downloadJson(
      `stellar-run-history-${new Date().toISOString().slice(0, 10)}.json`,
      exportAgentRuns({
        ...stored,
        runs: stored.runs.map((run) => withTeamRecord(database, run)),
      })
    )
  }

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // (the same file can be chosen again)
    event.target.value = ''
    if (!file) return
    try {
      const { stored, added, addedComparisons } = importAgentRuns(
        loadAgentRuns(),
        await file.text()
      )
      if (!added && !addedComparisons) {
        setOutcome({
          severity: 'info',
          text: t(
            'runs.importNothing',
            'Nothing new: every run and comparison in the file is already here.'
          ),
        })
        return
      }
      saveAgentRuns(stored)
      setOutcome({
        severity: 'success',
        text: t('runs.imported', {
          defaultValue:
            'Imported: {{runs}} runs and {{comparisons}} comparisons added.',
          runs: added,
          comparisons: addedComparisons,
        }),
      })
    } catch (error) {
      setOutcome({
        severity: 'error',
        text: t('runs.importFailed', {
          defaultValue: 'Could not import {{file}}: {{reason}}.',
          file: file.name,
          reason: error instanceof Error ? error.message : String(error),
        }),
      })
    }
  }

  const clearCache = async () => {
    if (
      !window.confirm(
        t(
          'runs.clearCacheConfirm',
          'Clear the optimizer cache? Runs asked again search again from your own gear. The Run history stays.'
        )
      )
    )
      return
    await clearRunCache()
    setOutcome({
      severity: 'success',
      text: t(
        'runs.cacheCleared',
        'Optimizer cache cleared: results, earlier builds and solves.'
      ),
    })
  }

  const report = async (kind: ReportKind) => {
    try {
      const html = await renderReport(
        kind,
        loadAgentRuns(),
        database,
        await englishNames(i18n)
      )
      downloadHtml(
        `thesheetman-${kind === 'team' ? 'team-dps' : 'pull-priority'}-${new Date().toISOString().slice(0, 10)}.html`,
        html
      )
    } catch (error) {
      setOutcome({
        severity: 'error',
        text: t('runs.reportFailed', {
          defaultValue: 'Could not make the report: {{reason}}.',
          reason: error instanceof Error ? error.message : String(error),
        }),
      })
    }
  }

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 1,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          gap: 1,
        }}
      >
        <Box sx={groupSx}>
          <GroupButton
            icon={<InsertChartOutlinedIcon />}
            onClick={() => void report('team')}
            title={t(
              'runs.teamReportTip',
              'A TheSheetMan page of every team measured: the best team for each number of pulls, a ranking, and a sheet per team'
            )}
          >
            {t('runs.teamReport', 'Team DPS sheet')}
          </GroupButton>
          {divider}
          <GroupButton
            icon={<TimelineIcon />}
            onClick={() => void report('pulls')}
            title={t(
              'runs.pullReportTip',
              'A TheSheetMan page of the Investment comparisons: for each character, which copies to pull first'
            )}
          >
            {t('runs.pullReport', 'Pull priority sheet')}
          </GroupButton>
        </Box>
        <Box sx={groupSx}>
          <GroupButton icon={<FileUploadIcon />} onClick={exportFile}>
            {t('runs.export', 'Export JSON')}
          </GroupButton>
          {divider}
          <GroupButton
            icon={<FileDownloadIcon />}
            onClick={() => input.current?.click()}
          >
            {t('runs.import', 'Import JSON')}
          </GroupButton>
          {divider}
          <GroupButton
            icon={<DeleteSweepIcon />}
            onClick={() => void clearCache()}
          >
            {t('runs.clearCache', 'Clear optimizer cache')}
          </GroupButton>
          <input
            ref={input}
            type="file"
            accept="application/json,.json"
            hidden
            data-testid="run-history-file"
            onChange={importFile}
          />
        </Box>
      </Box>
      {outcome && (
        <Alert
          severity={outcome.severity}
          onClose={() => setOutcome(undefined)}
          sx={{ py: 0 }}
        >
          {outcome.text}
        </Alert>
      )}
    </Box>
  )
}
