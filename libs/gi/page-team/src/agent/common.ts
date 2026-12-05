import type { CharacterKey, GenderKey } from '@genshin-optimizer/gi/consts'
import { allCharacterKeys } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import type { i18n } from 'i18next'

/**
 * The commands an AI agent sends through the agent bridge (`tools/agent-mcp`). Each takes the
 * agent's JSON arguments and returns JSON; an `AgentCommandError` is a message for the agent.
 */
export interface AgentContext {
  database: ArtCharDatabase
  gender: GenderKey
  i18n: i18n
  navigate: (path: string) => void
  route: () => string
  /** Makes `database` the tab's active database (after an import) */
  replaceDatabase: (database: ArtCharDatabase) => void
}

export class AgentCommandError extends Error {}

export type Args = Record<string, unknown>
export type Command = (context: AgentContext, args: Args) => unknown

const normalName = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]/g, '')
const keyByName = new Map(allCharacterKeys.map((key) => [normalName(key), key]))
// Rotation-text names that are not the character's key
const ALIASES: Record<string, CharacterKey> = { tsaritsa: 'Anastasya' }

export function resolveCharacter(name: unknown): CharacterKey {
  const wanted = typeof name === 'string' ? normalName(name) : ''
  const exact = keyByName.get(wanted) ?? ALIASES[wanted]
  if (exact) return exact
  const close = wanted
    ? allCharacterKeys.filter((key) => normalName(key).includes(wanted))
    : []
  if (close.length === 1) return close[0]
  throw new AgentCommandError(
    `Unknown character "${String(name)}"${
      close.length ? `: did you mean ${close.slice(0, 6).join(', ')}?` : ''
    }. Use character keys as list_characters returns them.`
  )
}

export function resolveMembers(names: unknown): CharacterKey[] {
  if (!Array.isArray(names) || !names.length || names.length > 4)
    throw new AgentCommandError('members: give 1 to 4 character names')
  const keys = names.map(resolveCharacter)
  const twice = keys.find((key, i) => keys.indexOf(key) !== i)
  if (twice) throw new AgentCommandError(`${twice} is in the team twice`)
  return keys
}

export function optionalText(args: Args, name: string): string | undefined {
  const value = args[name]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string')
    throw new AgentCommandError(`${name}: expected text`)
  return value
}

export function wholeNumber(
  value: unknown,
  name: string,
  min: number,
  max: number
) {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new AgentCommandError(`${name}: a whole number from ${min} to ${max}`)
  return value
}

/** The Claude app's browser pane blocks the workers Team optimize starts (`runErrorMessage`) */
export { inClaudePane } from '../TeamOptimize/runErrorMessage'

export const CLAUDE_PANE_RUN =
  "This tab is in the Claude app's browser pane, which blocks the workers Team optimize starts from its own worker, so a run cannot work there. Ask the user to open the site in their own browser (Chrome, Edge or Firefox) at the same address: a tab there is driven instead of the pane's (a tab another one took over connects again once it is looked at)."

export function teamSummary(database: ArtCharDatabase, teamId: string) {
  const team = database.teams.get(teamId)
  if (!team) return undefined
  return {
    teamId,
    name: team.name,
    members: team.loadoutData.flatMap((datum) => {
      const key = datum && database.teamChars.get(datum.teamCharId)?.key
      return key ? [key] : []
    }),
    lastEdit: team.lastEdit,
  }
}

/** The `teamId` argument, of a team that exists */
export function requireTeam(database: ArtCharDatabase, args: Args): string {
  const teamId = optionalText(args, 'teamId')
  if (!teamId || !database.teams.get(teamId))
    throw new AgentCommandError(
      `No team "${String(args['teamId'])}" (list_teams gives the ids)`
    )
  return teamId
}
