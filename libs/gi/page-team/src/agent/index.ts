import { setTeamOptWorkerIdle } from '@genshin-optimizer/engine/optimizers/team'
import type { RotationTemplate } from '@genshin-optimizer/engine/sim'
import {
  rotationTemplates,
  templatesForTeam,
} from '@genshin-optimizer/engine/sim'
import type {
  ArtifactSlotKey,
  CharacterKey,
} from '@genshin-optimizer/gi/consts'
import {
  allArtifactSlotKeys,
  ascensionMaxLevel,
} from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ICachedCharacter,
  ImportResult,
  MergeResultCounter,
} from '@genshin-optimizer/gi/db'
import type {
  TeamLinkJson,
  TeamLinkMemberJson,
  TeamLinkTeamJson,
} from '@genshin-optimizer/gi/ui'
import {
  exportAgentRuns,
  loadAgentRuns,
  readTeamLink,
  TEAM_LINK_FORMAT,
  TEAM_LINK_LIMITS,
  TEAM_LINK_VERSION,
} from '@genshin-optimizer/gi/ui'
import { clearRunCache } from '../TeamOptimize/runCache/runCache'
import { importTeamFromLink } from '../teamLinkApply'
import type { AgentContext, Args, Command } from './common'
import {
  AgentCommandError,
  inClaudePane,
  optionalText,
  requireTeam,
  resolveCharacter,
  resolveMembers,
  teamSummary,
  wholeNumber,
} from './common'
import {
  cryoResonanceOf,
  losesCryoResonance,
  setCryoResonance,
} from './cryoResonance'
import { investmentResults, runInvestment } from './investment'
import { checkRotation, rotationParts } from './rotationCheck'
import { searchTeamRotations } from './rotationSearch'
import { compareRuns, withTeamRecord } from './runHistory'
import { runTeamOptimize, teamOptions, teamResults } from './teamOpt'
import { readBoolean } from './teamOptions'
import { addWeapon, agentWeaponIds, listWeapons, removeWeapon } from './weapons'

export type { AgentContext } from './common'
export { AgentCommandError } from './common'

/** How long a finished Team optimize worker stays warm while an agent drives the site */
const AGENT_WORKER_IDLE_MS = 15 * 60_000

/**
 * Whether an agent's bridge is connected: its runs come minutes apart (it sets characters and
 * checks rotations in between), so the worker and the solves it keeps stay warm for them
 */
export function setAgentConnected(connected: boolean) {
  setTeamOptWorkerIdle(connected ? AGENT_WORKER_IDLE_MS : undefined)
}

const AGENT_SOURCE = { name: 'AI agent' }
const TEMPLATE_LIMIT = 8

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

const databaseCounts = (database: ArtCharDatabase) => ({
  slot: database.dbIndex,
  characters: database.chars.keys.length,
  weapons: database.weapons.keys.length,
  artifacts: database.arts.keys.length,
  teams: database.teams.keys.length,
})

const status: Command = ({ database, gender, route }) => {
  const counts = databaseCounts(database)
  const empty = !counts.characters && !counts.weapons && !counts.artifacts
  const hypotheticalWeapons = agentWeaponIds(database).size
  return {
    app: 'stellar-optimizer',
    route: route(),
    database: counts,
    gender,
    ...(empty
      ? {
          empty: true,
          hint: "The site's database is empty: ask the user for their database export (Settings › Export on the site they use, or a scanner's GOOD file) and load it with import_database. Without it, Team optimize has no characters or gear to work with (open_team still adds the members it lacks, with no gear).",
        }
      : {}),
    ...(hypotheticalWeapons ? { hypotheticalWeapons } : {}),
    ...(inClaudePane()
      ? {
          browser:
            "Claude app browser pane: Team optimize cannot run here (the pane blocks the workers it starts); the rest works. A tab in the user's own browser can run it.",
        }
      : {}),
  }
}

const GEAR = ['weapons', 'artifacts'] as const

const counterSummary = (counter: MergeResultCounter<unknown>) =>
  counter.import
    ? {
        inFile: counter.import,
        new: counter.new.length,
        changed: counter.changed.length + counter.upgraded.length,
        unchanged: counter.unchanged.length,
        removed: counter.remove.length,
        keptNotInFile: counter.notInImport,
        ...(counter.invalid.length ? { invalid: counter.invalid.length } : {}),
      }
    : 'none in the file: left as they are'

