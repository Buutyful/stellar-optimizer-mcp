import type { PlayedPace, RotationPace } from '@genshin-optimizer/engine/team'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { TFunction } from 'i18next'
import { createContext, useContext } from 'react'

/**
 * A rotation's length as shown, seconds to 0.1: counted from the fight's start, that of the ones
 * after the first. The average, which the DPS divides by, is a rotation nobody plays.
 */
export function shownLength(seconds: number, pace?: RotationPace): number
export function shownLength(
  seconds: number | undefined,
  pace?: RotationPace
): number | undefined
export function shownLength(seconds: number | undefined, pace?: RotationPace) {
  return pace ? Math.round(pace.loop * 10) / 10 : seconds
}

const isApart = ({ first, loop }: RotationPace) =>
  first.toFixed(1) !== loop.toFixed(1)

/** What is to say of the first rotation, where it is not as long as the others */
export const firstLength = (pace?: RotationPace) =>
  pace && isApart(pace) ? pace.first.toFixed(1) : undefined

export const paceInfo = (t: TFunction, pace?: RotationPace) =>
  pace &&
  isApart(pace) &&
  t('page_team:teamOpt.rotationTime.paceInfo', {
    defaultValue:
      'The first rotation takes {{first}} s, the ones after it {{loop}} s. The DPS counts them all.',
    first: pace.first.toFixed(1),
    loop: pace.loop.toFixed(1),
  })

/** A picture's note on the first rotation */
export const firstRotationNote = (t: TFunction, pace?: RotationPace) => {
  const seconds = firstLength(pace)
  return seconds
    ? t('page_team:teamOpt.kqm.share.firstSeconds', {
        defaultValue: 'First rotation {{seconds}}s',
        seconds,
      })
    : undefined
}

/** Each member's seconds on the field in a rotation as long as `shownLength` */
export const shownField = (played?: {
  pace?: PlayedPace
  fieldTime?: Partial<Record<CharacterKey, number>>
}) => played?.pace?.field ?? played?.fieldTime

/** The pace of the page's result, for one saved before it was kept (`useWrittenPace`) */
export const ResultPace = createContext<PlayedPace | undefined>(undefined)

/** What a result was played at: its own pace, else the page's */
export function usePacedPlay<
  T extends {
    pace?: PlayedPace
    fieldTime?: Partial<Record<CharacterKey, number>>
  },
>(played: T | undefined) {
  const filled = useContext(ResultPace)
  return { pace: played?.pace ?? filled, fieldTime: played?.fieldTime }
}
