/**
 * The sensitivity table's worker (`backgroundSensitivity`) never starts beside a KQM run's or
 * pick's busy workers (one more worker beside them ran the tab out of memory): it waits for them,
 * and ends them before it starts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backgroundSensitivity } from '../sensitivityClient'

const pools = vi.hoisted(() => ({
  searchesBusy: false,
  buildersBusy: false,
  released: [] as string[],
}))
vi.mock('@genshin-optimizer/gi/solver', () => ({
  kqmWorkersBusy: () => pools.searchesBusy,
  releaseKqmWorkers: () => pools.released.push('searches'),
}))
vi.mock('../kqmBuildPool', () => ({
  kqmBuildersBusy: () => pools.buildersBusy,
  releaseKqmBuilders: () => pools.released.push('builders'),
}))
vi.mock('@genshin-optimizer/engine/team', () => ({
  databaseSnapshot: () => ({ key: 'snapshot', dbIndex: 1, entries: [] }),
}))

class FakeWorker {
  static made: FakeWorker[] = []
  posted: unknown[] = []
  terminated = false
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: unknown = null
  constructor() {
    FakeWorker.made.push(this)
    pools.released.push('worker')
  }
  postMessage(message: unknown) {
    this.posted.push(message)
  }
  terminate() {
    this.terminated = true
  }
}

const args = {
  teamId: 'team',
  gender: 'F',
  teamOpt: {},
  subject: { kqm: {} },
} as unknown as Parameters<typeof backgroundSensitivity>[1]
const start = () => {
  const on = { base: vi.fn(), job: vi.fn(), end: vi.fn() }
  const stop = backgroundSensitivity(
    {} as Parameters<typeof backgroundSensitivity>[0],
    args,
    [],
    on
  )
  return { on, stop }
}

describe('the sensitivity worker beside a KQM run', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    FakeWorker.made = []
    pools.searchesBusy = false
    pools.buildersBusy = false
    pools.released = []
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('starts at once when the run’s workers are idle, after ending them', () => {
    const { stop } = start()
    expect(stop).toBeTypeOf('function')
    expect(FakeWorker.made).toHaveLength(1)
    expect(pools.released).toEqual(['searches', 'builders', 'worker'])
    expect(FakeWorker.made[0].posted).toHaveLength(1)
  })

  it('waits while the run’s workers are busy, then ends them and starts', () => {
    pools.buildersBusy = true
    const { on } = start()
    vi.advanceTimersByTime(5_000)
    expect(FakeWorker.made).toHaveLength(0)
    pools.buildersBusy = false
    pools.searchesBusy = true
    vi.advanceTimersByTime(5_000)
    expect(FakeWorker.made).toHaveLength(0)
    pools.searchesBusy = false
    vi.advanceTimersByTime(1_000)
    expect(FakeWorker.made).toHaveLength(1)
    expect(pools.released).toEqual(['searches', 'builders', 'worker'])
    FakeWorker.made[0].onmessage?.({ data: { done: true } })
    expect(on.end).toHaveBeenCalledWith(undefined)
    expect(FakeWorker.made[0].terminated).toBe(true)
  })

  it('never starts when stopped while it waits', () => {
    pools.searchesBusy = true
    const { on, stop } = start()
    stop?.()
    pools.searchesBusy = false
    vi.advanceTimersByTime(10_000)
    expect(FakeWorker.made).toHaveLength(0)
    expect(on.end).not.toHaveBeenCalled()
  })

  it('reports an error when no worker can be made after waiting', () => {
    pools.buildersBusy = true
    const { on } = start()
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no workers')
        }
      }
    )
    pools.buildersBusy = false
    vi.advanceTimersByTime(1_000)
    expect(on.end).toHaveBeenCalledTimes(1)
    expect(on.end.mock.calls[0][0]).toBeInstanceOf(Error)
  })
})
