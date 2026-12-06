import { disposeTeamOptWorkerPool } from '@genshin-optimizer/engine/optimizers/team'

/**
 * The engine's version, as the page was served it (apps/frontend/vite-plugin-engine-version.mts):
 * what the run cache keeps its entries under. Undefined without one (tests, another build): then
 * nothing is cached.
 */
const META = 'meta[name="go-engine-version"]'

let version: string | undefined | null = null

export function engineVersion(): string | undefined {
  if (version === null)
    version =
      (typeof document !== 'undefined' &&
        document.querySelector<HTMLMetaElement>(META)?.content) ||
      undefined
  return version
}

/** Tests: the version the page has (undefined: none; null: read the page's again) */
export function setEngineVersion(next: string | undefined | null) {
  version = next
}

type Hot = {
  on: (event: string, listener: (data: { version: string }) => void) => void
}

// (development: an engine file was changed while the page is open. The worker kept warm between
// runs still has the engine it was started with, and its results would be kept under the new
// version: the next run starts a new one.)
// @ts-expect-error TS1470: the app's bundler loads this library as a module.
const hot = (import.meta as { hot?: Hot }).hot
hot?.on('go:engine-version', (data) => {
  version = data.version
  disposeTeamOptWorkerPool()
})
