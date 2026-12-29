import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { failureAdvice } from './failureText'
import { runFailureOf } from './runFailure'

const PANE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Claude/18.35363.2 Chrome/156.0.8078.129 Safari/537.36'
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'
const t = ((_key: string, text: string) => text) as TFunction
const adviceOn = (message: string) =>
  failureAdvice(runFailureOf(new Error(message)), t)
const LOAD_ERROR = 'Could not load optimizer worker — try refreshing the page'

afterEach(() => vi.unstubAllGlobals())

describe('a Team optimize run whose workers did not load', () => {
  it("says so in the Claude app's browser pane, where a reload does not help", () => {
    vi.stubGlobal('navigator', { userAgent: PANE })
    expect(adviceOn(LOAD_ERROR)).toMatch(/Claude app's browser pane/)
    expect(adviceOn(LOAD_ERROR)).not.toMatch(/reload/i)
    expect(adviceOn('Worker Error: out of memory')).not.toMatch(/Claude/)
  })

  it('asks for a reload in a regular browser', () => {
    vi.stubGlobal('navigator', { userAgent: CHROME })
    expect(adviceOn(LOAD_ERROR)).toMatch(/Reload the page/)
  })
})
