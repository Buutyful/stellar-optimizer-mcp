import { announcingBackend } from './appStorage'
import { DBCachedStorage, type KVBatch } from './DBCachedStorage'

/** A tab's storage saving through `announcingBackend`: what it told the other tabs, and wrote */
function tab() {
  const events: string[] = []
  const writes: KVBatch[] = []
  let storage: DBCachedStorage | undefined
  const backend = announcingBackend(
    {
      write: async (batch) => {
        events.push('write')
        writes.push(batch)
      },
    },
    () => events.push('announce'),
    () => !!storage?.stopped,
    (key) => key === 'extraDatabase_1'
  )
  storage = new DBCachedStorage([['team_1', '{"a":1}']], backend)
  return { storage, events, writes }
}

describe('a tab tells the others as it saves, not as it opens', () => {
  it('tells nothing while it only reads, or sets what is already there', async () => {
    const { storage, events } = tab()
    storage.getString('team_1')
    storage.setString('team_1', '{"a":1}')
    await storage.flush()
    expect(events).toEqual([])
  })

  it('tells the other tabs before each save', async () => {
    const { storage, events, writes } = tab()
    storage.set('team_1', { a: 2 })
    await storage.flush()
    storage.set('team_2', { b: 1 })
    await storage.flush()
    expect(events).toEqual(['announce', 'write', 'announce', 'write'])
    expect(writes.map((w) => w.entries.map(([key]) => key))).toEqual([
      ['team_1'],
      ['team_2'],
    ])
  })

  it('saves what it changed when stopped, without telling the tab that stopped it', async () => {
    const { storage, events, writes } = tab()
    storage.set('team_1', { a: 3 })
    await storage.stop()
    storage.set('team_1', { a: 4 })
    await storage.flush()
    expect(events).toEqual(['write'])
    expect(writes).toHaveLength(1)
  })

  it('tells nothing for the active database’s own copy alone, as a tab opens', async () => {
    const { storage, events } = tab()
    storage.setString('extraDatabase_1', 'copy')
    await storage.flush()
    storage.setString('extraDatabase_1', 'newer copy')
    storage.set('team_1', { a: 5 })
    await storage.flush()
    expect(events).toEqual(['write', 'announce', 'write'])
  })
})
