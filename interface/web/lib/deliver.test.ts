import { expect, test } from 'vitest'
import { deliver, type Line } from './deliver.js'

/** A line whose time passes only while somebody waits. */
function lineOf(online: () => boolean): Line & { readonly waits: number[] } {
  let at = 0
  const waits: number[] = []
  return {
    waits,
    online,
    now: () => at,
    wait: async (ms) => {
      waits.push(ms)
      at += ms
    },
  }
}
const lost = () => Promise.reject(new TypeError('Failed to fetch'))

test('RT-4 I2 an act whose answer was lost goes out again until the server answers', async () => {
  let tries = 0
  const line = lineOf(() => true)
  const answer = await deliver(() => {
    tries += 1
    return tries < 3 ? lost() : Promise.resolve('stands')
  }, line)
  expect(answer).toBe('stands')
  expect(line.waits).toEqual([500, 1_000])
})

test('RT-4 an act that finds no server for a minute fails, and a refusal fails at once', async () => {
  const line = lineOf(() => true)
  await expect(deliver(lost, line)).rejects.toThrow('Failed to fetch')
  expect(line.waits.reduce((sum, ms) => sum + ms, 0)).toBe(60_000)
  const calm = lineOf(() => true)
  await expect(
    deliver(() => Promise.reject(new Error('request failed: 409')), calm)
  ).rejects.toThrow('409')
  expect(calm.waits).toEqual([])
})

test('RT-4 an act waits as long as the device has no connection, and goes out when it is back', async () => {
  let online = false
  const line = lineOf(() => online)
  let tries = 0
  const answer = await deliver(() => {
    tries += 1
    online = tries > 5
    return tries < 8 ? lost() : Promise.resolve('stands')
  }, line)
  expect(answer).toBe('stands')
  expect(line.now()).toBeGreaterThan(5 * 60_000)
})
