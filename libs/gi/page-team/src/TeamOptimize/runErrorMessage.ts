/** The solver's message when one of its workers fails to load, giving no reason */
const WORKER_LOAD_ERROR = /could not load (an )?optimizer worker/i

/** A tab in the Claude desktop app's browser pane */
export const inClaudePane = () =>
  /\bClaude\/\d/.test(globalThis.navigator?.userAgent ?? '')

/**
 * A Team optimize run's error as the page shows it. The Claude app's browser pane fails every
 * worker that a worker loads from a URL, with no reason (a blob one loads), and Team optimize's
 * worker starts the solver's workers so: the solver then says to refresh the page, which does not
 * help there.
 */
export function runErrorMessage(message: string) {
  return WORKER_LOAD_ERROR.test(message) && inClaudePane()
    ? "Team optimize cannot run in the Claude app's browser pane: it blocks the workers that Team optimize starts from its own worker. Open the site in Chrome, Edge or Firefox."
    : message
}
