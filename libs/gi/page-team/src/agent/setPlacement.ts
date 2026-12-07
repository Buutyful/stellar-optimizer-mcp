import type { AgentRun, AgentRunMember } from '@genshin-optimizer/gi/ui'
import { readRunSets } from '@genshin-optimizer/gi/ui'

/**
 * 4-piece sets whose bonus is for the team: a member wears one for the others, so the member who
 * gives up the least damage of its own should hold it
 */
export const TEAM_BUFF_SETS: ReadonlySet<string> = new Set([
  'ArchaicPetra',
  'DeepwoodMemories',
  'HeartOfTheFurnace',
  'Instructor',
  'NoblesseOblige',
  'ScrollOfTheHeroOfCinderCity',
  'SilkenMoonsSerenade',
  'SongOfDaysPast',
  'TenacityOfTheMillelith',
  'TheExile',
  'ViridescentVenerer',
])

/** A member dealing at least this share of the team's damage (percent) is a damage dealer */
export const DEALER_PERCENT = 10

export type SetPlacementVerdict = 'untested' | 'beaten' | 'held'

export interface SetPlacement {
  set: string
  wornBy: string
  sharePercent: number
  /** The members dealing less who could hold it instead, least damage first */
  couldHold: string[]
  verdict: SetPlacementVerdict
  /**
   * The best Full run of the team at these constellations with the damage dealer out of the set:
   * the set on another member, or on no one (wornBy null)
   */
  tried?: {
    runId: string
    wornBy: string | null
    dps: number | null
    vsPercent: number | null
  }
  note: string
}

const fourPiece = (member: AgentRunMember) =>
  readRunSets(member.sets).find(({ pieces }) => pieces === 4)?.key

const sameConstellations = (a: AgentRun, b: AgentRun) =>
  a.members.length === b.members.length &&
  a.members.every(
    ({ key }) =>
      b.members.some((member) => member.key === key) &&
      (a.constellations[key] ?? 0) === (b.constellations[key] ?? 0)
  )

/**
 * Damage dealers wearing a team-buff set while a member dealing much less could hold it, and
 * whether a Full run of the same team at the same constellations has tried the dealer out of it (the
 * set on someone else, or left out)
 */
export function setPlacementReview(
  run: AgentRun,
  runs: readonly AgentRun[]
): SetPlacement[] {
  const others = runs.filter(
    (other) =>
      other.runId !== run.runId &&
      other.db === run.db &&
      other.teamId === run.teamId &&
      other.search === 'full' &&
      sameConstellations(run, other)
  )
  return run.members.flatMap((holder): SetPlacement[] => {
    const set = fourPiece(holder)
    if (
      !set ||
      !TEAM_BUFF_SETS.has(set) ||
      holder.sharePercent < DEALER_PERCENT
    )
      return []
    const couldHold = run.members
      .filter(
        (member) =>
          member.key !== holder.key &&
          member.sharePercent < DEALER_PERCENT &&
          member.sharePercent <= holder.sharePercent / 2
      )
      .sort((a, b) => a.sharePercent - b.sharePercent)
      .map(({ key }) => key)
    if (!couldHold.length) return []
    const tries = others.flatMap((other) => {
      const was = other.members.find(({ key }) => key === holder.key)
      const moved = other.members.find(
        (member) => member.key !== holder.key && fourPiece(member) === set
      )
      return was && fourPiece(was) !== set
        ? [{ run: other, wornBy: moved?.key ?? null }]
        : []
    })
    const where = (wornBy: string | null) =>
      wornBy ? `with ${set} on ${wornBy}` : `without ${set}`
    const best = tries.sort((a, b) => (b.run.dps ?? 0) - (a.run.dps ?? 0))[0]
    const share = `${holder.key} deals ${holder.sharePercent}% of the team's damage and wears ${set}, a team buff`
    if (!best)
      return [
        {
          set,
          wornBy: holder.key,
          sharePercent: holder.sharePercent,
          couldHold,
          verdict: 'untested',
          note: `${share}, while ${couldHold.join(' and ')} deal${couldHold.length > 1 ? '' : 's'} much less: no Full run of this team at these constellations has tried ${holder.key} out of it. Run it again with ${set} on one that triggers it and a damage set on ${holder.key} (team_options requireSet) before reporting this number.`,
        },
      ]
    const vsPercent =
      best.run.dps && run.dps
        ? +(((best.run.dps - run.dps) / run.dps) * 100).toFixed(1)
        : null
    const beaten = (best.run.dps ?? 0) > (run.dps ?? 0)
    return [
      {
        set,
        wornBy: holder.key,
        sharePercent: holder.sharePercent,
        couldHold,
        verdict: beaten ? 'beaten' : 'held',
        tried: {
          runId: best.run.runId,
          wornBy: best.wornBy,
          dps: best.run.dps,
          vsPercent,
        },
        note: beaten
          ? `${share}. ${best.run.runId}, ${where(best.wornBy)}, beat this run by ${vsPercent}%: report that run.`
          : `${share}. ${best.run.runId}, ${where(best.wornBy)}, did ${vsPercent}%: this placement held.`,
      },
    ]
  })
}
