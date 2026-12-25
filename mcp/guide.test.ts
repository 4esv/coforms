import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { FIELD_STATES, readCases } from '../engine/caseFile.js'
import { checkCases, checkDefinition, KNOWN_KEYS } from '../engine/check.js'
import {
  CONTROL_TYPES,
  RULE_EFFECTS,
  TAKEOVER_SETTINGS,
  TARGET_KINDS,
} from '../engine/definition.js'
import { listedColumns } from '../engine/rows.js'
import { loadSandbox } from '../engine/sandbox.js'
import { EXAMPLE, EXAMPLE_CASES } from './example.js'
import { GUIDE } from './guide.js'

// Issue #316, AG-6, DF-1, DX-6: an assistant writes a form from the guide alone,
// so what the guide shows has to pass, and what the format has must stand in it.

await loadSandbox()

const REPO = join(import.meta.dirname, '..')
const schema = (path: string) => JSON.parse(readFileSync(join(REPO, 'schemas', path), 'utf8'))

/** Every JSON block of the guide. */
const blocks = [...GUIDE.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, text]) => JSON.parse(text))

test('#316 the whole form of the guide is valid, gives no warning, and all its cases hold', () => {
  const definition = blocks.find((block) => block.schemaVersion !== undefined)
  const cases = blocks.find((block) => block.cases !== undefined)
  expect(definition).toEqual(EXAMPLE)
  expect(cases).toEqual(EXAMPLE_CASES)
  const ajv = new Ajv2020({ strict: false })
  expect(ajv.validate(schema('flow/v2.json'), definition), ajv.errorsText()).toBe(true)
  expect(ajv.validate(schema('cases/v1.json'), cases), ajv.errorsText()).toBe(true)
  const checked = checkDefinition(definition, ['equipment-desk'])
  expect(checked).toMatchObject({ problems: [], warnings: [] })
  if (checked.definition === undefined) throw new Error('the example is not valid')
  for (const one of checkCases(checked.definition, readCases(cases))) {
    expect([one.name, one.mismatches]).toEqual([one.name, []])
  }
})

test('#316 every other JSON block of the guide is a part that a definition takes', () => {
  const parts = blocks.filter((block) => block.schemaVersion === undefined && !('cases' in block))
  expect(parts).toHaveLength(3)
  const [asked, condition, step] = parts
  const manager = { ...EXAMPLE.steps[1], skipWhen: condition, ...step }
  const checked = checkDefinition({ ...EXAMPLE, steps: [EXAMPLE.steps[0], manager] })
  expect(checked).toMatchObject({ problems: [], warnings: [] })
  const { targets: _, editable: __, ...rest } = EXAMPLE.steps[1]
  const side = checkDefinition({ ...EXAMPLE, steps: [EXAMPLE.steps[0], { ...rest, ...asked }] })
  expect(side.problems).toEqual([])
})

test('#316 the guide names every setting, control, target, effect and expectation of the format', () => {
  const missing = [
    ...Object.values(KNOWN_KEYS).flat(),
    ...CONTROL_TYPES,
    ...TARGET_KINDS,
    ...RULE_EFFECTS,
    ...TAKEOVER_SETTINGS,
    ...FIELD_STATES,
    ...Object.keys(schema('cases/v1.json').properties).filter((key) => key !== '$schema'),
    ...Object.keys(schema('cases/v1.json').$defs.expect.properties),
  ].filter((word) => !GUIDE.includes(word))
  // `anonymous` opens a form to visitors. That is a decision about access, and no agent makes it.
  expect(missing).toEqual(['anonymous'])
  // It has to fit beside a conversation.
  expect(GUIDE.length).toBeLessThan(16_000)
})

test('#316 what the guide says of a signature, a table and a refusal in a case is what the engine does', () => {
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'items', control: 'repeating', label: 'Items: name, asset tag and quantity' },
          { key: 'agree', control: 'checkbox', required: true },
          { key: 'signed', control: 'signature', required: true },
          { key: 'plan', control: 'file' },
          { key: 'lead', control: 'user' },
        ],
      },
      { key: 'desk', targets: [{ field: 'lead' }], outcomes: ['approve'] },
    ],
  }
  const { definition: checked, problems } = checkDefinition(definition)
  if (checked === undefined) throw new Error(JSON.stringify(problems))
  expect(listedColumns('Items: name, asset tag and quantity')).toEqual([
    'name',
    'asset_tag',
    'quantity',
  ])
  const data = { agree: true, signed: { typed: 'Ana Reyes' }, plan: 'plan.pdf', lead: 'ben' }
  const cases = readCases({
    people: { ana: {}, ben: {} },
    starter: 'ana',
    data,
    cases: [
      { name: 'signed', expect: { at: 'desk', who: { desk: ['ben'] } } },
      { name: 'by its field', data: { agree: false }, expect: { refused: 'agree' } },
      { name: 'any reason', data: { signed: null }, expect: { refused: true } },
      { name: 'another field', data: { signed: null }, expect: { refused: 'agree' } },
    ],
  })
  const results = checkCases(checked, cases)
  expect(results.map(({ ok }) => ok)).toEqual([true, true, true, false])
  expect(results.map(({ refusal }) => refusal)).toEqual([
    undefined,
    'step request: agree must be ticked',
    'step request: signed is required',
    'step request: signed is required',
  ])
})
