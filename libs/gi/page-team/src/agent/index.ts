import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { RotationTemplate } from '@genshin-optimizer/engine/sim'
import {
  rotationTemplates,
  templatesForTeam,
} from '@genshin-optimizer/engine/sim'
import type {
  ArtifactSlotKey,
  CharacterKey,
  GenderKey,
} from '@genshin-optimizer/gi/consts'
import {
  allArtifactSlotKeys,
  allCharacterKeys,
} from '@genshin-optimizer/gi/consts'
import { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import type {
  TeamLinkJson,
  TeamLinkMemberJson,
  TeamLinkTeamJson,
} from '@genshin-optimizer/gi/ui'
import {
  readTeamLink,
  TEAM_LINK_FORMAT,
  TEAM_LINK_LIMITS,
  TEAM_LINK_VERSION,
} from '@genshin-optimizer/gi/ui'
import type { i18n } from 'i18next'
import { importTeamFromLink } from '../teamLinkApply'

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

type Args = Record<string, unknown>
type Command = (context: AgentContext, args: Args) => unknown

const AGENT_SOURCE = { name: 'AI agent' }
const TEMPLATE_LIMIT = 8

const normalName = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]/g, '')
const keyByName = new Map(allCharacterKeys.map((key) => [normalName(key), key]))
// Rotation-text names that are not the character's key
const ALIASES: Record<string, CharacterKey> = { tsaritsa: 'Anastasya' }

