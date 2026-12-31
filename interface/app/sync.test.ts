import { afterEach, expect, test, vi } from 'vitest'
import { setClient } from '../client/client.js'
import { openSync, RETRY_MS } from './sync.js'

afterEach(() => vi.unstubAllGlobals())

test('I11 the next person on a device finds nothing of the one before, also in the same tab', async () => {
  /** A storage whose entries are its own keys, as `Object.keys` reads one of a browser. */
  const storage = (entries: Record<string, string>) =>
    Object.create(
      {
        removeItem(this: Record<string, string>, key: string) {
          delete this[key]
        },
        getItem: () => null,
        setItem: () => undefined,
      },
      Object.getOwnPropertyDescriptors(entries)
    ) as Record<string, string>
  const device = storage({ 'coforms.builder.travel': '{}', 'coforms.pref.theme': '"dark"' })
  const tab = storage({ 'coforms.trail': '{}', 'coforms.test.travel': '{}', another: '1' })
  vi.stubGlobal('localStorage', device)
  vi.stubGlobal('sessionStorage', tab)
  vi.stubGlobal('caches', { keys: async () => [] })
  vi.stubGlobal('window', { addEventListener: () => undefined })
  const sync = await openSync('ana')
  await sync.destroy()
  expect(Object.keys(device)).toEqual(['coforms.pref.theme'])
  expect(Object.keys(tab)).toEqual(['another'])
})

/** A page with a store of its own, and a server that answers as told. */
async function page(answer: () => Response | Promise<Response>) {
  const kept = new Map<string, string>()
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  }
  vi.stubGlobal('localStorage', store)
  vi.stubGlobal('sessionStorage', store)
  vi.stubGlobal('caches', { keys: async () => [] })
  vi.stubGlobal('window', { addEventListener: () => undefined })
  setClient({ baseUrl: 'https://forms.example', token: '' })
  const ended = vi.fn()
  const calls = vi.fn(answer)
  vi.stubGlobal('fetch', calls)
  const sync = await openSync('ana', ended)
  await sync.store?.enqueue({ id: 'op-1', type: 'draft.edited@1', payload: {} })
  return { sync, ended, calls }
}
const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('RT-3 I15 a session that ended loses no change: it waits on the device for the next sign-in', async () => {
  const { sync, ended } = await page(() => json({ error: 'there is no session' }, 401))
  expect(await sync.flush()).toBe(false)
  expect(ended).toHaveBeenCalledOnce()
  expect(await sync.store?.pending()).toHaveLength(1)
})

test('RT-5 what waits tries again by itself while the device says that it is online', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let up = false
    const { sync, calls } = await page(() => {
      if (!up) throw new TypeError('fetch failed')
      return json({ id: 'op-1' }, 201)
    })
    const flushed = vi.fn()
    sync.handle({ refused: () => undefined, flushed })
    expect(await sync.flush()).toBe(false)
    up = true
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    await vi.waitFor(() => expect(flushed).toHaveBeenCalledOnce())
    expect(calls).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3)
    expect(calls).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

test('RT-3 I15 a server that asks to wait is asked again, and the change is not lost', async () => {
  const { sync } = await page(() => json({ error: 'too many writes', code: 'rate-limited' }, 429))
  const refused = vi.fn()
  sync.handle({ refused, flushed: () => undefined })
  expect(await sync.flush()).toBe(false)
  expect(refused).not.toHaveBeenCalled()
  expect(await sync.store?.pending()).toHaveLength(1)
  await sync.destroy()
})
