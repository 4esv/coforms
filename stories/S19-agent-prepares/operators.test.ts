import { expect, test } from 'vitest'
import { storyOperators } from '../../tools/harness/suite.js'
import { LEE, PEOPLE, versioning } from '../example-flow.js'
import { definition, golden, requires, STEP } from './scenario.js'

// Issue #315, STORIES.md Fuzzy paths: the eight variation operators over the
// S19 golden path. The runner generates every variant from the golden path;
// no fuzzy test is written by hand. Each operator's run checks every variant
// against the oracles: the invariants, the end state the engine predicts,
// and the timeline (STORIES.md, Oracles).

const fields = definition.steps[0]?.fields ?? []

const operators = storyOperators({ golden, people: PEOPLE, requires, fields, versioning })

test('the Actor operator does each S19 step as each person of the cast (S19)', {
  timeout: 120_000,
}, async () => {
  const variants = await operators.actor()
  expect(variants).toHaveLength(golden.steps.length * PEOPLE.length)
  // The agent works for Lee alone, and nobody else ends it (AG-1).
  for (const index of [STEP.agentMade, STEP.prepared, STEP.agentEnded]) {
    const reached = variants
      .filter((v) => v.stepIndex === index && v.expected === 'reached')
      .map((v) => v.actor)
    expect(reached).toEqual([LEE])
  }
})

test('the Duplicate operator sends each S19 operation twice without changing the end state (S19)', {
  timeout: 120_000,
}, async () => {
  await operators.duplicate()
})

test('the Race operator adds a competing action at each S19 step (S19)', {
  timeout: 120_000,
}, () => {
  const competitors = golden.steps.reduce(
    (count, step) => count + PEOPLE.filter((person) => person !== step.actor).length,
    0
  )
  expect(operators.race()).toHaveLength(competitors)
})

test('the Fault operator interrupts the S19 path at each step boundary (S19)', {
  timeout: 120_000,
}, () => {
  expect(operators.fault()).toHaveLength(golden.steps.length)
})

test('the Offline operator does the S19 steps without a connection and reconnects (S19)', {
  timeout: 120_000,
}, async () => {
  expect(await operators.offline()).toHaveLength(golden.steps.length)
})

test('the Clock operator moves the clock at each S19 step (S19)', {
  timeout: 120_000,
}, async () => {
  expect(await operators.clock()).toHaveLength(golden.steps.length * 3)
})

test('the Data operator generates valid and invalid data for each S19 field (S19)', {
  timeout: 120_000,
}, async () => {
  expect(await operators.data()).toHaveLength(fields.length * 2)
})

test('the Version operator publishes a new version at each S19 step boundary (S19)', {
  timeout: 120_000,
}, async () => {
  expect(await operators.version()).toHaveLength(golden.steps.length)
})
