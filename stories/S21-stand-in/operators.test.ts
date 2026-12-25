import { expect, test } from 'vitest'
import { storyOperators } from '../../tools/harness/suite.js'
import { DANA, fields, LIN, OKAFOR, PEOPLE, versioning } from '../example-flow.js'
import { golden, requires, STEP } from './scenario.js'

// Issue #318, STORIES.md Fuzzy paths: the eight variation operators over the
// S21 golden path. The runner generates every variant and checks it against
// the oracles.

const operators = storyOperators({ golden, people: PEOPLE, requires, fields, versioning })

test('#318 the Actor operator does each S21 step as each person of the cast (S21)', async () => {
  const variants = await operators.actor()
  expect(variants).toHaveLength(golden.steps.length * PEOPLE.length)
  const may = (index: number) =>
    variants
      .filter((variant) => variant.stepIndex === index && variant.expected === 'reached')
      .map((variant) => variant.actor)
  expect(may(STEP.okaforIsAway)).toEqual([DANA, OKAFOR])
  expect(may(STEP.linClaims)).toEqual([OKAFOR, LIN])
  expect(may(STEP.linApproves)).toEqual([OKAFOR, LIN])
  expect(may(STEP.okaforIsBack)).toEqual([DANA, OKAFOR])
}, 120_000)

test('#318 the Duplicate operator sends each S21 step twice without changing the end state (S21)', async () => {
  await operators.duplicate()
}, 120_000)

test('#318 the Race operator adds a competing action at each S21 step (S21)', () => {
  expect(operators.race()).toHaveLength(golden.steps.length * (PEOPLE.length - 1))
}, 120_000)

test('#318 the Fault operator interrupts the S21 path at each step boundary (S21)', () => {
  expect(operators.fault()).toHaveLength(golden.steps.length)
}, 120_000)

test('#318 the Offline operator does the S21 steps without a connection and reconnects (S21)', async () => {
  expect(await operators.offline()).toHaveLength(golden.steps.length)
}, 120_000)

test('#318 the Clock operator moves the clock at each S21 step (S21)', async () => {
  expect(await operators.clock()).toHaveLength(golden.steps.length * 3)
}, 120_000)

test('#318 the Data operator generates valid and invalid data for each S21 field (S21)', async () => {
  expect(await operators.data()).toHaveLength(fields.length * 2)
}, 120_000)

test('#318 the Version operator publishes a new version at each S21 step boundary (S21)', async () => {
  expect(await operators.version()).toHaveLength(golden.steps.length)
}, 120_000)
