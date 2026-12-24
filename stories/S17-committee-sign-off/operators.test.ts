import { expect, test } from 'vitest'
import { storyOperators } from '../../tools/harness/suite.js'
import { ANA, fields, LEE, LIN, PEOPLE, PRIYA } from '../example-flow.js'
import { golden, requires, STEP, versioning } from './scenario.js'

// Issue #293, STORIES.md Fuzzy paths: the eight variation operators over the
// S17 golden path. The runner generates every variant and checks it against
// the oracles.

const operators = storyOperators({ golden, people: PEOPLE, requires, fields, versioning })

test('#293 the Actor operator does each S17 step as each person of the cast (S17)', async () => {
  const variants = await operators.actor()
  expect(variants).toHaveLength(golden.steps.length * PEOPLE.length)
  const may = (index: number) =>
    variants
      .filter((variant) => variant.stepIndex === index && variant.expected === 'reached')
      .map((variant) => variant.actor)
  // Any member may decide first, and nobody decides twice.
  expect(may(STEP.linApproves)).toEqual([LIN, LEE, ANA])
  expect(may(STEP.leeApproves)).toEqual([LEE, ANA])
  expect(may(STEP.leeUndoes)).toEqual([PRIYA, LEE])
  expect(may(STEP.leeApprovesAgain)).toEqual([LEE])
}, 120_000)

test('#293 the Duplicate operator sends each S17 decision twice without changing the end state (S17)', async () => {
  await operators.duplicate()
}, 120_000)

test('#293 the Race operator adds a competing action at each S17 step: two decisions (S17)', () => {
  expect(operators.race()).toHaveLength(golden.steps.length * (PEOPLE.length - 1))
}, 120_000)

test('#293 the Fault operator interrupts the S17 path at each step boundary (S17)', () => {
  expect(operators.fault()).toHaveLength(golden.steps.length)
}, 120_000)

test('#293 the Offline operator does the S17 steps without a connection and reconnects (S17)', async () => {
  expect(await operators.offline()).toHaveLength(golden.steps.length)
}, 120_000)

test('#293 the Clock operator moves the clock at each S17 step (S17)', async () => {
  expect(await operators.clock()).toHaveLength(golden.steps.length * 3)
}, 120_000)

test('#293 the Data operator generates valid and invalid data for each S17 field (S17)', async () => {
  expect(await operators.data()).toHaveLength(fields.length * 2)
}, 120_000)

test('#293 the Version operator publishes a new version at each S17 step boundary (S17)', async () => {
  expect(await operators.version()).toHaveLength(golden.steps.length)
}, 120_000)
