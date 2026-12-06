import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import { readRunSets, readRunWeapon } from '@genshin-optimizer/gi/ui'

export type IconKind = 'character' | 'weapon' | 'set'

/** Pictures a report shows, as data URLs by key (one missing: the page shows a placeholder) */
export type ReportIcons = Partial<Record<IconKind, Record<string, string>>>

/** The keys of the characters, weapons and sets these runs and comparisons show */
export function iconKeys(
  runs: readonly AgentRun[],
  comparisons: readonly AgentComparison[]
): Record<IconKind, string[]> {
  const character = new Set<string>()
  const weapon = new Set<string>()
  const set = new Set<string>()
  for (const run of runs)
    for (const member of run.members) {
      character.add(member.key)
      const held = readRunWeapon(member.weapon)
      if (held) weapon.add(held.key)
      for (const bonus of readRunSets(member.sets)) set.add(bonus.key)
    }
  for (const comparison of comparisons) {
    for (const key of comparison.keys) character.add(key)
    for (const key of comparison.signatures) if (key) weapon.add(key)
  }
  return { character: [...character], weapon: [...weapon], set: [...set] }
}

const DATA_URL = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/

/**
 * The pictures one page uses, each written once in its styles (a class per picture), however many
 * times the page shows it
 */
export class IconSheet {
  private readonly used = new Map<string, { name: string; url: string }>()

  constructor(private readonly icons: ReportIcons = {}) {}

  /** The class that shows the picture, or undefined when there is none */
  cls(kind: IconKind, key: string): string | undefined {
    const id = `${kind}:${key}`
    const known = this.used.get(id)
    if (known) return known.name
    const url = this.icons[kind]?.[key]
    if (!url || !DATA_URL.test(url)) return undefined
    const name = `i${this.used.size}`
    this.used.set(id, { name, url })
    return name
  }

  css() {
    return [...this.used.values()]
      .map(({ name, url }) => `.${name}{background-image:url("${url}")}`)
      .join('\n')
  }
}
