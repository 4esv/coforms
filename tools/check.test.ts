import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readCases } from '../engine/caseFile.js'
import { checkCases, checkDefinition, KNOWN_KEYS } from '../engine/check.js'
import { compileRules } from '../engine/compile.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { DEFINITION_PUBLISHED } from '../engine/flow.js'
import { loadSandbox } from '../engine/sandbox.js'
import { replayHistory } from '../server/demo/replay.js'

// Issue #316, AG-6, DF-1, FM-5, DX-6, I6: an author who writes a definition in
// one go, a person with an editor or an assistant, learns every mistake at once
// and where it is, and what a valid definition would do that nobody meant.

await loadSandbox()

const REPO = join(import.meta.dirname, '..')
const example = (name: string): unknown =>
  JSON.parse(readFileSync(join(REPO, 'examples', name), 'utf8'))

type Json = Record<string, unknown>
const request = {
  key: 'request',
  targets: [{ starter: 'starter' }],
  fields: [{ key: 'total', control: 'number', required: true }],
}

/** A step that asks two parts at the same time (WF-6), with every setting that a part has. */
const withParts = {
  schemaVersion: 2,
  steps: [
    request,
    {
      key: 'review',
      fields: [{ key: 'total', control: 'number' }],
      visible: ['total'],
      outcomes: ['approve', 'reject'],
      transitions: { reject: { end: 'rejected' } },
      reminderMinutes: 30,
      parts: [
        { key: 'legal', label: 'Legal', targets: [{ team: 'legal' }] },
        {
          key: 'finance',
          targets: [{ team: 'finance' }],
          completion: { count: 2 },
          skipWhen: { '<': [{ var: 'total' }, 10] },
          fields: ['total'],
          reminderMinutes: 10,
          deadlineMinutes: 60,
          escalationTargets: [{ team: 'legal' }],
        },
      ],
    },
  ],
}

test('#316 every mistake of a definition is named at once, each with its place (DF-1)', () => {
  const { problems, definition } = checkDefinition({
    schemaVersion: 2,
    title: 'Trip to {city}',
    steps: [
      {
        ...request,
        fields: [
          { key: 'total', control: 'numbr' },
          { key: 'why', control: 'text', required: 'yes', help: '' },
        ],
      },
      {
        key: 'finance',
        targets: [{ team: 'finance' }, { role: 'cfo' }],
        fields: [{ key: 'total', control: 'number' }],
        editable: ['code'],
        outcomes: ['approve'],
        transitions: { approve: { to: 'nowhere' }, reject: { end: 'rejected' } },
        rules: [{ when: true, effect: 'vanish', targets: ['total'] }],
      },
    ],
  })
  expect(definition).toBeUndefined()
  expect(problems.map(({ path }) => path).sort()).toEqual([
    '/steps/finance/editable/0',
    '/steps/finance/rules/0',
    '/steps/finance/targets/1',
    '/steps/finance/transitions/approve',
    '/steps/finance/transitions/reject',
    '/steps/request/fields/total/control',
    '/steps/request/fields/why/help',
    '/steps/request/fields/why/required',
    '/title',
  ])
  for (const { message } of problems) {
    expect(message).not.toMatch(/flow definition:|\([A-Z]{2}-\d+\)|\0/)
  }
})

test('#316 whatever is broken in a definition, a check finds a problem exactly when a push refuses it', () => {
  const documents = [example('event-proposal.flow.json'), withParts]
  const values = [undefined, null, 7, '', 'x', [], [7], {}, { x: 1 }, true]
  /** Every place of a document, as the keys that lead to it. */
  const places = (value: unknown, to: readonly (string | number)[]): (string | number)[][] =>
    typeof value !== 'object' || value === null
      ? []
      : Object.entries(value).flatMap(([key, inner]) => [
          [...to, key],
          ...places(inner, [...to, key]),
        ])
  let broken = 0
  for (const document of documents) {
    for (const place of places(document, [])) {
      for (const value of values) {
        const copy = structuredClone(document) as Json
        const parent = place.slice(0, -1).reduce((node, key) => node[key] as Json, copy)
        const last = String(place.at(-1))
        if (value === undefined) delete parent[last]
        else parent[last] = value
        // A list with a hole is no JSON; what a client sends has null there.
        const sent = JSON.parse(JSON.stringify(copy)) as Json
        let refused = false
        try {
          compileRules(parse(JSON.stringify(sent)))
        } catch {
          refused = true
        }
        const { problems } = checkDefinition(sent)
        expect(problems.length > 0, `${place.join('/')} = ${JSON.stringify(value)}`).toBe(refused)
        // A place that is wrong is named as such, and not as the document as a whole.
        if (refused && place[0] === 'steps' && place.length > 1) {
          expect(problems[0]?.path, `${place.join('/')} = ${JSON.stringify(value)}`).toMatch(
            /^\/steps/
          )
        }
        if (refused) broken += 1
      }
    }
  }
  expect(broken).toBeGreaterThan(300)
})

