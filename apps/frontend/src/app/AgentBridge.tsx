import { isDev } from '@genshin-optimizer/common/util'
import {
  DatabaseContext,
  useDatabase,
  useDBMeta,
} from '@genshin-optimizer/gi/db-ui'
import { useContext, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * The agent bridge: lets an AI agent (Claude Code, Codex…) drive this tab through the MCP server
 * in `tools/agent-mcp`. The tab connects to the server's local WebSocket and runs the commands it
 * sends (`gi/page-team/agent`) on this tab's database, so what the agent does shows on screen.
 * On in development; elsewhere only with localStorage `agentBridge` set to `1` (or a `ws://` URL).
 */
const DEFAULT_URL = 'ws://127.0.0.1:47821'
const SETTING_KEY = 'agentBridge'
const RETRY_MIN_MS = 2_000
const RETRY_MAX_MS = 10_000
/**
 * The server's close codes: another tab took over, or (for a tab in the Claude app's browser pane,
 * where Team optimize cannot run) a tab in a regular browser is driven
 */
const REPLACED = 4000
const STANDBY = 4001

interface AgentCall {
  type: 'call'
  id: string
  command: string
  args?: Record<string, unknown>
}

function bridgeUrl(): string | undefined {
  let setting: string | null = null
  try {
    setting = localStorage.getItem(SETTING_KEY)
  } catch {
    setting = null
  }
  if (setting === '0') return undefined
  if (setting?.startsWith('ws://')) return setting
  return setting === '1' || isDev ? DEFAULT_URL : undefined
}

function readCall(data: unknown): AgentCall | undefined {
  try {
    const call = JSON.parse(String(data)) as Partial<AgentCall>
    return call.type === 'call' &&
      typeof call.id === 'string' &&
      typeof call.command === 'string'
      ? (call as AgentCall)
      : undefined
  } catch {
    return undefined
  }
}

export function AgentBridge() {
  const database = useDatabase()
  const { setDatabase } = useContext(DatabaseContext)
  const { gender } = useDBMeta()
  const { i18n } = useTranslation(undefined, { useSuspense: false })
  const navigate = useNavigate()
  const location = useLocation()
  const state = { database, setDatabase, gender, i18n, navigate, location }
  const latest = useRef(state)
  latest.current = state

  useEffect(() => {
    const url = bridgeUrl()
    if (!url) return
    let socket: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = RETRY_MIN_MS
    let stopped = false
    let replaced = false

    const answer = async (ws: WebSocket, call: AgentCall) => {
      const reply = (body: Record<string, unknown>) => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ type: 'result', id: call.id, ...body }))
      }
      try {
        const { runAgentCommand, AgentCommandError } = await import(
          '@genshin-optimizer/gi/page-team/agent'
        )
        try {
          const value = await runAgentCommand(
            {
              database: latest.current.database,
              gender: latest.current.gender,
              i18n: latest.current.i18n,
              navigate: (path) => latest.current.navigate(path),
              route: () => latest.current.location.pathname,
              replaceDatabase: (next) =>
                latest.current.setDatabase(next.dbIndex - 1, next),
            },
            call.command,
            call.args ?? {}
          )
          reply({ ok: true, value: value ?? null })
        } catch (error) {
          if (!(error instanceof AgentCommandError))
            console.error('Agent command failed', call.command, error)
          reply({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      } catch (error) {
        console.error('Agent bridge could not load its commands', error)
        reply({
          ok: false,
          error: 'The site could not load the agent commands',
        })
      }
    }

    // (Team optimize keeps its worker warm longer while an agent drives the tab)
    const setConnected = (connected: boolean) =>
      import('@genshin-optimizer/gi/page-team/agent')
        .then(({ setAgentConnected }) => setAgentConnected(connected))
        .catch(() => {})
    const retry = () => {
      if (stopped || timer) return
      timer = setTimeout(connect, delay)
      delay = Math.min(delay * 2, RETRY_MAX_MS)
    }
    function connect() {
      timer = undefined
      if (stopped) return
      const ws = new WebSocket(url as string)
      socket = ws
      ws.onopen = () => {
        delay = RETRY_MIN_MS
        void setConnected(true)
        ws.send(
          JSON.stringify({
            type: 'hello',
            app: 'stellar-optimizer',
            href: window.location.href,
            userAgent: navigator.userAgent,
          })
        )
      }
      ws.onmessage = (event) => {
        const call = readCall(event.data)
        if (call) void answer(ws, call)
      }
      ws.onclose = (event) => {
        if (socket !== ws) return
        socket = undefined
        void setConnected(false)
        // Another tab took over: this one connects again once it is looked at
        if (event.code === REPLACED || event.code === STANDBY) replaced = true
        else retry()
      }
    }
    const onShown = () => {
      if (document.visibilityState !== 'visible' || !replaced) return
      replaced = false
      delay = RETRY_MIN_MS
      retry()
    }
    document.addEventListener('visibilitychange', onShown)
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onShown)
      socket?.close()
      void setConnected(false)
    }
  }, [])
  return null
}
