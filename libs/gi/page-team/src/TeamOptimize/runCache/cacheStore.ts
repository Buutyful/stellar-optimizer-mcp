import type { SolveMemoEntry } from '@genshin-optimizer/engine/optimizers/team'
import type {
  ArtifactSlotKey,
  CharacterKey,
} from '@genshin-optimizer/gi/consts'
import type { ICharacterTalent } from '@genshin-optimizer/gi/schema'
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

/** A member's build a run found, for later runs to start from, and what it was found with */
export interface LibraryBuild {
  /** `${db}|${fingerprint}|${characterKey}` */
  id: string
  /** The database it is from (`ArtCharDatabase.dbIndex`): its artifact and weapon ids */
  db: number
  characterKey: CharacterKey
  /** The other members, sorted */
  teammates: CharacterKey[]
  constellation: number
  level: number
  ascension: number
  talent: ICharacterTalent
  rotationText?: string
  /** The member's set rules (`setRuleKey`) */
  requireSet: string
  artifactIds: Partial<Record<ArtifactSlotKey, string>>
  weaponId?: string
  teamDps: number
  memberDps: number
  fingerprint: string
  foundAt: number
}

/** Where the run cache keeps its entries: this browser's IndexedDB, or memory */
export interface RunCacheStore {
  getRun(fingerprint: string): Promise<CachedRun | undefined>
  putRun(entry: CachedRun): Promise<void>
  /** Keeps the better of a build and the one already kept under its id */
  putBuilds(builds: LibraryBuild[]): Promise<void>
  getBuilds(db: number, characterKey: CharacterKey): Promise<LibraryBuild[]>
  /** The solves kept for an engine version (`exportSolveMemo`), oldest first */
  getMemo(engineVersion: string): Promise<SolveMemoEntry[]>
  /** Keeps these solves for an engine version, and none for another */
  putMemo(engineVersion: string, entries: SolveMemoEntry[]): Promise<void>
  clear(): Promise<void>
}

/** The results kept: the least recently used go first */
export const MAX_CACHED_RUNS = 100
/** The builds kept per character (`buildsToDrop`) */
export const MAX_BUILDS_PER_CHARACTER = 30

const contextOf = ({ teammates, constellation }: LibraryBuild) =>
  `${teammates.join()}|${constellation}`

/**
 * One character's builds past `max` to drop: the best for each context (teammates and
 * constellation) stays, then the latest
 */
export function buildsToDrop(
  builds: LibraryBuild[],
  max = MAX_BUILDS_PER_CHARACTER
): LibraryBuild[] {
  if (builds.length <= max) return []
  const latest = [...builds].sort((a, b) => b.foundAt - a.foundAt)
  const best = new Map<string, LibraryBuild>()
  for (const build of latest) {
    const known = best.get(contextOf(build))
    if (!known || build.teamDps > known.teamDps)
      best.set(contextOf(build), build)
  }
  const kept = new Set(
    [...best.values()].sort((a, b) => b.foundAt - a.foundAt).slice(0, max)
  )
  for (const build of latest) {
    if (kept.size >= max) break
    kept.add(build)
  }
  return builds.filter((build) => !kept.has(build))
}

const better = (build: LibraryBuild, known: LibraryBuild | undefined) =>
  !known || build.teamDps >= known.teamDps

export function memoryRunCacheStore(
  max = MAX_CACHED_RUNS,
  maxBuilds = MAX_BUILDS_PER_CHARACTER
): RunCacheStore {
  const runs = new Map<string, CachedRun>()
  const builds = new Map<string, LibraryBuild>()
  let memo: { engineVersion: string; entries: SolveMemoEntry[] } | undefined
  const buildsOf = (db: number, characterKey: CharacterKey) =>
    [...builds.values()].filter(
      (build) => build.db === db && build.characterKey === characterKey
    )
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
    async putBuilds(next) {
      for (const build of next)
        if (better(build, builds.get(build.id))) builds.set(build.id, build)
      for (const { db, characterKey } of next)
        for (const old of buildsToDrop(buildsOf(db, characterKey), maxBuilds))
          builds.delete(old.id)
    },
    async getBuilds(db, characterKey) {
      return buildsOf(db, characterKey)
    },
    async getMemo(engineVersion) {
      return memo?.engineVersion === engineVersion ? memo.entries : []
    },
    async putMemo(engineVersion, entries) {
      memo = { engineVersion, entries }
    },
    async clear() {
      runs.clear()
      builds.clear()
      memo = undefined
    },
  }
}

/**
 * Its own IndexedDB database, apart from the app's: not exported with it, not synced between
 * tabs, cleared on its own
 */
const DB_NAME = 'stellar-opt-cache'
const DB_VERSION = 3
const RUNS = 'runs'
const BUILDS = 'builds'
const MEMO = 'memo'
const BY_CHARACTER = 'character'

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
      if (!db.objectStoreNames.contains(BUILDS))
        db.createObjectStore(BUILDS, { keyPath: 'id' }).createIndex(
          BY_CHARACTER,
          ['db', 'characterKey']
        )
      if (!db.objectStoreNames.contains(MEMO))
        db.createObjectStore(MEMO, { keyPath: 'engineVersion' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('The run cache is blocked'))
  })
}

export function indexedDbRunCacheStore(
  max = MAX_CACHED_RUNS,
  maxBuilds = MAX_BUILDS_PER_CHARACTER
): RunCacheStore {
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
    async putBuilds(next) {
      const transaction = (await db()).transaction(BUILDS, 'readwrite')
      const builds = transaction.objectStore(BUILDS)
      for (const build of next) {
        const known = (await settled(builds.get(build.id))) as
          | LibraryBuild
          | undefined
        if (better(build, known)) builds.put(build)
      }
      const characters = new Map(
        next.map(({ db, characterKey }) => [
          `${db}|${characterKey}`,
          [db, characterKey],
        ])
      )
      for (const key of characters.values()) {
        const kept = (await settled(
          builds.index(BY_CHARACTER).getAll(key)
        )) as LibraryBuild[]
        for (const old of buildsToDrop(kept, maxBuilds)) builds.delete(old.id)
      }
      await committed(transaction)
    },
    async getBuilds(dbIndex, characterKey) {
      const transaction = (await db()).transaction(BUILDS, 'readonly')
      return (await settled(
        transaction
          .objectStore(BUILDS)
          .index(BY_CHARACTER)
          .getAll([dbIndex, characterKey])
      )) as LibraryBuild[]
    },
    async getMemo(engineVersion) {
      const transaction = (await db()).transaction(MEMO, 'readonly')
      const kept = (await settled(
        transaction.objectStore(MEMO).get(engineVersion)
      )) as { entries: SolveMemoEntry[] } | undefined
      return kept?.entries ?? []
    },
    async putMemo(engineVersion, entries) {
      const transaction = (await db()).transaction(MEMO, 'readwrite')
      const memo = transaction.objectStore(MEMO)
      memo.clear()
      memo.put({ engineVersion, entries })
      await committed(transaction)
    },
    async clear() {
      const transaction = (await db()).transaction(
        [RUNS, BUILDS, MEMO],
        'readwrite'
      )
      for (const name of [RUNS, BUILDS, MEMO])
        transaction.objectStore(name).clear()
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
