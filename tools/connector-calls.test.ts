import { expect, test } from 'vitest'
import { parse } from '../engine/definition.js'

// Issue #85, SE-7, A3: a flow calls a named query of a connector with
// parameters. A flow definition never holds SQL.

function definitionWith(call: Record<string, unknown>): string {
  return JSON.stringify({
    schemaVersion: 2,
    steps: [{ key: 'request', targets: [{ starter: 'starter' }], calls: [call] }],
  })
}

test.fails('#85 SE-7 a flow that holds raw SQL fails validation and names the path', () => {
  for (const call of [
    { operation: 'sis.enroll', sql: 'delete from students' },
    { operation: 'sis.enroll', query: 'delete from students' },
  ]) {
    expect(() => parse(definitionWith(call))).toThrow(/steps\.request\.calls\[0\]\.(sql|query)/)
  }
  expect(() => parse(definitionWith({ operation: 'delete from students' }))).toThrow(
    /steps\.request\.calls\[0\]\.operation/
  )
})
