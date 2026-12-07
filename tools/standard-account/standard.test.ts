import { allArtifactSlotKeys } from '@genshin-optimizer/gi/consts'
import { cachedArtifact, validateArtifact } from '@genshin-optimizer/gi/db'
import { describe, expect, it } from 'vitest'
import { calibrate } from './calibrate'
import {
  artifactOf,
  basePieces,
  FIVE_STAR_SETS,
  GOBLET_SET,
  pieceSubstats,
  STANDARD,
  standardArtifacts,
} from './standard'

describe('the base', () => {
  for (const rarity of [5, 4] as const)
    it(`${rarity}★ pieces: 4 lines, the Good tier's wanted rolls, the rest on the 4th line`, () => {
      for (const piece of basePieces(rarity)) {
        const keys = piece.rolls.map(([k]) => k)
        expect(new Set(keys).size).toBe(4)
        expect(keys).not.toContain(piece.mainStatKey)
        const total = piece.rolls.reduce((n, [, r]) => n + r, 0)
        expect(total).toBe(STANDARD.pieceRolls[rarity])
        const wantedUps = Math.min(
          STANDARD.pieceRolls[rarity] - 4,
          piece.slotKey === 'flower'
            ? STANDARD.wantedUps.flower
            : STANDARD.wantedUps.other
        )
        expect(piece.wanted).toBe(3 + wantedUps)
        expect(piece.rolls[3][1]).toBe(
          1 + STANDARD.pieceRolls[rarity] - 4 - wantedUps
        )
      }
    })

  it('no two pieces are the same', () => {
    const ids = basePieces(5).map(
      (p) => `${p.slotKey}|${p.mainStatKey}|${JSON.stringify(p.rolls)}`
    )
    expect(new Set(ids).size).toBe(ids.length)
  })

  for (const rarity of [5, 4] as const)
    it(`the site reads each ${rarity}★ piece as made: no errors, the same rolls and values`, () => {
      basePieces(rarity).forEach((piece, i) => {
        const raw = artifactOf(piece, 'GladiatorsFinale', rarity)
        const valid = validateArtifact(raw)
        expect(valid).toBeDefined()
        const { artifact, errors } = cachedArtifact(valid!, `a${i}`)
        expect(errors).toEqual([])
        const values = pieceSubstats(piece, rarity)
        artifact.substats.forEach((sub, j) => {
          expect(sub.key).toBe(piece.rolls[j][0])
          expect(sub.rolls.length).toBe(piece.rolls[j][1])
          const percent = sub.key.endsWith('_') ? 100 : 1
          expect(sub.accurateValue).toBeCloseTo(values[j][1] * percent, 1)
        })
      })
    })
})

describe('the account', () => {
  const arts = standardArtifacts()
  const piecesOf = (setKey: string) =>
    arts
      .filter((a) => a.setKey === setKey)
      .map((a) => JSON.stringify({ ...a, setKey: '' }))
      .sort()

  it('every 5★ set has the same pieces, twice, and no goblets', () => {
    const reference = piecesOf('EmblemOfSeveredFate').filter(
      (p) => !p.includes('"goblet"')
    )
    expect(reference.length).toBe(
      2 * basePieces(5).filter((p) => p.slotKey !== 'goblet').length
    )
    for (const setKey of FIVE_STAR_SETS) {
      const pieces = piecesOf(setKey).filter((p) => !p.includes('"goblet"'))
      expect(pieces).toEqual(reference)
    }
    expect(
      arts.filter((a) => a.slotKey === 'goblet' && a.setKey !== GOBLET_SET)
    ).toEqual([])
  })

  it('the goblet set holds every goblet four times', () => {
    const goblets = arts.filter((a) => a.slotKey === 'goblet')
    expect(goblets.length).toBe(
      4 * basePieces(5).filter((p) => p.slotKey === 'goblet').length
    )
  })

  it('every slot of a set, every main stat a kit uses', () => {
    for (const slot of allArtifactSlotKeys)
      expect(arts.some((a) => a.slotKey === slot)).toBe(true)
    const circlets = new Set(
      arts.filter((a) => a.slotKey === 'circlet').map((a) => a.mainStatKey)
    )
    expect([...circlets].sort()).toEqual(
      ['atk_', 'critDMG_', 'critRate_', 'def_', 'eleMas', 'heal_', 'hp_'].sort()
    )
  })
})

describe('the standard: above KQM Standards, at the Good tier', () => {
  const rows = calibrate()
  for (const row of rows)
    it(row.name, () => {
      expect(row.base).toBeGreaterThanOrEqual(0.97 * row.good)
      // (DEF scalers read the flat DEF on other kits' 4th line: about 1.5% more)
      expect(row.base).toBeLessThanOrEqual(1.02 * row.good)
      if (Number.isFinite(row.kqms))
        expect(row.base).toBeGreaterThan(1.02 * row.kqms)
    })
})
