import { afterEach, describe, expect, it, vi } from 'vitest'
import { runErrorMessage } from './runErrorMessage'

const LOAD_ERROR = 'Could not load optimizer worker — try refreshing the page'
const PANE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Claude/18.35363.2 Chrome/156.0.8078.129 Safari/537.36'
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'

afterEach(() => vi.unstubAllGlobals())

describe('a Team optimize run error as the page shows it', () => {
  it("says why the solver's workers did not load in the Claude app's browser pane", () => {
    vi.stubGlobal('navigator', { userAgent: PANE })
    expect(runErrorMessage(LOAD_ERROR)).toMatch(/Claude app's browser pane/)
    expect(runErrorMessage(LOAD_ERROR)).not.toMatch(/refresh/)
  })

  it('leaves the message as it is in a regular browser, and other errors everywhere', () => {
    vi.stubGlobal('navigator', { userAgent: CHROME })
    expect(runErrorMessage(LOAD_ERROR)).toBe(LOAD_ERROR)
    vi.stubGlobal('navigator', { userAgent: PANE })
    expect(runErrorMessage('Worker Error: out of memory')).toBe(
      'Worker Error: out of memory'
    )
  })
})
