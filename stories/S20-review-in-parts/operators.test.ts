import { expect, test } from 'vitest'
import { storyOperators } from '../../tools/harness/suite.js'
import { ANA, fields, LEE, LIN, OKAFOR, PEOPLE, PRIYA } from '../example-flow.js'
import { golden, requires, STEP, versioning } from './scenario.js'

// Issue #317, STORIES.md Fuzzy paths: the eight variation operators over the
// S20 golden path. The runner generates every variant and checks it against
// the oracles.

const operators = storyOperators({ golden, people: PEOPLE, requires, fields, versioning })

test('#317 the Actor operator does each S20 step as each person of the cast (S20)', async () => {
  const variants = await operators.actor()
  expect(variants).toHaveLength(golden.steps.length * PEOPLE.length)
  const may = (index: number) =>
    variants
      .filter((variant) => variant.stepIndex === index && variant.expected === 'reached')
      .map((variant) => variant.actor)
  // A decision names its part, so only the people of that part can make it.
  expect(may(STEP.leeForFinance)).toEqual([LIN, LEE])
  expect(may(STEP.okaforForAdvisor)).toEqual([OKAFOR])
  expect(may(STEP.leeUndoes)).toEqual([PRIYA, LEE])
  expect(may(STEP.anaForRegistrar)).toEqual([LEE, ANA])
}, 120_000)

test('#317 the Duplicate operator sends each S20 decision twice without changing the end state (S20)', async () => {
  await operators.duplicate()
}, 120_000)

test('#317 the Race operator adds a competing action at each S20 step: two decisions (S20)', () => {
  expect(operators.race()).toHaveLength(golden.steps.length * (PEOPLE.length - 1))
}, 120_000)

test('#317 the Fault operator interrupts the S20 path at each step boundary (S20)', () => {
  expect(operators.fault()).toHaveLength(golden.steps.length)
}, 120_000)

test('#317 the Offline operator does the S20 steps without a connection and reconnects (S20)', async () => {
  expect(await operators.offline()).toHaveLength(golden.steps.length)
}, 120_000)

test('#317 the Clock operator moves the clock at each S20 step (S20)', async () => {
  expect(await operators.clock()).toHaveLength(golden.steps.length * 3)
}, 120_000)

test('#317 the Data operator generates valid and invalid data for each S20 field (S20)', async () => {
  expect(await operators.data()).toHaveLength(fields.length * 2)
}, 120_000)

test('#317 the Version operator publishes a new version at each S20 step boundary (S20)', async () => {
  expect(await operators.version()).toHaveLength(golden.steps.length)
}, 120_000)
