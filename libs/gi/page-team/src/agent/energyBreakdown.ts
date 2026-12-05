import { calculateEnergyRecharge } from '@genshin-optimizer/engine/energy'
import { startsWithoutEnergy } from '@genshin-optimizer/engine/fight'
import { energyCalcData } from '@genshin-optimizer/engine/sim'
import {
  teamOptCurrentWeapons,
  teamOptMembers,
} from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, TeamOpt } from '@genshin-optimizer/gi/db'
import { writtenRotationOf } from '../TeamOptimize/rotationStore'
import { round } from './teamOptResult'

/** The team's written rotation, as its Team optimize page plays it */
export function rotationSummary(
  database: ArtCharDatabase,
  teamId: string,
  teamOpt: TeamOpt
) {
  const team = database.teams.get(teamId)
  const { text, opener } = writtenRotationOf(database, teamId)
  const byHand = team?.rotationDocuments?.inventory?.UseAttacks === '1'
  if (!text.trim())
    return {
      note: 'No written rotation: the team uses the attacks set on its page',
    }
  return {
    text: text.trim(),
    ...(opener.trim() ? { opener: opener.trim() } : {}),
    seconds: teamOpt.rotationTime ?? null,
    ...(byHand
      ? {
          note: 'Not used: the team’s page is set to its attacks typed by hand',
        }
      : {}),
  }
}

const pct = (value: number | undefined) =>
  value === undefined || !Number.isFinite(value) ? null : round(value, 1)
const energy = (value: number) => round(value, 1)

/** What a member's Skill does in the calculator: "3× Press" */
function skillText(key: CharacterKey, mode: number, uses: number) {
  const label = energyCalcData[key]?.skills[mode]?.label ?? `option ${mode}`
  return `${round(uses, 2)}× ${label}`
}

/**
 * The ER calculator's working, member by member (Automatic ER): how many Bursts a rotation, the
 * energy they spend, where the energy comes from (particles at 100% ER by source, flat energy),
 * and which Burst sets the target. With the weapons the members hold now: a run works the targets
 * out for the weapons each build holds.
 */
