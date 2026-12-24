import { expect, test } from 'vitest'
import { evaluate } from '../engine/condition.js'

// Issue #296, FM-5, FM-2, FM-4, WF-1, I6, I9, ADR 0008: a TypeScript rule as a
// node of the rule tree, from the pushed file to the decision.

test.fails('#296 WF-1 FM-2 a rule stands wherever a condition does', () => {
  const small = { ts: 'data.credits <= 2' }
  expect(evaluate(small, { credits: 2 })).toBe(true)
  expect(evaluate({ and: [small, { '>': [{ var: 'credits' }, 0] }] }, { credits: 0 })).toBe(false)
})

test.fails('#296 FM-5 the operators that the condition builder writes all run', () => {
  const data = { advisor: 'lin' }
  expect(evaluate({ in: [{ var: 'advisor' }, ['okafor', 'lin']] }, data)).toBe(true)
  expect(evaluate({ '!': [{ '==': [{ var: 'advisor' }, 'lin'] }] }, data)).toBe(false)
})
