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
  /** Not written: the member's kit plays it by itself (what it is, for the page) */
  automatic?: string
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

type Members = readonly { key: string; name: string }[]

interface Automatic {
  text: string
  kind: ActionKind
  what: string
  /** Whether it plays at this step, from the step's written actions */
  plays: (actions: readonly RotationAction[]) => boolean
  /** It needs the loop before it: the first rotation does not play it */
  afterLoop?: boolean
}

/**
 * Actions a kit plays by itself, drawn where they happen.
 * - Danica's Entry Skill (Will to Protect) plays when she is swapped in with a full Will to
 *   Cleanse, so her loop writes only her Burst: pressing her Skill again would end her Royal Guard.
 * - Anastasya's Triumph plays when she is swapped in within 20 s of her Love Sealing ending: her
 *   Burst arms it and leaving the field starts it, so a support loop that leaves right after her
 *   Burst (`tE Q`) opens her next turn with it. A loop that stays on (`hE Q 2[N3 D]…`) spends it
 *   on a written Skill instead.
 */
const AUTOMATIC: Partial<Record<string, Automatic>> = {
  Danica: {
    text: 'E',
    kind: 'skill',
    what: 'Entry Skill: plays by itself when she is swapped in',
    plays: (actions) => !flat(actions).some((a) => a.kind === 'skill'),
  },
  Anastasya: {
    text: 'E',
    kind: 'skill',
    what: 'Triumph: plays by itself when she is swapped in, once the Love Sealing her last Burst left has ended',
    plays: (actions) => actions[actions.length - 1]?.kind === 'burst',
    afterLoop: true,
  },
}

/** Why the sources leave a member's Burst out, when they say */
const BURST_LEFT_OUT: Partial<Record<string, string>> = {
  Odette:
    'a long animation for its damage (KQM uses it from C4 or with her signature)',
  YaeMiko:
    "her Skill's totems deal her damage, as in the theorycrafters' calcs",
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

const flat = (actions: readonly RotationAction[]): RotationAction[] =>
  actions.flatMap((a) => [a, ...flat(a.items ?? [])])

const rotationMembersOf = (members: Members) =>
  members.map((m) => ({ characterKey: m.key as CharacterKey, name: m.name }))

/** An action the member's kit plays at this step by itself, when the step does not write it */
function automaticAt(
  key: string,
  actions: readonly RotationAction[],
  first: boolean
): RotationAction | undefined {
  const auto = AUTOMATIC[key]
  if (!auto || (first && auto.afterLoop) || !auto.plays(actions))
    return undefined
  return {
    text: auto.text,
    kind: auto.kind,
    optional: false,
    automatic: auto.what,
  }
}

/**
 * A written rotation as steps to draw: who acts and their actions as written, with the ones a kit
 * plays by itself (Danica's Entry Skill, Anastasya's Triumph) put where they happen. `first`: the
 * first rotation, which has no loop before it.
 */
export function rotationView(
  text: string,
  members: Members,
  { first = false }: { first?: boolean } = {}
): RotationView {
  const rotationMembers = rotationMembersOf(members)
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
    const auto = automaticAt(head.characterKey, actions, first)
    steps.push({
      key: head.characterKey,
      name: head.name,
      actions: auto ? [auto, ...actions] : actions,
    })
  })
  return { steps, ...(loopsTo ? { loopsTo } : {}) }
}

/**
 * What the first rotation plays apart from the loop: the opener's steps ahead of the loop's own
 * when it ends with them ("Danica E" before the loop), else the whole opener (`whole`). Nothing
 * when it is the loop itself.
 */
export function openerView(
  opener: string,
  loop: string,
  members: Members
): (RotationView & { whole: boolean }) | undefined {
  const rotationMembers = rotationMembersOf(members)
  const parts = (text: string) =>
    writtenSteps(text, rotationMembers).map((p) => p.replace(/\s+/g, ' '))
  const loopParts = parts(loop)
  // (a last step with a name alone only marks where the loop starts again)
  const last = loopParts[loopParts.length - 1]
  if (last && stepHead(last, rotationMembers)?.rest === '') loopParts.pop()
  const openerParts = parts(opener)
  if (!openerParts.length || openerParts.join('|') === loopParts.join('|'))
    return undefined
  const ahead = openerParts.length - loopParts.length
  const before =
    ahead > 0 && openerParts.slice(ahead).join('|') === loopParts.join('|')
  const shown = before ? openerParts.slice(0, ahead) : openerParts
  return {
    steps: rotationView(shown.join(' -> '), members, { first: true }).steps,
    whole: !before,
  }
}

/**
 * The members whose Burst the loop leaves out, with the sources' reason when there is one
 * (Odette's long animation)
 */
export function burstsLeftOut(view: RotationView) {
  const keys = [...new Set(view.steps.flatMap((s) => (s.key ? [s.key] : [])))]
  return keys
    .filter(
      (key) =>
        !view.steps.some(
          (s) =>
            s.key === key && flat(s.actions).some((a) => a.kind === 'burst')
        )
    )
    .map((key) => ({
      key,
      ...(BURST_LEFT_OUT[key] ? { why: BURST_LEFT_OUT[key] } : {}),
    }))
}
