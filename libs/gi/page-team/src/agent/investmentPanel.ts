import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useEffect, useRef } from 'react'
import type {
  InvestmentPlan,
  InvestmentPlanProgress,
} from '../TeamOptimize/consInvestment'

/** A comparison's options as the panel's Options and budget buttons set them */
export interface AgentInvestmentOptions {
  /** Pulls (1 constellation or 1 signature refinement each), or every pull there is room for */
  budget?: number | 'all'
  /** The members whose pulls are compared (the others stay as they are) */
  members?: CharacterKey[]
  signatures?: boolean
  fourStars?: boolean
  autoAdapt?: boolean
  /** Play every set of copies up to the budget, and keep them all (the Team builder's data) */
  every?: boolean
}

/** What a comparison covers: each member's constellation and signature, from and up to */
export interface AgentInvestmentScope {
  keys: CharacterKey[]
  baseCons: number[]
  baseSig: number[]
  maxCons: number[]
  maxSig: number[]
  /** Pulls there is room for */
  room: number
  /** Pulls compared (the budget asked for, within the room) */
  budget: number
}

export interface AgentInvestmentView {
  running: boolean
  plan?: InvestmentPlan
  error?: string
  progress?: InvestmentPlanProgress
  scope: AgentInvestmentScope
  options: Required<Omit<AgentInvestmentOptions, 'members' | 'every'>> & {
    members: CharacterKey[]
  }
}

/**
 * A team's Investment comparison panel on screen (Team optimize's inventory mode), for the agent
 * bridge: starts a comparison as its Compare button does, with the options given, and shows it.
 * `done` settles with the plan, or why it stopped (undefined: stopped by another start).
 */
export interface AgentInvestmentPanel {
  start: (options: AgentInvestmentOptions) => {
    scope: AgentInvestmentScope
    done: Promise<InvestmentPlan | string | undefined>
  }
  view: () => AgentInvestmentView
}

const panels = new Map<string, AgentInvestmentPanel>()
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of [...listeners]) listener()
}

export function useAgentInvestmentPanel(
  teamId: string,
  active: boolean,
  start: AgentInvestmentPanel['start'],
  view: AgentInvestmentView
) {
  const latest = useRef({ start, view })
  latest.current = { start, view }
  useEffect(() => {
    if (!active) return
    const panel: AgentInvestmentPanel = {
      start: (options) => latest.current.start(options),
      view: () => latest.current.view,
    }
    panels.set(teamId, panel)
    notify()
    return () => {
      if (panels.get(teamId) === panel) panels.delete(teamId)
      queueMicrotask(notify)
    }
  }, [teamId, active])
  useEffect(notify, [view.running, view.plan, view.error])
}

export const agentInvestmentPanel = (teamId: string) => panels.get(teamId)

/**
 * Resolves with `check`'s first defined answer, checked now and whenever a panel registers, leaves
 * or its comparison changes; undefined after `timeoutMs`
 */
export function untilInvestmentPanel<T>(
  check: () => T | undefined,
  timeoutMs: number
): Promise<T | undefined> {
  return new Promise((resolve) => {
    const first = check()
    if (first !== undefined) return resolve(first)
    const listener = () => {
      const value = check()
      if (value === undefined) return
      clearTimeout(timer)
      listeners.delete(listener)
      resolve(value)
    }
    listeners.add(listener)
    const timer = setTimeout(() => {
      listeners.delete(listener)
      resolve(undefined)
    }, timeoutMs)
  })
}
