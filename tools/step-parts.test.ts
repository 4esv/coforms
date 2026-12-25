import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { parse, serialize } from '../engine/definition.js'

// Issue #317, S20, WF-6, ADR 0037: a step whose parts decide side by side.

const repo = join(import.meta.dirname, '..')
const FLOW = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: [], editable: [] },
    {
      key: 'review',
      outcomes: ['approve', 'send_back'],
      parts: [
        { key: 'advisor', targets: [{ user: 'user:lee' }] },
        { key: 'registrar', targets: [{ team: 'registrar' }] },
      ],
    },
  ],
}

test.fails('#317 WF-6 a step has parts, and each part names its own people', () => {
  const definition = parse(JSON.stringify(FLOW))
  expect(JSON.parse(serialize(definition)).steps[1].parts).toHaveLength(2)
})

test.fails('#317 DF-1 the schema of a form accepts a step with parts', () => {
  const schema = JSON.parse(readFileSync(join(repo, 'schemas/flow/v2.json'), 'utf8'))
  const ajv = new Ajv2020({ strict: false, allErrors: true })
  expect(ajv.validate(schema, FLOW), ajv.errorsText()).toBe(true)
})
