import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { gather } from './gather.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('RT-1 the first sign of a change reads at once, and those close behind it read once more', () => {
  const run = vi.fn()
  const changed = gather(run, 200)
  changed.call()
  expect(run).toHaveBeenCalledTimes(1)
  changed.call()
  changed.call()
  expect(run).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(200)
  expect(run).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1_000)
  expect(run).toHaveBeenCalledTimes(2)
})

test('AS-2 nothing is read between the two writes of a decision', () => {
  const run = vi.fn()
  const changed = gather(run, 200)
  const release = changed.hold()
  changed.call()
  vi.advanceTimersByTime(1_000)
  expect(run).not.toHaveBeenCalled()
  release()
  release()
  expect(run).toHaveBeenCalledTimes(1)
})