function resolveCharacter(name: unknown): CharacterKey {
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

function resolveMembers(names: unknown): CharacterKey[] {
  if (!Array.isArray(names) || !names.length || names.length > 4)
    throw new AgentCommandError('members: give 1 to 4 character names')
  const keys = names.map(resolveCharacter)
  const twice = keys.find((key, i) => keys.indexOf(key) !== i)
  if (twice) throw new AgentCommandError(`${twice} is in the team twice`)
  return keys
}

function optionalText(args: Args, name: string): string | undefined {
  const value = args[name]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string')
    throw new AgentCommandError(`${name}: expected text`)
  return value
}

const sameTeam = (template: RotationTemplate, keys: CharacterKey[]) =>
  template.members.length === keys.length &&
  template.members.every((member) => keys.includes(member))

function characterSummary(database: ArtCharDatabase, key: CharacterKey) {
  const character = database.chars.get(key)
  if (!character) return undefined
  const weapon = database.weapons.get(character.equippedWeapon)
  const sets: Record<string, number> = {}
  const mainStats: Partial<Record<ArtifactSlotKey, string>> = {}
  let pieces = 0
  for (const slot of allArtifactSlotKeys) {
    const artifact = database.arts.get(character.equippedArtifacts[slot])
    if (!artifact) continue
    pieces++
    sets[artifact.setKey] = (sets[artifact.setKey] ?? 0) + 1
    if (slot === 'sands' || slot === 'goblet' || slot === 'circlet')
      mainStats[slot] = artifact.mainStatKey
  }
  return {
    key,
    level: character.level,
    ascension: character.ascension,
    constellation: character.constellation,
    talent: character.talent,
    weapon: weapon
      ? {
          key: weapon.key,
          level: weapon.level,
          refinement: weapon.refinement,
        }
      : null,
    artifacts: { pieces, sets, mainStats },
  }
}

function teamSummary(database: ArtCharDatabase, teamId: string) {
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

const databaseCounts = (database: ArtCharDatabase) => ({
  slot: database.dbIndex,
  characters: database.chars.keys.length,
  weapons: database.weapons.keys.length,
  artifacts: database.arts.keys.length,
  teams: database.teams.keys.length,
})

const status: Command = ({ database, gender, route }) => ({
  app: 'stellar-optimizer',
  route: route(),
  database: databaseCounts(database),
  gender,
})

/** A GOOD file (a scanner's, or the site's own database export) imported as the upload card does */
const importDatabase: Command = (context, args) => {
  const data = args['data']
  if (
    typeof data !== 'object' ||
    data === null ||
    (data as { format?: unknown }).format !== 'GOOD'
  )
    throw new AgentCommandError('Not a GOOD file (format must be "GOOD")')
  const keepItems = args['keepItemsNotInFile'] === true
  const keepCharacters = args['keepCharactersNotInFile'] !== false
  const { database } = context
  const before = databaseCounts(database)
  const storage = new SandboxStorage()
  storage.copyFrom(database.storage)
  const imported = new ArtCharDatabase(database.dbIndex, storage)
  const result = imported.importGOOD(
    data as Parameters<ArtCharDatabase['importGOOD']>[0],
    keepItems,
    keepCharacters,
    false
  )
  if (!result) throw new AgentCommandError('The file is not a valid GOOD file')
  imported.swapStorage(database)
  context.replaceDatabase(imported)
  imported.toExtraLocalDB()
  if (args['show'] !== false) context.navigate('/characters')
  return {
    before,
    after: databaseCounts(imported),
    keptItemsNotInFile: keepItems,
    keptCharactersNotInFile: keepCharacters,
  }
}

const listCharacters: Command = ({ database }, args) => {
  const keys =
    args['keys'] === undefined
      ? (database.chars.keys as CharacterKey[])
      : resolveMembers(args['keys'])
  return keys.map(
    (key) => characterSummary(database, key) ?? { key, owned: false }
  )
}

const listTeams: Command = ({ database }) =>
  database.teams.keys
    .map((teamId) => teamSummary(database, teamId))
    .filter((team) => team !== undefined)
    .sort((a, b) => (b.lastEdit ?? 0) - (a.lastEdit ?? 0))

const findRotations: Command = (_context, args) => {
  const keys = resolveMembers(args['members'])
  return templatesForTeam(keys)
    .slice(0, TEMPLATE_LIMIT)
    .map((template) => ({
      templateId: template.id,
      mainDps: template.characterKey,
      kind: template.kind,
      members: template.members,
      exactTeam: sameTeam(template, keys),
      text: template.text,
      opener: template.opener,
      seconds: template.seconds,
      rotations: template.rotations,
      source: template.source,
    }))
}

function chooseRotation(keys: CharacterKey[], args: Args) {
  const text = optionalText(args, 'rotation')
  if (text) {
    if (text.length > TEAM_LINK_LIMITS.rotation)
      throw new AgentCommandError('rotation: too long')
    return {
      order: keys,
      rotation: { text, opener: optionalText(args, 'opener') },
      template: undefined,
    }
  }
  const templateId = optionalText(args, 'templateId')
  const template = templateId
    ? rotationTemplates.find((t) => t.id === templateId)
    : templatesForTeam(keys).find((t) => sameTeam(t, keys))
  if (templateId && !template)
    throw new AgentCommandError(`No rotation template "${templateId}"`)
  if (template && !sameTeam(template, keys))
    throw new AgentCommandError(
      `Template ${template.id} is for ${template.members.join(', ')}, not this team`
    )
  if (!template) {
    const close = templatesForTeam(keys)
      .slice(0, 3)
      .map((t) => `${t.id}: ${t.text}`)
    throw new AgentCommandError(
      `No rotation template for exactly this team. Write one and pass it as "rotation" (the same text format as the templates)${
        close.length ? `. Closest templates:\n${close.join('\n')}` : ''
      }`
    )
  }
  return {
    order: template.members,
    rotation: {
      text: template.text,
      opener: template.opener,
      ...(template.rotations ? { rotations: template.rotations } : {}),
    },
    template,
  }
}

function memberJson(
  database: ArtCharDatabase,
  key: CharacterKey
): TeamLinkMemberJson {
  const character = database.chars.get(key)
  if (!character) return { character: key }
  // (no weapon or artifacts: the member plays with the player's own equipped gear)
  return {
    character: key,
    level: character.level,
    ascension: character.ascension,
    constellation: character.constellation,
    talents: character.talent,
  }
}

const openTeam: Command = async (context, args) => {
  const { database, gender, i18n, navigate } = context
  const keys = resolveMembers(args['members'])
  const { order, rotation, template } = chooseRotation(keys, args)
  const name = (
    optionalText(args, 'name') ?? `${order.join(' / ')} (agent)`
  ).slice(0, TEAM_LINK_LIMITS.name)
  const teamJson: TeamLinkTeamJson = {
    name,
    description: template
      ? `Rotation template ${template.id} (${template.source.name})`
      : 'Rotation written by an AI agent',
    members: order.map((key) => memberJson(database, key)),
    rotation,
  }
  const json: TeamLinkJson = {
    format: TEAM_LINK_FORMAT,
    version: TEAM_LINK_VERSION,
    source: AGENT_SOURCE,
    teams: [teamJson],
  }
  const link = readTeamLink(json)
  const [read] = link.teams
  const problems = [...link.problems, ...(read?.problems ?? [])]
  const errors = problems.filter((p) => p.level === 'error')
  if (errors.length || !read?.team)
    throw new AgentCommandError(
      `The team could not be made: ${JSON.stringify(errors.length ? errors : problems)}`
    )
  const notOwned = order.filter((key) => !database.chars.get(key))
  const teamId = await importTeamFromLink(database, read.team, {
    i18n,
    gender,
    buildName: AGENT_SOURCE.name,
    source: link.source,
  })
  if (!teamId) throw new AgentCommandError('The team could not be saved')
  if (args['show'] !== false) navigate(`/teams/${teamId}/optimize`)
  return {
    ...teamSummary(database, teamId),
    onField: order[0],
    rotation,
    template: template
      ? { templateId: template.id, source: template.source }
      : undefined,
    notOwned,
    warnings: problems,
    shown: args['show'] !== false,
  }
}

const showTeam: Command = ({ database, navigate }, args) => {
  const teamId = optionalText(args, 'teamId')
  if (!teamId || !database.teams.get(teamId))
    throw new AgentCommandError(`No team "${String(teamId)}"`)
  const tab = optionalText(args, 'tab') ?? 'optimize'
  if (!/^[a-z-]+$/.test(tab))
    throw new AgentCommandError('tab: a page tab name')
  navigate(`/teams/${teamId}/${tab}`)
  return teamSummary(database, teamId)
}

const commands = new Map<string, Command>([
  ['status', status],
  ['import_database', importDatabase],
  ['list_characters', listCharacters],
  ['list_teams', listTeams],
  ['find_rotations', findRotations],
  ['open_team', openTeam],
  ['show_team', showTeam],
])

export async function runAgentCommand(
  context: AgentContext,
  command: string,
  args: Args
): Promise<unknown> {
  const run = commands.get(command)
  if (!run) throw new AgentCommandError(`Unknown command "${command}"`)
  return run(context, args)
}
