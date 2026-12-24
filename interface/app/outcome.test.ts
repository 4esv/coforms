import { expect, test } from 'vitest'
import { createOutcome } from './outcome.js'

test('#260 an outcome survives the re-read of the same change and ends with the next one', () => {
  const outcome = createOutcome()
  outcome.set('inst-1', 'Claimed')
  expect(outcome.show('inst-1', 3)).toBe('Claimed')
  // The channel re-reads the version the action produced.
  expect(outcome.show('inst-1', 3)).toBe('Claimed')
  expect(outcome.show('inst-1', 4)).toBeUndefined()
  expect(outcome.show('inst-1', 3)).toBeUndefined()
})

test('#260 an outcome never shows on another instance', () => {
  const outcome = createOutcome()
  outcome.set('inst-1', 'Claimed')
  expect(outcome.show('inst-2', 3)).toBeUndefined()
})
