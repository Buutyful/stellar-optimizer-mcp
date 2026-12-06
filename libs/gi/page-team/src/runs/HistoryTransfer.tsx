import { downloadJson } from '@genshin-optimizer/common/ui'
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
import { Alert, alpha, Box, Button } from '@mui/material'
import { type ChangeEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { transferBtnSx } from '../TeamOptimize/RotationTransfer'
import { clearRunCache } from '../TeamOptimize/runCache/runCache'
import { tokens } from '../TeamOptimize/ui'

/**
 * The Run history as a JSON file: exported whole (every database's runs and comparisons), and
 * imported back here or in another browser, adding only what is not kept yet. And Team optimize's
 * cache emptied (its results, build library and solves; the Run history stays).
 */
export function HistoryTransfer() {
  const { t } = useTranslation('page_team')
  const input = useRef<HTMLInputElement>(null)
  const [outcome, setOutcome] = useState<{
    severity: 'success' | 'info' | 'error'
    text: string
  }>()

  const exportFile = () =>
    downloadJson(
      `stellar-run-history-${new Date().toISOString().slice(0, 10)}.json`,
      exportAgentRuns(loadAgentRuns())
    )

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
          display: 'inline-flex',
          alignItems: 'center',
          height: 30,
          borderRadius: tokens.radius.control,
          border: `1px solid ${tokens.hairlineStrong}`,
          bgcolor: alpha(giTokens.parchment, 0.02),
          overflow: 'hidden',
        }}
      >
        <Button
          size="small"
          variant="text"
          color="inherit"
          startIcon={<FileUploadIcon />}
          onClick={exportFile}
          sx={transferBtnSx}
        >
          {t('runs.export', 'Export JSON')}
        </Button>
        <Box
          aria-hidden
          sx={{ width: '1px', height: 16, bgcolor: tokens.hairlineStrong }}
        />
        <Button
          size="small"
          variant="text"
          color="inherit"
          startIcon={<FileDownloadIcon />}
          onClick={() => input.current?.click()}
          sx={transferBtnSx}
        >
          {t('runs.import', 'Import JSON')}
        </Button>
        <Box
          aria-hidden
          sx={{ width: '1px', height: 16, bgcolor: tokens.hairlineStrong }}
        />
        <Button
          size="small"
          variant="text"
          color="inherit"
          startIcon={<DeleteSweepIcon />}
          onClick={() => void clearCache()}
          sx={transferBtnSx}
        >
          {t('runs.clearCache', 'Clear optimizer cache')}
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          data-testid="run-history-file"
          onChange={importFile}
        />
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
