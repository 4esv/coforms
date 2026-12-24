import { expect, test } from 'vitest'
import { parse } from '../engine/definition.js'
import { formSources } from '../engine/sources.js'
import { rebindDraft } from '../engine/version.js'

// Issue #79, FM-6, A3: connector read operations supply option lists and
// default values. The engine takes what the reads answered and applies it to
// the form; it calls nothing itself (I6).

const definition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'advisor', control: 'select', optionsFrom: 'sis.advisors' },
          { key: 'term', control: 'text', valueFrom: 'sis.term' },
        ],
      },
    ],
  })
)

test('#79 FM-6 a read supplies the options and the default of a field', async () => {
  const module = '../engine/sources.js'
  const { withSources, sourcedDefaults } = await import(module)
  const sources = {
    'sis.advisors': ['lee', { value: 'sam' }, ['ana', 'Ana B']],
    'sis.term': [['2027 spring']],
  }
  const [step] = withSources(definition, sources).steps
  expect(step.fields[0].options).toEqual(['lee', 'sam', 'ana'])
  expect(sourcedDefaults(step, sources)).toEqual({ term: '2027 spring' })
  // A read that failed supplies nothing.
  expect(sourcedDefaults(step, {})).toEqual({})
})

test('#79 FM-6 the start form gets the options and the defaults by field', () => {
  expect(formSources(definition, { 'sis.advisors': ['lee'], 'sis.term': 'fall' })).toEqual({
    options: { advisor: ['lee'] },
    defaults: { term: 'fall' },
  })
})

test('#79 FM-6 a draft keeps a read value when the flow has a new version', () => {
  const draft = {
    instanceId: 'i1',
    definitionVersion: 'old',
    submitted: false,
    starter: 'user:lee',
    values: { advisor: 'sam' },
  }
  const rebound = rebindDraft(
    draft as unknown as Parameters<typeof rebindDraft>[0],
    'user:lee',
    { definition, contentHash: 'new' } as Parameters<typeof rebindDraft>[2],
    { clock: () => 1, ids: () => 'op' }
  )
  expect(rebound).toMatchObject({ accepted: true, misfits: [] })
})
