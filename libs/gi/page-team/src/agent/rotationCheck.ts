import type { SimGear } from '@genshin-optimizer/engine/sim'
import {
  kitModels,
  mainPartSuggestions,
  parseRotation,
  rotationTemplates,
  simulateRotation,
  supportPartSuggestions,
} from '@genshin-optimizer/engine/sim'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { TEAM_LINK_LIMITS } from '@genshin-optimizer/gi/ui'
import type { Command } from './common'
import {
  AgentCommandError,
  optionalText,
  resolveCharacter,
  resolveMembers,
  wholeNumber,
} from './common'

/** Waits this long (frames) or more are worth a look: the rotation cannot keep its pace there */
const WAIT_FRAMES = 30
/** Waits this long (frames) or more fail the check, as for the built-in templates */
const LONG_WAIT_FRAMES = 60
const ACTION_LIMIT = 80
const seconds = (frames: number) => +(frames / 60).toFixed(2)

/** How a member plays in the built-in templates, to write a rotation for a team that has none */
export function rotationParts(keys: CharacterKey[]) {
  return Object.fromEntries(
    keys.map((key) => {
      const inTemplates = rotationTemplates.filter((t) =>
        t.members.includes(key)
      ).length
      const asMainDps = mainPartSuggestions(key, 3)
      return [
        key,
        {
          templatesWithIt: inTemplates,
          kitInSimulator: !!kitModels[key],
          ...(asMainDps.length ? { asMainDps } : {}),
          asSupport: inTemplates
            ? supportPartSuggestions(key, 3)
            : 'no template has it: start from "E Q" (or "Q E") and check_rotation',
        },
      ]
    })
  )
}

/** The gear the simulator plays a member with: its equipped weapon and artifact sets */
function equippedGear(
  database: ArtCharDatabase,
  key: CharacterKey
): SimGear | undefined {
  const character = database.chars.get(key)
  if (!character) return undefined
  const weapon = database.weapons.get(character.equippedWeapon)
  const sets: Record<string, number> = {}
  for (const slot of allArtifactSlotKeys) {
    const artifact = database.arts.get(character.equippedArtifacts[slot])
    if (artifact) sets[artifact.setKey] = (sets[artifact.setKey] ?? 0) + 1
  }
  return {
    sets,
    ...(weapon ? { weapon: weapon.key, refinement: weapon.refinement } : {}),
  }
}

/**
 * Plays a written rotation in the simulator, as the site does before it uses one, and says what
 * did not work: steps it could not read, actions that failed, members without a kit, and waits
 */
export const checkRotation: Command = ({ database }, args) => {
  const keys = resolveMembers(args['members'])
  const text = optionalText(args, 'rotation')
  if (!text) throw new AgentCommandError('rotation: the rotation text to check')
  if (text.length > TEAM_LINK_LIMITS.rotation)
    throw new AgentCommandError('rotation: too long')
  const openerText = optionalText(args, 'opener')
  const names = keys.map((characterKey) => ({
    characterKey,
    name: characterKey,
  }))
  const rotation = parseRotation(text, names)
  const opener = openerText ? parseRotation(openerText, names) : undefined
  if (opener) rotation.opener = opener.steps
  const parseWarnings = [
    ...rotation.warnings,
    ...(opener?.warnings ?? []).map((warning) => `opener: ${warning}`),
  ]
  const given = args['constellations']
  if (given !== undefined && (typeof given !== 'object' || given === null))
    throw new AgentCommandError(
      'constellations: an object of member to constellation, e.g. {"Mitya": 2}'
    )
  const asked = Object.fromEntries(
    Object.entries(given ?? {}).map(([name, value]) => [
      resolveCharacter(name),
      wholeNumber(value, `constellations.${name}`, 0, 6),
    ])
  )
  const constellations = Object.fromEntries(
    keys.map((key) => [
      key,
      asked[key] ?? database.chars.get(key)?.constellation ?? 0,
    ])
  )
  if (!rotation.steps.length)
    return {
      ok: false,
      parseWarnings,
      note: 'No step names a member of this team',
    }
  const gear = Object.fromEntries(
    keys.flatMap((key) => {
      const memberGear = equippedGear(database, key)
      return memberGear ? [[key, memberGear]] : []
    })
  )
  let sim: ReturnType<typeof simulateRotation>
  try {
    sim = simulateRotation({
      rotation,
      members: keys,
      elements: Object.fromEntries(keys.map((key) => [key, getCharEle(key)])),
      constellations,
      gear,
    })
  } catch (error) {
    return {
      ok: false,
      parseWarnings,
      error: `The simulator could not play it: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const waits = (sim.stallSpans ?? [])
    .filter((span) => span.frames >= WAIT_FRAMES)
    .map((span) => ({
      what: span.label,
      atSecond: seconds(span.t - sim.start),
      seconds: seconds(span.frames),
      ...(span.energy ? { forEnergy: true } : {}),
    }))
  const members = Object.fromEntries(
    keys.map((key) => {
      const actions = sim.actions.filter((a) => a.characterKey === key)
      return [
        key,
        {
          constellation: constellations[key],
          ...(database.chars.get(key) ? {} : { owned: false }),
          actions: actions.length,
          fieldSeconds: seconds(
            actions.reduce((total, action) => total + action.frames, 0)
          ),
          hits: sim.hits.filter((hit) => hit.characterKey === key).length,
        },
      ]
    })
  )
  // (the simulator repeats the parser's warnings)
  const simulatorWarnings = sim.warnings.filter(
    (warning) => !rotation.warnings.includes(warning)
  )
  const silent = keys.filter((key) => !members[key].actions)
  const longWaits = waits.filter(
    (wait) => wait.seconds * 60 >= LONG_WAIT_FRAMES
  )
  const ok =
    !parseWarnings.length &&
    !simulatorWarnings.length &&
    !sim.unsupported.length &&
    !longWaits.length
  return {
    ok,
    seconds: seconds(sim.frames),
    ...(sim.rotationFrames?.length
      ? { firstRotationSeconds: seconds(sim.rotationFrames[0]) }
      : {}),
    ...(rotation.loopsTo ? { loopsTo: rotation.loopsTo } : {}),
    parseWarnings,
    simulatorWarnings,
    ...(sim.unsupported.length
      ? {
          noKit: sim.unsupported,
          noKitNote:
            'The simulator has no kit for these: their actions were skipped',
        }
      : {}),
    waits,
    members,
    ...(silent.length ? { membersWithoutActions: silent } : {}),
    played: sim.actions
      .slice(0, ACTION_LIMIT)
      .map(
        (action) =>
          `${seconds(action.start - sim.start)}s ${action.characterKey} ${action.text}`
      ),
    note: ok
      ? 'Plays cleanly: open_team can use it'
      : `Fix the warnings${longWaits.length ? ' and the waits of a second or more (an action not ready yet: reorder, or mark it E?/Q?)' : ''}, then check again`,
  }
}