export function energyBreakdown(
  database: ArtCharDatabase,
  teamId: string,
  teamOpt: TeamOpt
) {
  const calculator = teamOpt.energyCalculator
  const used = teamOpt.energySource !== 'manual'
  if (!calculator)
    return {
      note: used
        ? 'The ER calculator is not filled in yet: it is worked out from the written rotation once the team’s Team optimize page shows (show_team or run_team_optimize)'
        : 'Energy is manual (each member’s minEnergyRecharge) and the ER calculator was never filled in',
    }
  const members = teamOptMembers(database, teamId)
  const keys = members.map((m) => m.characterKey)
  const weapons = teamOptCurrentWeapons(database, members)
  const held = keys.filter((key) => weapons[key])
  const result = calculateEnergyRecharge(
    keys,
    calculator,
    Object.fromEntries(held.map((key) => [key, weapons[key]!.key])),
    Object.fromEntries(held.map((key) => [key, weapons[key]!.refinement]))
  )
  const { text } = writtenRotationOf(database, teamId)
  const stale =
    !!text.trim() && !teamOpt.energyRotation?.startsWith(`${text.trim()}|`)
  const noEnergyAtStart = startsWithoutEnergy(database.teams.get(teamId))
  const timed = !!result.tracked
  return {
    use: used
      ? 'Automatic: these targets are the run’s minimum Energy Recharge'
      : 'Not used: energy is manual (each member’s minEnergyRecharge)',
    method: timed
      ? 'timed: each Burst of the rotation played frame by frame must have its energy when it is cast'
      : 'average: a rotation’s energy must pay for its Bursts (target = (Burst energy spent − flat energy) ÷ particle energy at 100% ER)',
    rotationSeconds: round(calculator.rotationTime, 2),
    enemyParticlesPerRotation: round(calculator.enemyParticles, 2),
    particleLuck: calculator.rng,
    ...(noEnergyAtStart
      ? {
          start:
            'The fight starts with no energy (the enemy’s fight settings): a Burst in the opening must be charged from nothing',
        }
      : {}),
    ...(stale
      ? {
          staleNote:
            'Worked out from another version of the rotation: the team’s Team optimize page works it out again when it shows (show_team)',
        }
      : {}),
    ...(result.errors.length ? { errors: result.errors } : {}),
    weapons: Object.fromEntries(
      held.map((key) => [
        key,
        `${weapons[key]!.key} R${weapons[key]!.refinement}`,
      ])
    ),
    members: Object.fromEntries(
      keys.map((key) => {
        const inputs = calculator.members[key]
        const worked = result.members[key]
        if (!inputs || !worked)
          return [key, { note: 'No energy data for this member' }]
        const target = result.targets[key]
        const opening = result.opening?.[key]
        const tracked = result.tracked?.[key]
        const average = result.averageTargets?.[key]
        const close = (a: number | undefined, b: number | undefined) =>
          a !== undefined &&
          b !== undefined &&
          Number.isFinite(a) &&
          Math.abs(a - b) < 0.15
        const setBy =
          target === undefined
            ? 'unreachable: no Energy Recharge charges this Burst in time'
            : target <= 100
              ? 'no Energy Recharge needed'
              : opening && close(opening.required, target)
                ? `its first Burst, ${round(opening.castTime, 1)} s into the fight`
                : tracked && close(tracked.required, target)
                  ? `its tightest Burst in the rotation${tracked.castTime !== undefined ? `, ${round(tracked.castTime, 1)} s in` : ''}`
                  : 'the rotation’s average'
        const { sources } = worked
        const flat = {
          bonus: sources.bonus,
          weaponsAndSets: sources.gear,
          skills: sources.skills,
        }
        return [
          key,
          {
            targetPercent: pct(target),
            setBy,
            ...(timed && average !== undefined
              ? { averagePercent: pct(average) }
              : {}),
            ...(opening && !close(opening.required, target)
              ? {
                  openingBurst: {
                    atSeconds: round(opening.castTime, 1),
                    needsPercent: pct(opening.required),
                  },
                }
              : {}),
            burst: {
              cost: worked.burstCost,
              perRotation:
                inputs.burstEvery > 0 ? round(1 / inputs.burstEvery, 2) : 0,
              energySpentPerRotation: energy(worked.burstSpend),
            },
            particleEnergyAt100: {
              total: energy(worked.particleEnergy),
              own: energy(sources.own),
              ...(sources.team
                ? {
                    team: Object.fromEntries(
                      Object.entries(worked.fromMembers).map(([from, e]) => [
                        from,
                        energy(e ?? 0),
                      ])
                    ),
                  }
                : {}),
              ...(sources.favonius
                ? { favonius: energy(sources.favonius) }
                : {}),
              ...(sources.enemies ? { enemies: energy(sources.enemies) } : {}),
              ...(sources.resonance
                ? { electroResonance: energy(sources.resonance) }
                : {}),
            },
            ...(worked.flatEnergy
              ? {
                  flatEnergy: {
                    total: energy(worked.flatEnergy),
                    ...Object.fromEntries(
                      Object.entries(flat)
                        .filter(([, e]) => e)
                        .map(([kind, e]) => [kind, energy(e)])
                    ),
                  },
                }
              : {}),
            plays: {
              fieldTimePercent: round(inputs.fieldTime, 1),
              skill: skillText(key, inputs.skillMode, inputs.skillUses),
              ...(inputs.secondaryUses
                ? {
                    secondary: skillText(
                      key,
                      inputs.secondaryMode,
                      inputs.secondaryUses
                    ),
                  }
                : {}),
              ...(inputs.turretParticles !== undefined
                ? { turretParticles: round(inputs.turretParticles, 1) }
                : {}),
              ...(inputs.favoniusProcs
                ? { favoniusProcs: round(inputs.favoniusProcs, 2) }
                : {}),
            },
          },
        ]
      })
    ),
  }
}
