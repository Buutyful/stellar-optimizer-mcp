import { stepHead, writtenSteps } from '@genshin-optimizer/engine/sim'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'

/** What an action does, for its colour on the page */
export type ActionKind = 'skill' | 'burst' | 'attack' | 'move' | 'other'

export interface RotationAction {
  /** As written, without a group's count ("N5 D" for "2[N5 D]") */
  text: string
  kind: ActionKind
  /** A group played this many times ("2[N5 D]") */
  times?: number
  /** Played only when ready ("E?") */
  optional: boolean
  /** A group's actions ("N5", "D" in "2[N5 D]") */
  items?: RotationAction[]
}

export interface RotationStepView {
  /** The member, when the step names one of the team */
  key?: string
  /** The name as written */
  name: string
  actions: RotationAction[]
}

export interface RotationView {
  steps: RotationStepView[]
  /** The member the rotation loops back to (a last step with no actions) */
  loopsTo?: string
}

function kindOf(text: string): ActionKind {
  const t = text.replace(/^\[/, '')
  if (/^(h|t)?E/i.test(t)) return 'skill'
  if (/^Q/i.test(t)) return 'burst'
  if (/^(N\d|CA|C\d|CF|HP|LP|P\b|P\d)/i.test(t)) return 'attack'
  if (/^(D|J|W|WK|OUT)/i.test(t)) return 'move'
  return 'other'
}

function actionsOf(rest: string): RotationAction[] {
  // (a group "2[N5 D]" stays whole; notes in parentheses are left out, as the simulator does)
  const tokens = rest.match(/\d*\[[^\]]*\][^\s]*|\([^)]*\)|\S+/g) ?? []
  return tokens
    .filter((token) => !token.startsWith('('))
    .map((token) => {
      const group = token.match(/^(\d*)\[([^\]]*)\](.*)$/)
      if (group) {
        const inner = group[2].trim()
        return {
          text: `${inner}${group[3]}`,
          kind: kindOf(inner),
          ...(Number(group[1]) > 1 ? { times: Number(group[1]) } : {}),
          optional: group[3].startsWith('?'),
          items: actionsOf(inner),
        }
      }
      return { text: token, kind: kindOf(token), optional: token.includes('?') }
    })
}

/** A written rotation as steps to draw: who acts and their actions as written */
export function rotationView(
  text: string,
  members: readonly { key: string; name: string }[]
): RotationView {
  const rotationMembers = members.map((m) => ({
    characterKey: m.key as CharacterKey,
    name: m.name,
  }))
  const parts = writtenSteps(text, rotationMembers)
  const steps: RotationStepView[] = []
  let loopsTo: string | undefined
  parts.forEach((part, i) => {
    const head = stepHead(part, rotationMembers)
    if (!head) {
      const [name = '', ...rest] = part.split(/\s+/)
      steps.push({ name, actions: actionsOf(rest.join(' ')) })
      return
    }
    const actions = actionsOf(head.rest)
    if (!actions.length && i === parts.length - 1) {
      loopsTo = head.characterKey
      return
    }
    steps.push({ key: head.characterKey, name: head.name, actions })
  })
  return { steps, ...(loopsTo ? { loopsTo } : {}) }
}