/** Whether a file lacks more than half of a kind of gear here: a partial inventory (`UploadCard`) */
const isPartial = (result: ImportResult) =>
  GEAR.some(
    (kind) =>
      result[kind].import &&
      result[kind].remove.length * 2 > result[kind].beforeMerge
  )

/** A GOOD file (a scanner's, or the site's own database export) imported as the upload card does */
const importDatabase: Command = async (context, args) => {
  const data = args['data']
  if (
    typeof data !== 'object' ||
    data === null ||
    (data as { format?: unknown }).format !== 'GOOD'
  )
    throw new AgentCommandError('Not a GOOD file (format must be "GOOD")')
  const keepAsked = readBoolean(args, 'keepItemsNotInFile')
  const keepEquipped = readBoolean(args, 'keepEquipped') ?? false
  const keepCharacters = args['keepCharactersNotInFile'] !== false
  const { database } = context
  const before = databaseCounts(database)
  const importInto = (keepItems: boolean) => {
    const imported = database.clone()
    const result = imported.importGOOD(
      data as Parameters<ArtCharDatabase['importGOOD']>[0],
      keepItems,
      keepCharacters,
      false,
      keepEquipped
    )
    return { imported, result }
  }
  let { imported, result } = importInto(keepAsked ?? false)
  const partial = keepAsked === undefined && isPartial(result)
  if (partial) ({ imported, result } = importInto(true))
  imported.takeStorageFrom(database)
  context.replaceDatabase(imported)
  // (the copy to go back to is an extra: the import stands without it)
  await imported
    .toExtraLocalDBAsync()
    .catch((error) =>
      console.error('Failed to save database backup copy', error)
    )
  if (args['show'] !== false) context.navigate('/characters')
  return {
    before,
    after: databaseCounts(imported),
    characters: counterSummary(result.characters),
    weapons: counterSummary(result.weapons),
    artifacts: counterSummary(result.artifacts),
    keptItemsNotInFile: result.keepWepArtiNotInImport,
    keptCharactersNotInFile: keepCharacters,
    ...(partial
      ? {
          note: 'The file has less than half of the gear here, so it was taken as a partial inventory and nothing was removed (keepItemsNotInFile: false removes what it lacks)',
        }
      : {}),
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
  const templates = templatesForTeam(keys)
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
  const exact = templates.some((template) => template.exactTeam)
  const notInAny = keys.filter(
    (key) => !templates.some((template) => template.members.includes(key))
  )
  return {
    templates,
    ...(exact
      ? {}
      : {
          parts: rotationParts(keys),
          note: `No template is for exactly this team${
            notInAny.length ? ` (none here has ${notInAny.join(', ')})` : ''
          }: write a rotation from the closest templates and each member's parts (how it plays in the templates), check it with check_rotation, then pass it to open_team as "rotation"`,
        }),
  }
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
      `No rotation template for exactly this team. Write one (find_rotations gives the closest templates and how each member plays in them), check it with check_rotation, and pass it as "rotation"${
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
  const countsResonance =
    readBoolean(args, 'cryoResonance') ?? !losesCryoResonance(order)
  if (!countsResonance) await setCryoResonance(context, teamId, false)
  const cryoResonance = cryoResonanceOf(database, teamId)
  if (args['show'] !== false) navigate(`/teams/${teamId}/optimize`)
  return {
    ...teamSummary(database, teamId),
    onField: order[0],
    rotation,
    template: template
      ? { templateId: template.id, source: template.source }
      : undefined,
    ...(cryoResonance ? { cryoResonance } : {}),
    notOwned,
    warnings: problems,
    shown: args['show'] !== false,
  }
}

/** Whether a team import added the character because the player did not have it */
const addedByImport = (database: ArtCharDatabase, key: CharacterKey) =>
  database.teams.values.some((team) => team.importedFrom?.added?.includes(key))

const TALENTS = ['auto', 'skill', 'burst'] as const

/**
 * Changes a character's constellation, level or talent levels. The player's own characters need
 * `confirm: true`: their saved character changes, on every team that plays it with its own gear.
 */
const setCharacter: Command = ({ database }, args) => {
  const key = resolveCharacter(args['character'])
  const character = database.chars.get(key)
  if (!character)
    throw new AgentCommandError(
      `${key} is not in the database: open_team adds the members it lacks`
    )
  const patch: Partial<ICachedCharacter> = {}
  if (args['constellation'] !== undefined)
    patch.constellation = wholeNumber(
      args['constellation'],
      'constellation',
      0,
      6
    )
  if (args['level'] !== undefined) {
    const level = wholeNumber(args['level'], 'level', 1, 90)
    patch.level = level
    // (the lowest ascension that reaches it: 80 is 80/80)
    patch.ascension = ascensionMaxLevel.findIndex(
      (max) => level <= max
    ) as ICachedCharacter['ascension']
  }
  const talents = args['talents']
  if (talents !== undefined) {
    if (typeof talents !== 'object' || talents === null)
      throw new AgentCommandError(
        'talents: e.g. {"auto": 9, "skill": 10, "burst": 10}'
      )
    const given = talents as Record<string, unknown>
    const unknown = Object.keys(given).filter(
      (name) => !(TALENTS as readonly string[]).includes(name)
    )
    if (unknown.length)
      throw new AgentCommandError(
        `talents: only auto, skill and burst (not ${unknown.join(', ')})`
      )
    const talent = { ...character.talent }
    for (const name of TALENTS)
      if (given[name] !== undefined)
        talent[name] = wholeNumber(given[name], `talents.${name}`, 1, 10)
    patch.talent = talent
  }
  if (!Object.keys(patch).length)
    throw new AgentCommandError('Give constellation, level or talents')
  const owned = !addedByImport(database, key)
  const before = characterSummary(database, key)!
  const was = {
    level: before.level,
    ascension: before.ascension,
    constellation: before.constellation,
    talent: before.talent,
  }
  if (owned && args['confirm'] !== true)
    throw new AgentCommandError(
      `${key} is the user's own character (${JSON.stringify(was)}): changing it changes their saved data. Ask the user, then call again with confirm: true.`
    )
  database.chars.set(key, patch)
  return {
    key,
    owned,
    before: was,
    after: characterSummary(database, key),
    note: 'Every team that plays this character with its own gear uses the change; run_team_optimize waits for the page to play its rotation again at a new constellation',
  }
}

