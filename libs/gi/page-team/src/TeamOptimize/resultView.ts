import { useSyncExternalStore } from 'react'

/** How a result is shown: its tiles (art, builds), or the simple theorycrafting sheet */
export type ResultView = 'tiles' | 'sheet'

const VIEW_KEY = 'teamOpt.resultView'
const listeners = new Set<() => void>()
let cached: ResultView | undefined

function load(): ResultView {
  try {
    return globalThis.localStorage?.getItem(VIEW_KEY) === 'sheet'
      ? 'sheet'
      : 'tiles'
  } catch {
    return 'tiles'
  }
}

const read = () => {
  cached ??= load()
  return cached
}

function setResultView(view: ResultView) {
  cached = view
  try {
    if (view === 'tiles') globalThis.localStorage?.removeItem(VIEW_KEY)
    else globalThis.localStorage?.setItem(VIEW_KEY, view)
  } catch {
    // (restricted storage: kept for this visit)
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    if (e.key !== VIEW_KEY && e.key !== null) return
    cached = load()
    listener()
  }
  globalThis.window?.addEventListener?.('storage', onStorage)
  return () => {
    listeners.delete(listener)
    globalThis.window?.removeEventListener?.('storage', onStorage)
  }
}

/** The player's result view, kept in this browser for every team */
export function useResultView(): [ResultView, (view: ResultView) => void] {
  return [useSyncExternalStore(subscribe, read, () => 'tiles'), setResultView]
}
