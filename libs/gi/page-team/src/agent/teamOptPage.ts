import { useEffect, useRef } from 'react'
import type {
  TeamOptRunState,
  TeamOptStatus,
} from '../TeamOptimize/useTeamOptRun'

/**
 * The Team optimize pages on screen, for the agent bridge: how to start a page's run as its
 * Optimize gear dialog does, and what the run is doing. A page registers while it shows a team's
 * inventory mode; the agent's commands start runs and follow them through here.
 */
export interface AgentTeamOptPage {
  start: () => void
  state: () => TeamOptRunState
  progress: () => TeamOptStatus
}

const pages = new Map<string, AgentTeamOptPage>()
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of [...listeners]) listener()
}

export function useAgentTeamOptPage(
  teamId: string,
  active: boolean,
  start: () => void,
  state: TeamOptRunState,
  status: TeamOptStatus
) {
  const latest = useRef({ start, state, status })
  latest.current = { start, state, status }
  useEffect(() => {
    if (!active) return
    const page: AgentTeamOptPage = {
      start: () => latest.current.start(),
      state: () => latest.current.state,
      progress: () => latest.current.status,
    }
    pages.set(teamId, page)
    notify()
    return () => {
      if (pages.get(teamId) === page) pages.delete(teamId)
      // (after the commit: the page registering again in it is no leave)
      queueMicrotask(notify)
    }
  }, [teamId, active])
  // (every new run state, after the render that shows it)
  useEffect(notify, [state])
}

export const agentTeamOptPage = (teamId: string) => pages.get(teamId)

/** Calls `listener` whenever a page registers, leaves, or its run state changes */
export function followAgentTeamOptPages(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Resolves with `check`'s first defined answer, checked now and on every page change; undefined
 * after `timeoutMs`
 */
export function untilAgentTeamOpt<T>(
  check: () => T | undefined,
  timeoutMs: number
): Promise<T | undefined> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    const finish = (value: T | undefined) => {
      clearTimeout(timer)
      stop()
      resolve(value)
    }
    const first = check()
    if (first !== undefined) return resolve(first)
    stop = followAgentTeamOptPages(() => {
      const value = check()
      if (value !== undefined) finish(value)
    })
    timer = setTimeout(() => finish(undefined), timeoutMs)
  })
}