test('#316 the keys that a check knows are the keys of the published schema (DF-1)', () => {
  const schema = JSON.parse(readFileSync(join(REPO, 'schemas/flow/v2.json'), 'utf8')) as {
    properties: Json
    $defs: Record<string, { properties: Json }>
  }
  expect(KNOWN_KEYS.flow.toSorted()).toEqual(Object.keys(schema.properties).sort())
  for (const kind of ['step', 'part', 'section', 'field', 'rule'] as const) {
    expect(KNOWN_KEYS[kind].toSorted(), kind).toEqual(
      Object.keys(schema.$defs[kind].properties).sort()
    )
  }
})

const codesOf = (body: unknown, teams?: readonly string[]) =>
  checkDefinition(body, teams).warnings.map(({ code, path }) => `${code} ${path}`)

test('#316 a definition that is valid and would do something else says so', () => {
  const steps = [
    {
      ...request,
      fields: [
        { key: 'total', control: 'number' },
        { key: 'kind', control: 'select' },
      ],
    },
    {
      key: 'finance',
      targets: [{ team: 'money' }, { field: 'total' }],
      fields: [
        { key: 'total', control: 'number' },
        { key: 'code', control: 'text', Label: 'Budget code' },
      ],
      outcomes: ['approve', 'reject'],
      skipwhen: true,
      skipWhen: { '<': [{ var: 'total' }, 10] },
      rules: [
        { when: { is: [{ var: 'nothing' }, 1] }, effect: 'hide', targets: ['code'] },
        { when: { '==': [{ var: 'nothing' }, 1] }, effect: 'hide', targets: ['code'] },
      ],
    },
    { key: 'last', targets: [], skipWhen: { '==': [{ var: 'context.user' }, 'ana'] } },
    { key: 'last', targets: [{ starter: 'starter' }] },
  ]
  expect(codesOf({ schemaVersion: 2, steps }, ['finance']).sort()).toEqual([
    'condition-field /steps/2/skipWhen',
    'condition-field /steps/finance/rules/1/when',
    'condition-may-be-empty /steps/finance/skipWhen',
    'condition-operator /steps/finance/rules/0/when',
    'duplicate-key /steps/3/key',
    'never-filled-in /steps/finance/fields/code',
    'no-options /steps/request/fields/kind',
    'no-targets /steps/2/targets',
    'reject-goes-on /steps/finance/transitions',
    'target-field /steps/finance/targets/1',
    'unknown-key /steps/finance/fields/code/Label',
    'unknown-key /steps/finance/skipwhen',
    'unknown-team /steps/finance/targets/0',
  ])
  const { warnings } = checkDefinition({ schemaVersion: 2, steps }, ['finance'])
  expect(warnings.find(({ path }) => path.endsWith('/skipwhen'))?.message).toContain(
    'write skipWhen'
  )
  expect(
    codesOf({ schemaVersion: 2, steps: [{ key: 'a', targets: [{ starter: 'starter' }] }] })
  ).toEqual(['empty-form /steps/a'])
})

test.fails('#316 a form that only its requester has to approve says so, and one more office ends it (I8)', () => {
  const form = { ...request, fields: [{ key: 'lead', control: 'user', required: true }] }
  const step = (key: string, targets: readonly Json[], more: Json = {}) => ({
    key,
    targets,
    outcomes: ['approve', 'send_back'],
    ...more,
  })
  const codes = (...steps: readonly Json[]) =>
    codesOf({ schemaVersion: 2, steps: [form, ...steps] }, ['finance'])
  const own = 'requester-may-approve /steps/lead/targets'
  expect(codes(step('lead', [{ field: 'lead' }]))).toEqual([own])
  expect(codes(step('lead', [{ starter: 'starter' }]))).toEqual([own])
  expect(codes(step('lead', [{ field: 'lead' }]), step('desk', [{ team: 'finance' }]))).toEqual([])
  expect(codes(step('lead', [{ field: 'lead' }, { team: 'finance' }]))).toEqual([])
  expect(codes(step('lead', [{ 'manager-of': 'starter' }]))).toEqual([])
  // To confirm that something arrived is no approval.
  expect(codes(step('lead', [{ starter: 'starter' }], { outcomes: ['received'] }))).toEqual([])
  // Somebody else chose the person there.
  const names = step('desk', [{ team: 'finance' }], {
    outcomes: ['forward'],
    fields: [{ key: 'buyer', control: 'user', required: true }],
    editable: ['buyer'],
  })
  expect(codes(names, step('lead', [{ field: 'buyer' }]))).toEqual([])
})

