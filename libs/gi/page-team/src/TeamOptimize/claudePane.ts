/** A tab in the Claude desktop app's browser pane */
export const inClaudePane = () =>
  /\bClaude\/\d/.test(globalThis.navigator?.userAgent ?? '')

/**
 * What to do when Team optimize's workers don't load there. The pane fails every worker that a
 * worker loads from a URL, with no reason (a blob one loads), and Team optimize's worker starts the
 * solver's workers so: reloading the page does not help.
 */
export const CLAUDE_PANE_ADVICE =
  "Team optimize cannot run in the Claude app's browser pane: it blocks the workers that Team optimize starts from its own worker. Open the site in Chrome, Edge or Firefox."
