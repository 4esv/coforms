import { expect, test } from 'vitest'
import { storyOperators } from '../../tools/harness/suite.js'
import { fields, OKAFOR, PEOPLE, PRIYA } from '../example-flow.js'
import { golden, requires, STEP, versioning } from './scenario.js'

// S18, STORIES.md Fuzzy paths: the eight variation operators over the S18
// golden path. The runner generates every variant and checks it against the
// oracles.

const operators = storyOperators({ golden, people: PEOPLE, requires, fields, versioning })

test('S18 the Actor operator does each S18 step as each person of the cast (S18)', async () => {
  const variants = await operators.actor()
  expect(variants).toHaveLength(golden.steps.length * PEOPLE.length)
  const may = (index: number) =>
    variants
      .filter((variant) => variant.stepIndex === index && variant.expected === 'reached')
      .map((variant) => variant.actor)
  expect(may(STEP.rejects)).toEqual([OKAFOR])
  expect(may(STEP.undoes)).toEqual([PRIYA, OKAFOR])
}, 120_000)

test('S18 the Duplicate operator sends the rejection twice without changing the end state (S18)', async () => {
  await operators.duplicate()
}, 120_000)

test('S18 the Race operator adds a competing action at each S18 step (S18)', () => {
  expect(operators.race()).toHaveLength(golden.steps.length * (PEOPLE.length - 1))
}, 120_000)

test('S18 the Fault operator interrupts the S18 path at each step boundary (S18)', () => {
  expect(operators.fault()).toHaveLength(golden.steps.length)
}, 120_000)

test('S18 the Offline operator does the S18 steps without a connection and reconnects (S18)', async () => {
  expect(await operators.offline()).toHaveLength(golden.steps.length)
}, 120_000)

test('S18 the Clock operator moves the clock at each S18 step (S18)', async () => {
  expect(await operators.clock()).toHaveLength(golden.steps.length * 3)
}, 120_000)

test('S18 the Data operator generates valid and invalid data for each S18 field (S18)', async () => {
  expect(await operators.data()).toHaveLength(fields.length * 2)
}, 120_000)

test('S18 the Version operator publishes a new version at each S18 step boundary (S18)', async () => {
  expect(await operators.version()).toHaveLength(golden.steps.length)
}, 120_000)