// It replays six months of the demo, which takes a loaded machine more than the default five seconds.
test('#316 the example and every form of the demo organization is valid and gives no false alarm', () => {
  expect(checkDefinition(example('event-proposal.flow.json'))).toMatchObject({
    problems: [],
    warnings: [],
  })
  const { log } = replayHistory({
    users: new Proxy({}, { get: (_, key) => `u-${String(key)}` }) as never,
    addresses: new Proxy({}, { get: (_, key) => `${String(key)}@example.org` }) as never,
    groups: { staff: 'g-1', contracts: 'g-2', positions: 'g-3', conflicts: 'g-4' },
    seed: 'test',
    now: Date.UTC(2027, 2, 10, 15, 30),
  })
  const published = log.filter((event) => event.type === DEFINITION_PUBLISHED)
  expect(published.length).toBeGreaterThan(9)
  // A purchase that concerns none of the offices goes on without them, and its form means that.
  const meant: Readonly<Record<string, readonly string[]>> = {
    'purchase-requisition': ['parts-may-all-skip /steps/specialist_review/parts'],
  }
  for (const { payload } of published) {
    const { definition, slug } = payload as { definition: FlowDefinition; slug: string }
    const { problems, warnings } = checkDefinition(definition)
    const parts = definition.steps.some((step) => step.parts !== undefined)
    expect([slug, problems, warnings.map(({ code, path }) => `${code} ${path}`)]).toEqual([
      slug,
      [],
      parts ? meant[slug] : [],
    ])
  }
}, 30_000)

test('#316 a case says which way its data goes now and on the published version (DX-6, DF-6)', () => {
  const published = parse(JSON.stringify(example('event-proposal.flow.json')))
  const file = readCases(example('event-proposal.cases.json'))
  expect(
    checkCases(published, file).every((one) => one.ok && one.publishedRoute === undefined)
  ).toBe(true)
  const steps = published.steps.map((step) =>
    step.key === 'safety' ? { ...step, skipWhen: { '<': [{ var: 'visitors' }, 1000] } } : step
  )
  const next: FlowDefinition = { ...published, steps }
  const large = checkCases(next, file, published).find((one) =>
    one.name.startsWith('a large event')
  )
  expect(large).toMatchObject({
    ok: false,
    holdsOnPublished: true,
    route: ['proposal', 'lead', 'committee'],
    publishedRoute: ['proposal', 'lead', 'committee', 'safety'],
  })
})

test('#317 a mistake in a part of a step has its place, and so has a part that asks nobody', () => {
  const [form, review] = withParts.steps
  const step = review as Json & { parts: Json[] }
  const [legal, finance] = step.parts
  const check = (change: Json, teams?: readonly string[]) =>
    checkDefinition({ ...withParts, steps: [form, { ...step, ...change }] }, teams)
  const wrong = check({
    completion: 'all',
    editable: ['total'],
    parts: [
      { ...legal, targets: [], label: '' },
      { ...finance, targets: [{ role: 'cfo' }], fields: ['cost'], takeover: 'always' },
    ],
  })
  expect(wrong.problems.map(({ path }) => path).sort()).toEqual([
    '/steps/review/completion',
    '/steps/review/editable/0',
    '/steps/review/parts/finance/fields',
    '/steps/review/parts/finance/takeover',
    '/steps/review/parts/finance/targets/0',
    '/steps/review/parts/legal/label',
    '/steps/review/parts/legal/targets',
  ])
  expect(check({ parts: [legal] }).problems.map(({ path }) => path)).toEqual([
    '/steps/review/parts',
  ])
  const codes = (change: Json, teams?: readonly string[]) =>
    check(change, teams).warnings.map(({ code, path }) => `${code} ${path}`)
  expect(codes({})).toEqual([])
  expect(codes({}, ['legal'])).toEqual(['unknown-team /steps/review/parts/finance/targets/0'])
  expect(codes({ parts: [{ ...legal, skipWhen: finance.skipWhen }, finance] })).toEqual([
    'parts-may-all-skip /steps/review/parts',
  ])
  expect(
    codes({ parts: [legal, { ...finance, skipWhen: { is: [{ var: 'total' }, 1] } }] })
  ).toEqual(['condition-operator /steps/review/parts/finance/skipWhen'])
})
