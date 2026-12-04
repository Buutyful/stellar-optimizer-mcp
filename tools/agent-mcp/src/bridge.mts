import { randomUUID } from 'node:crypto'
import { type WebSocket, WebSocketServer } from 'ws'

/**
 * The local WebSocket the site's tab connects to (apps/frontend AgentBridge). Only pages served
 * from `origins` may connect, and only on this machine; the last tab to connect is the one driven
 * (the one before it is told so and waits until it is looked at again).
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

const REPLACED = 4000
const MAX_PAYLOAD = 16 * 1024 * 1024

const log = (...parts: unknown[]) => console.error('[stellar-agent]', ...parts)

export function startBridge(options: BridgeOptions) {
  let tab: { socket: WebSocket; href?: string } | undefined
  let listenError: string | undefined
  const pending = new Map<string, Pending>()
  const waiting = new Set<() => void>()

  const server = new WebSocketServer({
    host: options.host,
    port: options.port,
    maxPayload: MAX_PAYLOAD,
    verifyClient: ({ origin }: { origin: string }) =>
      options.origins.includes(origin),
  })
  server.on('listening', () =>
    log(`bridge listening on ws://${options.host}:${options.port}`)
  )
  server.on('error', (error: NodeJS.ErrnoException) => {
    listenError =
      error.code === 'EADDRINUSE'
        ? `Port ${options.port} is in use: another agent session's Stellar MCP server is probably running. Close it, or set STELLAR_AGENT_PORT (and localStorage agentBridge = "ws://127.0.0.1:<port>" in the site).`
        : error.message
    log('bridge error:', listenError)
  })
  server.on('connection', (socket: WebSocket) => {
    if (tab) tab.socket.close(REPLACED, 'Another tab took over')
    const current: { socket: WebSocket; href?: string } = { socket }
    tab = current
    log('tab connected')
    for (const wake of waiting) wake()
    socket.on('message', (data) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>
      } catch {
        return
      }
      if (message['type'] === 'hello') {
        current.href = String(message['href'] ?? '')
        return
      }
      if (message['type'] !== 'result') return
      const id = String(message['id'])
      const call = pending.get(id)
      if (!call) return
      pending.delete(id)
      clearTimeout(call.timer)
      if (message['ok']) call.resolve(message['value'])
      else call.reject(new BridgeError(String(message['error'])))
    })
    socket.on('close', () => {
      if (tab === current) tab = undefined
      for (const [id, call] of pending)
        if (call.socket === socket) {
          pending.delete(id)
          clearTimeout(call.timer)
          call.reject(
            new BridgeError(
              'The Stellar Optimizer tab closed or reloaded before it answered'
            )
          )
        }
      log('tab disconnected')
    })
  })

  const waitForTab = () =>
    new Promise<boolean>((resolve) => {
      if (tab) return resolve(true)
      const wake = () => {
        clearTimeout(timer)
        waiting.delete(wake)
        resolve(!!tab)
      }
      const timer = setTimeout(wake, options.connectWaitMs)
      waiting.add(wake)
    })

  async function call(
    command: string,
    args: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    if (listenError) throw new BridgeError(listenError)
    if (!(await waitForTab()) || !tab)
      throw new BridgeError(
        `No Stellar Optimizer tab is connected. Ask the user to open the site (${options.origins[0]}/), started with "yarn nx serve frontend" in the stellar-optimizer-mcp folder, and keep the tab open.`
      )
    const { socket } = tab
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(
          new BridgeError(
            `The tab did not answer "${command}" within ${Math.round(timeoutMs / 1000)} s`
          )
        )
      }, timeoutMs)
      pending.set(id, { socket, resolve, reject, timer })
      socket.send(JSON.stringify({ type: 'call', id, command, args }))
    })
  }

  return {
    call,
    status: () => ({
      listening: !listenError,
      listenError,
      url: `ws://${options.host}:${options.port}`,
      tabConnected: !!tab,
      tab: tab?.href,
    }),
    close: () => server.close(),
  }
}

export type Bridge = ReturnType<typeof startBridge>
