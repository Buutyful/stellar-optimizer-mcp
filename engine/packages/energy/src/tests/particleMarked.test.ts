import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { describe, expect, it } from 'vitest'
import { PARTICLE_MARKED } from '../kitEnergy'

const KITS = join(__dirname, '../../../sim/src/kits')

describe('kits that mark their particle drops', () => {
  it('are all counted by their markers alone (none in a window: no particles)', () => {
    const marking = readdirSync(KITS)
      .filter((f) => f.endsWith('.ts') && f !== 'common.ts')
      .filter((f) =>
        readFileSync(join(KITS, f), 'utf8').includes('particleMarker(')
      )
      .map((f) => f.replace(/\.ts$/, '') as CharacterKey)
    expect(marking.length).toBeGreaterThan(1)
    expect(marking.filter((k) => !PARTICLE_MARKED.has(k))).toEqual([])
  })
})
