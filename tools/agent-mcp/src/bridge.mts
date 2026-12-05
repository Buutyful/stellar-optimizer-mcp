import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'

/**
 * The local WebSocket the site's tab connects to (apps/frontend AgentBridge). Only pages served
 * from `origins` may connect, and only on this machine.
 *
 * Several agent sessions can each run this server. The first to start owns the port (the hub):
 * the tab connects to it. The others (relays) connect to the hub as peers and pass their calls on
 * through it, so every session drives the same tab. When the hub stops, a relay takes the port
 * over and the others join it; the tab connects again on its own.
 *
 * The last tab to connect is the one driven (the one before it is told so and waits until it is
 * looked at again), except that a tab in the Claude app's browser pane, where Team optimize
 * cannot run, does not take over from a tab in a regular browser.
 */
export interface BridgeOptions {
  host: string
  port: number
  origins: string[]
  /** How long a call waits for a tab to connect */
  connectWaitMs: number
}

export class BridgeError extends Error {}

interface Pending {
  socket: WebSocket
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface Tab {
  socket: WebSocket
  href?: string
  userAgent?: string
}

export interface TabStatus {
  href?: string
  /** "Claude app browser pane": Team optimize cannot run there */
  browser?: string
}

export interface BridgeStatus {
  /** hub: owns the port, the tab connects here; relay: passes calls on to the hub of another session */
  role: 'hub' | 'relay' | 'starting'
  url: string
  /** Why this server can reach no tab, while that lasts */
  problem?: string
  tabConnected: boolean
  tab?: TabStatus
  /** Hub: how many other sessions' servers pass calls through it */
  relays?: number
}

/** A tab in the Claude desktop app's browser pane, which blocks the workers Team optimize nests */
export const isClaudePane = (userAgent: string | undefined) =>
  !!userAgent && /\bClaude\/\d/.test(userAgent)

/** Close codes the site knows: another tab took over, or a regular browser's tab is driven */
const REPLACED = 4000
const STANDBY = 4001
const PEER_PROTOCOL = 'stellar-agent-peer'
const MAX_PAYLOAD = 16 * 1024 * 1024
/** How long a new tab may take to say which browser it is in before it is driven anyway */
const HELLO_WAIT_MS = 2_000
const RETRY_LISTEN_MS = 5_000

const log = (...parts: unknown[]) => console.error('[stellar-agent]', ...parts)

const tabStatus = (tab: Tab | undefined): TabStatus | undefined =>
  tab && {
    href: tab.href,
    browser: isClaudePane(tab.userAgent)
      ? 'Claude app browser pane (Team optimize cannot run there)'
      : tab.userAgent
        ? 'browser'
        : undefined,
  }

export function startBridge(options: BridgeOptions) {
  const url = `ws://${options.host}:${options.port}`
  let role: BridgeStatus['role'] = 'starting'
  let problem: string | undefined
  let server: WebSocketServer | undefined
  let hub: WebSocket | undefined
  let tab: Tab | undefined
  let closed = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  /** Joins refused in a row (the hub went away between the port check and the join) */
  let quickRetries = 0
  const relays = new Set<WebSocket>()
  const pending = new Map<string, Pending>()
  const tabWaiters = new Set<() => void>()
  const roleWaiters = new Set<() => void>()

  const wakeAll = (waiters: Set<() => void>) => {
    for (const wake of [...waiters]) wake()
  }
  const setRole = (next: BridgeStatus['role'], why?: string) => {
    role = next
    problem = why
    wakeAll(roleWaiters)
  }

  /** Waits (up to `ms`) for `ready`, checked now and whenever `waiters` are woken */
  const until = (ready: () => boolean, waiters: Set<() => void>, ms: number) =>
    new Promise<boolean>((resolve) => {
      if (ready()) return resolve(true)
      const done = () => {
        clearTimeout(timer)
        waiters.delete(wake)
        resolve(ready())
      }
      const wake = () => {
        if (ready()) done()
      }
      const timer = setTimeout(done, ms)
      waiters.add(wake)
    })

  const settle = (id: string, ok: boolean, value: unknown) => {
    const call = pending.get(id)
    if (!call) return
    pending.delete(id)
    clearTimeout(call.timer)
    if (ok) call.resolve(value)
    else call.reject(new BridgeError(String(value)))
  }
  const failPending = (socket: WebSocket, message: string) => {
    for (const [id, call] of pending)
      if (call.socket === socket) {
        pending.delete(id)
        clearTimeout(call.timer)
        call.reject(new BridgeError(message))
      }
  }
  const send = (
    socket: WebSocket,
    message: Record<string, unknown>,
    timeoutMs: number,
    timeoutMessage: string
  ) => {
    const id = randomUUID()
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new BridgeError(timeoutMessage))
      }, timeoutMs)
      pending.set(id, { socket, resolve, reject, timer })
      socket.send(JSON.stringify({ ...message, id }))
    })
  }

  // ---- hub: the tab and other sessions' servers connect here ----

  function drive(next: Tab) {
    if (tab && tab !== next) tab.socket.close(REPLACED, 'Another tab took over')
    tab = next
    log(`tab connected${isClaudePane(next.userAgent) ? ' (Claude pane)' : ''}`)
    wakeAll(tabWaiters)
  }

  function acceptTab(socket: WebSocket) {
    const current: Tab = { socket }
    let decided = false
    const decide = () => {
      if (decided || socket.readyState !== WebSocket.OPEN) return
      decided = true
      clearTimeout(helloTimer)
      // (a pane tab stands by while a regular browser's tab is driven: it cannot optimize)
      if (
        tab &&
        isClaudePane(current.userAgent) &&
        !isClaudePane(tab.userAgent) &&
        tab.socket.readyState === WebSocket.OPEN
      ) {
        socket.close(STANDBY, 'A tab in a regular browser is driven')
        log('Claude pane tab left on standby: a browser tab is driven')
        return
      }
      drive(current)
    }
    const helloTimer = setTimeout(decide, HELLO_WAIT_MS)
    socket.on('message', (data) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      if (message['type'] === 'hello') {
        current.href = String(message['href'] ?? '')
        if (typeof message['userAgent'] === 'string')
          current.userAgent = message['userAgent']
        decide()
        return
      }
      if (message['type'] === 'result')
        settle(
          String(message['id']),
          !!message['ok'],
          message['ok'] ? message['value'] : message['error']
        )
    })
    socket.on('close', () => {
      clearTimeout(helloTimer)
      if (tab === current) {
        tab = undefined
        log('tab disconnected')
      }
      failPending(
        socket,
        'The Stellar Optimizer tab closed or reloaded before it answered'
      )
    })
  }

  function acceptRelay(socket: WebSocket) {
    relays.add(socket)
    log(`another session's server joined (${relays.size} now)`)
    const reply = (id: unknown, body: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ type: 'result', id, ...body }))
    }
    socket.on('message', async (data) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      const id = message['id']
      if (message['type'] === 'status')
        return reply(id, { ok: true, value: hubStatus() })
      if (message['type'] !== 'call') return
      try {
        const value = await callTab(
          String(message['command']),
          (message['args'] ?? {}) as Record<string, unknown>,
          Number(message['timeoutMs']) || 30_000
        )
        reply(id, { ok: true, value })
      } catch (error) {
        reply(id, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    })
    socket.on('close', () => relays.delete(socket))
  }

  const hubStatus = (): BridgeStatus => ({
    role: 'hub',
    url,
    tabConnected: !!tab,
    tab: tabStatus(tab),
    relays: relays.size,
  })

  async function callTab(
    command: string,
    args: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    if (!(await until(() => !!tab, tabWaiters, options.connectWaitMs)) || !tab)
      throw new BridgeError(
        `No Stellar Optimizer tab is connected. Ask the user to open the site (${options.origins[0]}/), started with "yarn nx serve frontend" in the stellar-optimizer-mcp folder, and keep the tab open (a tab that another one took over connects again once it is looked at).`
      )
    return send(
      tab.socket,
      { type: 'call', command, args },
      timeoutMs,
      `The tab did not answer "${command}" within ${Math.round(timeoutMs / 1000)} s`
    )
  }

  // ---- relay: another session's server owns the port ----

  function joinHub() {
    const socket = new WebSocket(url, PEER_PROTOCOL, {
      maxPayload: MAX_PAYLOAD,
    })
    let joined = false
    socket.on('open', () => {
      joined = true
      quickRetries = 0
      hub = socket
      setRole('relay')
      log(`port ${options.port} is another session's: passing calls through it`)
    })
    socket.on('message', (data) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      if (message['type'] === 'result')
        settle(
          String(message['id']),
          !!message['ok'],
          message['ok'] ? message['value'] : message['error']
        )
    })
    let refused = false
    socket.on('error', (error: NodeJS.ErrnoException) => {
      refused = error.code === 'ECONNREFUSED'
    })
    socket.on('close', () => {
      if (hub === socket) hub = undefined
      failPending(
        socket,
        "The other session's Stellar MCP server, which passed this call on, stopped before the tab answered: call again"
      )
      if (closed) return
      if (joined || (refused && quickRetries++ < 5)) {
        // (the hub stopped: take the port over, or join whoever did)
        setRole('starting')
        retryTimer = setTimeout(listen, joined ? 0 : 200)
        return
      }
      setRole(
        'starting',
        `Port ${options.port} is held by something that does not let this server share it: an older Stellar MCP server (restart that agent session's server, e.g. with Reconnect) or another program. This server takes the port over as soon as it is free; STELLAR_AGENT_PORT (with localStorage agentBridge = "ws://127.0.0.1:<port>" in the site) uses another one.`
      )
      log('bridge:', problem)
      retryTimer = setTimeout(listen, RETRY_LISTEN_MS)
    })
  }

  // ---- start: own the port, or join its owner ----

  function listen() {
    if (closed) return
    clearTimeout(retryTimer)
    const next = new WebSocketServer({
      host: options.host,
      port: options.port,
      maxPayload: MAX_PAYLOAD,
      verifyClient: ({
        origin,
        req,
      }: {
        origin: string
        req: IncomingMessage
      }) =>
        origin
          ? options.origins.includes(origin)
          : // (another session's server: browsers always send an Origin, so no page can pose as one)
            String(req.headers['sec-websocket-protocol'] ?? '')
              .split(',')
              .map((p) => p.trim())
              .includes(PEER_PROTOCOL),
    })
    next.on('listening', () => {
      server = next
      setRole('hub')
      log(`bridge listening on ${url}`)
    })
    next.on('error', (error: NodeJS.ErrnoException) => {
      next.close()
      if (server === next) server = undefined
      if (error.code === 'EADDRINUSE') return joinHub()
      setRole(
        'starting',
        `The bridge could not listen on ${url}: ${error.message}`
      )
      log('bridge error:', problem)
      retryTimer = setTimeout(listen, RETRY_LISTEN_MS)
    })
    next.on('connection', (socket) => {
      if (socket.protocol === PEER_PROTOCOL) acceptRelay(socket)
      else acceptTab(socket)
    })
  }
  listen()

  async function call(
    command: string,
    args: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    await until(() => role !== 'starting', roleWaiters, options.connectWaitMs)
    if (role === 'hub') return callTab(command, args, timeoutMs)
    if (role === 'relay' && hub)
      return send(
        hub,
        { type: 'call', command, args, timeoutMs },
        // (the hub waits for a tab, then for its answer)
        timeoutMs + options.connectWaitMs + 5_000,
        `The tab did not answer "${command}" within ${Math.round(timeoutMs / 1000)} s`
      )
    throw new BridgeError(
      problem ?? `The bridge is not ready yet on ${url}: try again`
    )
  }

  async function status(): Promise<BridgeStatus> {
    if (role === 'hub') return hubStatus()
    if (role === 'relay' && hub) {
      try {
        const hubSide = (await send(
          hub,
          { type: 'status' },
          5_000,
          "The other session's server did not answer"
        )) as BridgeStatus
        return { ...hubSide, role: 'relay', relays: undefined }
      } catch (error) {
        return {
          role,
          url,
          problem: error instanceof Error ? error.message : String(error),
          tabConnected: false,
        }
      }
    }
    return { role, url, problem, tabConnected: false }
  }

  return {
    call,
    status,
    close: () => {
      closed = true
      clearTimeout(retryTimer)
      hub?.close()
      // (the tab and other sessions' servers see the hub go, as on an exit)
      for (const client of server?.clients ?? []) client.terminate()
      server?.close()
    },
  }
}

export type Bridge = ReturnType<typeof startBridge>
