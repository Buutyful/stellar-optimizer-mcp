import type { TeamOptRunState } from '../useTeamOptRun'

export type DoneRunState = Extract<TeamOptRunState, { type: 'done' }>

/** A run's result, kept under its fingerprint (`teamOptRunFingerprint`) */
export interface CachedRun {
  fingerprint: string
  engineVersion: string
  teamId: string
  state: DoneRunState
  createdAt: number
  lastUsedAt: number
}

/** Where the run cache keeps its entries: this browser's IndexedDB, or memory */
export interface RunCacheStore {
  getRun(fingerprint: string): Promise<CachedRun | undefined>
  putRun(entry: CachedRun): Promise<void>
  clear(): Promise<void>
}

/** The results kept: the least recently used go first */
export const MAX_CACHED_RUNS = 100

export function memoryRunCacheStore(max = MAX_CACHED_RUNS): RunCacheStore {
  const runs = new Map<string, CachedRun>()
  return {
    async getRun(fingerprint) {
      const entry = runs.get(fingerprint)
      if (entry) entry.lastUsedAt = Date.now()
      return entry
    },
    async putRun(entry) {
      runs.set(entry.fingerprint, entry)
      const oldest = [...runs.values()].sort(
        (a, b) => a.lastUsedAt - b.lastUsedAt
      )
      for (const old of oldest.slice(0, Math.max(0, runs.size - max)))
        runs.delete(old.fingerprint)
    },
    async clear() {
      runs.clear()
    },
  }
}

/**
 * Its own IndexedDB database, apart from the app's: not exported with it, not synced between
 * tabs, cleared on its own
 */
const DB_NAME = 'stellar-opt-cache'
const DB_VERSION = 1
const RUNS = 'runs'

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const committed = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(RUNS))
        db.createObjectStore(RUNS, { keyPath: 'fingerprint' }).createIndex(
          'lastUsedAt',
          'lastUsedAt'
        )
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('The run cache is blocked'))
  })
}

export function indexedDbRunCacheStore(max = MAX_CACHED_RUNS): RunCacheStore {
  let opened: Promise<IDBDatabase> | undefined
  const db = () => {
    opened ??= openCache().catch((error) => {
      opened = undefined
      throw error
    })
    return opened
  }
  return {
    async getRun(fingerprint) {
      const transaction = (await db()).transaction(RUNS, 'readwrite')
      const runs = transaction.objectStore(RUNS)
      const entry = (await settled(runs.get(fingerprint))) as
        | CachedRun
        | undefined
      if (entry) runs.put({ ...entry, lastUsedAt: Date.now() })
      await committed(transaction)
      return entry
    },
    async putRun(entry) {
      const transaction = (await db()).transaction(RUNS, 'readwrite')
      const runs = transaction.objectStore(RUNS)
      runs.put(entry)
      const count = await settled(runs.count())
      let extra = count - max
      if (extra > 0) {
        const cursors = runs.index('lastUsedAt').openCursor()
        cursors.onsuccess = () => {
          const cursor = cursors.result
          if (!cursor || extra <= 0) return
          cursor.delete()
          extra--
          cursor.continue()
        }
      }
      await committed(transaction)
    },
    async clear() {
      const transaction = (await db()).transaction(RUNS, 'readwrite')
      transaction.objectStore(RUNS).clear()
      await committed(transaction)
    },
  }
}

let store: RunCacheStore | undefined

export function runCacheStore(): RunCacheStore {
  store ??=
    typeof indexedDB === 'undefined'
      ? memoryRunCacheStore()
      : indexedDbRunCacheStore()
  return store
}

/** Tests: the store to use (undefined: the default again) */
export function setRunCacheStore(next: RunCacheStore | undefined) {
  store = next
}