const showTeam: Command = ({ database, navigate }, args) => {
  const teamId = requireTeam(database, args)
  const tab = optionalText(args, 'tab') ?? 'optimize'
  if (!/^[a-z-]+$/.test(tab))
    throw new AgentCommandError('tab: a page tab name')
  navigate(`/teams/${teamId}/${tab}`)
  return teamSummary(database, teamId)
}

/** Team optimize settings, and whether the team's rotation counts Cryo Resonance */
const changeTeamOptions: Command = async (context, args) => {
  const counted = readBoolean(args, 'cryoResonance')
  if (counted !== undefined)
    await setCryoResonance(
      context,
      requireTeam(context.database, args),
      counted
    )
  return teamOptions(context, args)
}

/** Empties Team optimize's cache: its results, build library and solves (the Run history stays) */
const clearCache: Command = async () => {
  await clearRunCache()
  return {
    cleared: ['results', 'builds', 'solves'],
    note: 'Runs start again from the gear the members wear until new results are kept. The Run history (compare_runs) is unchanged.',
  }
}

/**
 * The Run history as Run history › Export JSON writes it: every run and comparison kept, with what
 * the shown database's teams know of their older runs
 */
const exportRuns: Command = ({ database }) => {
  const stored = loadAgentRuns()
  return exportAgentRuns({
    ...stored,
    runs: stored.runs.map((run) => withTeamRecord(database, run)),
  })
}

const commands = new Map<string, Command>([
  ['status', status],
  ['import_database', importDatabase],
  ['list_characters', listCharacters],
  ['list_teams', listTeams],
  ['find_rotations', findRotations],
  ['open_team', openTeam],
  ['show_team', showTeam],
  ['set_character', setCharacter],
  ['team_options', changeTeamOptions],
  ['search_rotations', searchTeamRotations],
  ['run_team_optimize', runTeamOptimize],
  ['team_results', teamResults],
  ['compare_runs', compareRuns],
  ['check_rotation', checkRotation],
  ['list_weapons', listWeapons],
  ['add_weapon', addWeapon],
  ['remove_weapon', removeWeapon],
  ['run_investment', runInvestment],
  ['investment_results', investmentResults],
  ['clear_cache', clearCache],
  ['export_runs', exportRuns],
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
