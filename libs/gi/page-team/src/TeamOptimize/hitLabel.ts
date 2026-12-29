import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { i18n } from '@genshin-optimizer/gi/i18n'
import { resolveInfo, type TeamData } from '@genshin-optimizer/gi/ui'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { nodeText, type Translator } from './nodeText'

/** A hit as the simulation names it: in English (`label`), with its place in the sheets */
interface NamedHit {
  characterKey: CharacterKey
  path?: readonly string[]
  label: string
}
export type HitLabel = (hit: NamedHit) => string

/** Which of an attack's hits it is, or what gives it: "(2)", "(C6)", "(A1)" */
const mark = (label: string) => / (\((?:\d+|[CA]\d)\))$/.exec(label)?.[1] ?? ''

/** A hit's name as its sheet has it, in the language `tr` reads */
export function localHitLabel(
  teamData: TeamData | undefined,
  tr: Translator
): HitLabel {
  const names = new Map<string, string>()
  return (hit) => {
    const { characterKey, path, label } = hit
    const target = teamData?.[characterKey]?.target
    if (!path || !target) return label
    const key = `${characterKey}|${path.join('.')}|${label}`
    let name = names.get(key)
    if (name === undefined) {
      const node = target.getDisplayAt(path)
      const info = node?.info && resolveInfo(node.info)
      const text = [info?.name, info?.textSuffix]
        .map((part) => nodeText(part, tr).trim())
        .filter(Boolean)
        .join(' ')
      const which = mark(label)
      name = text
        ? which && !text.includes(which)
          ? `${text} ${which}`
          : text
        : label
      names.set(key, name)
    }
    return name
  }
}

/** Each hit's name in the site's language (the simulation's own in English) */
export function useHitLabel(teamData: TeamData | undefined): HitLabel {
  const members = Object.keys(teamData ?? {})
  useTranslation(
    [
      'sheet',
      'sheet_gen',
      'weaponNames_gen',
      'artifactNames_gen',
      ...members.flatMap((ck) => [`char_${ck}`, `char_${ck}_gen`]),
    ],
    { useSuspense: false }
  )
  const { language } = i18n
  const loaded = members.filter((ck) =>
    i18n.hasLoadedNamespace(`char_${ck}_gen`)
  ).length
  return useMemo(
    () =>
      language === 'en' || !language
        ? (hit) => hit.label
        : localHitLabel(
            teamData,
            (key, values) =>
              i18n.t(key, { ...values, defaultValue: '' }) as string
          ),
    [teamData, language, loaded]
  )
}
