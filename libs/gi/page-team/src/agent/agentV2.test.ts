// @vitest-environment jsdom
import { SandboxStorage } from '@genshin-optimizer/common/database'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import {
  ArtCharDatabase,
  type LoadoutDatum,
  randomDevArtifact,
} from '@genshin-optimizer/gi/db'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoundRotation } from '../TeamOptimize/rotationSearchView'
import {
  savedTimingOf,
  setWrittenRotation,
} from '../TeamOptimize/rotationStore'
import type { AgentContext } from './common'
import { losesCryoResonance } from './cryoResonance'
import { runAgentCommand } from './index'
import { foundSummary } from './rotationSearch'

function setup(keys: CharacterKey[] = []) {
  const database = new ArtCharDatabase(1, new SandboxStorage({}))
  const loadoutData = keys.map((key) => {
    database.chars.getWithInitWeapon(key)
    return { teamCharId: database.teamChars.new(key), buildType: 'equipped' }
  }) as LoadoutDatum[]
  const teamId = database.teams.new({ loadoutData })
  let active = database
  const context: AgentContext = {
    get database() {
      return active
    },
    gender: 'F',
    i18n: { t: (key: string) => key } as unknown as AgentContext['i18n'],
    navigate: () => {},
    route: () => '/',
    replaceDatabase: (next) => {
      active = next
    },
  }
  return { database, teamId, context, active: () => active }
}

beforeEach(() => {
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  })
})
afterEach(() => vi.unstubAllGlobals())

const conduct: CharacterKey[] = ['Anastasya', 'Danica', 'Alyosha', 'Odette']

describe('Cryo Resonance for the agent', () => {
  it('is not counted beside two Electro members', () => {
    expect(losesCryoResonance(conduct)).toBe(true)
    expect(
      losesCryoResonance(['Anastasya', 'Danica', 'Alyosha', 'Mitya'])
    ).toBe(false)
    expect(losesCryoResonance(['Ganyu', 'Diona', 'Furina', 'Venti'])).toBe(
      false
    )
  })

  it('team_options leaves it out of both tabs’ rotations and counts it again', async () => {
    const { database, teamId, context } = setup(conduct)
    for (const id of [teamId, `${teamId}_kqm`])
      setWrittenRotation(database, id, {
        text: 'Alyosha E Q -> Danica Q -> Odette E E -> Anastasya hE Q N5',
        opener: '',
        timing: JSON.stringify({ edits: {}, playerSkill: 'casual' }),
      })
    const options = (args: object) =>
      runAgentCommand(context, 'team_options', { teamId, ...args })
    expect(await options({ cryoResonance: false })).toMatchObject({
      cryoResonance: 'not counted',
    })
    for (const id of [teamId, `${teamId}_kqm`])
      expect(savedTimingOf(database, id)).toEqual({
        edits: {},
        playerSkill: 'casual',
        noCryoResonance: true,
      })
    expect(await options({ cryoResonance: true })).toMatchObject({
      cryoResonance: 'counted while the enemy has a Cryo aura',
    })
    expect(savedTimingOf(database, teamId)).toEqual({
      edits: {},
      playerSkill: 'casual',
    })
  })
})

describe('import_database', () => {
  const good = (artifacts: unknown[]) => ({
    data: { format: 'GOOD', version: 3, source: 'scanner', artifacts },
  })
  function owned(count: number) {
    const own = setup(['Anastasya'])
    const { database } = own
    const arts = Array.from({ length: count }, () => {
      const piece = randomDevArtifact('flower')
      database.arts.new({ ...piece, location: '' })
      return { ...piece, location: '' }
    })
    return { ...own, arts }
  }

  it('takes a scan of artifacts alone: characters and weapons stay', async () => {
    const { context, active, arts } = owned(6)
    const weapons = active().weapons.keys.length
    const result = await runAgentCommand(
      context,
      'import_database',
      good(arts.slice(0, 5))
    )
    expect(result).toMatchObject({
      artifacts: { inFile: 5, unchanged: 5, removed: 1 },
      weapons: 'none in the file: left as they are',
      characters: 'none in the file: left as they are',
    })
    expect(active().arts.keys).toHaveLength(5)
    expect(active().weapons.keys).toHaveLength(weapons)
    expect(active().chars.get('Anastasya')).toBeTruthy()
  })

  it('removes nothing for a file with less than half of the gear, unless told to', async () => {
    const { context, active, arts } = owned(6)
    const file = good(arts.slice(0, 1))
    expect(
      await runAgentCommand(context, 'import_database', file)
    ).toMatchObject({ keptItemsNotInFile: true, artifacts: { removed: 0 } })
    expect(active().arts.keys).toHaveLength(6)
    await runAgentCommand(context, 'import_database', {
      ...file,
      keepItemsNotInFile: false,
    })
    expect(active().arts.keys).toHaveLength(1)
  })
})

describe('search_rotations', () => {
  it('gives a found rotation’s text, opener, DPS and Energy needs', () => {
    const { database } = setup()
    const found = {
      text: 'Alyosha E Q -> Anastasya hE Q',
      opener: { text: 'Danica E' },
      dps: 990.4,
      time: 19.24,
      play: { er: { Anastasya: 131.26 }, warnings: [] },
    } as unknown as FoundRotation
    expect(foundSummary(database, found, 1000)).toEqual({
      rotation: 'Alyosha E Q -> Anastasya hE Q',
      opener: 'Danica E',
      dps: 990,
      vsBestPercent: -1,
      seconds: 19.2,
      energyRechargeNeeded: { Anastasya: 131.3 },
    })
  })

  it('needs a member of the team as the main DPS', async () => {
    const { context, teamId } = setup(conduct)
    await expect(
      runAgentCommand(context, 'search_rotations', { teamId, mainDps: 'Ganyu' })
    ).rejects.toThrow('Ganyu is not in this team')
  })
})
