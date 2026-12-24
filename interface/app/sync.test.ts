import { afterEach, expect, test, vi } from 'vitest'
import { openSync } from './sync.js'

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
