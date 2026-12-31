import { expect, test } from 'vitest'
import { complete, validateStep } from '../engine/action.js'
import { type FlowDefinition, type JsonValue, parse } from '../engine/definition.js'
import { type InboxRequest, inboxOffer } from '../engine/inbox.js'
import type { Instance } from '../engine/instance.js'
import { answered, checkForm, formState } from '../interface/web/ui/form/model.js'

// Issue #316, FM-1, FM-4, A9: what counts as the answer to a required question.
// The page asked for a tick, a choice and a filled row, and the engine took
// `false`, `[]` and a row of blanks from everybody else. One rule holds now.

const SAM = 'user:sam'
const KIM = 'user:kim'
const required = (key: string, control: string, more: object = {}) => ({
  key,
  control,
  required: true,
  ...more,
})
const QUESTIONS = [
  required('agree', 'checkbox', { label: 'I return it in the same condition' }),
  required('topics', 'multi-select', { options: ['a', 'b'] }),
  required('items', 'repeating', { label: 'Items: name and quantity' }),
  required('purpose', 'long-text'),
  required('count', 'number'),
  required('away', 'yes-no'),
]
const COMPLETE: Readonly<Record<string, JsonValue>> = {
  agree: true,
  topics: ['a'],
  items: [{ name: 'Projector', quantity: 1 }],
  purpose: 'A course',
  count: 0,
  away: 'no',
}

/** A request form with every question, and a desk that sees them and answers one of its own. */
const definition: FlowDefinition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields: QUESTIONS },
      {
        key: 'desk',
        targets: [{ user: KIM }],
        fields: [...QUESTIONS, required('checked', 'checkbox')],
        editable: ['checked'],
        outcomes: ['approve', 'reject'],
        transitions: { reject: { end: 'rejected' } },
      },
    ],
  })
)
const at = (step: number, values: Readonly<Record<string, JsonValue>>): Instance => ({
  instanceId: 'i-1',
  definitionVersion: 'v',
  currentStep: definition.steps[step].key,
  connectorCalls: [],
  submitted: step > 0,
  starter: SAM,
  holder: step > 0 ? KIM : undefined,
  assignees: [
    { step: 'request', target: { starter: 'starter' }, members: [SAM] },
    { step: 'desk', target: { user: KIM }, members: [KIM] },
  ],
  values,
})
const keys = QUESTIONS.map((field) => field.key)
const errorsOf = (values: Readonly<Record<string, JsonValue>>) =>
  validateStep(definition.steps[0], SAM, at(0, {}), values, keys).errors ?? []

/** Values that look like something and answer nothing, and values that look like nothing and answer. */
const VALUES: readonly (readonly [string, JsonValue, string | undefined])[] = [
  ['agree', false, 'must be ticked'],
  ['topics', [], 'is required'],
  ['items', [], 'is required'],
  ['items', [{ name: '', quantity: null }], 'is required'],
  ['items', [{ name: '  ' }, { name: '\n', quantity: null }], 'is required'],
  ['items', [{ name: '', quantity: 0 }], undefined],
  ['purpose', '  \n', 'is required'],
  ['count', 0, undefined],
  ['away', 'no', undefined],
]

test.each(VALUES.filter(([, , message]) => message !== undefined))(
  '#316 FM-4 a required %s that holds %j is refused by name',
  (key, value, message) => {
    // A wrong value is one mistake, so it is named once.
    expect(errorsOf({ ...COMPLETE, [key]: value })).toEqual([{ path: key, message }])
  }
)

test('#316 A9 the page and the engine agree on what answers a required question', () => {
  const plain = JSON.parse(JSON.stringify(definition)) as Parameters<typeof formState>[0]
  for (const [key, value, message] of VALUES) {
    const values = { ...COMPLETE, [key]: value }
    const wrong = Object.keys(checkForm(formState(plain, 'request', values), values))
    expect([key, value, wrong]).toEqual([key, value, errorsOf(values).map(({ path }) => path)])
    const field = QUESTIONS.find((one) => one.key === key)
    expect(answered(value, field?.control as never)).toBe(message === undefined)
  }
})

test('#316 FM-4 an open request that was sent with such an answer still goes on: its next people cannot answer it', () => {
  const sent = { ...COMPLETE, agree: false, topics: [], items: [], purpose: ' ' }
  const act = (values: Readonly<Record<string, JsonValue>>, outcome = 'approve') =>
    complete(
      at(1, sent),
      KIM,
      outcome,
      values,
      0,
      { flow: 'loan', definition },
      { clock: () => 1, ids: () => 'op-1' }
    )
  expect(act({ checked: true }).accepted).toBe(true)
  // Somebody who refuses confirms nothing.
  expect(act({}, 'reject').accepted).toBe(true)
})

test('#316 FM-4 what the person of a step answers there is held to the same rule', () => {
  const act = (values: Readonly<Record<string, JsonValue>>) =>
    complete(
      at(1, COMPLETE),
      KIM,
      'approve',
      values,
      0,
      { flow: 'loan', definition },
      { clock: () => 1, ids: () => 'op-1' }
    )
  expect(act({ checked: false }).errors).toEqual([{ path: 'checked', message: 'must be ticked' }])
})

test('#316 VT-1 the inbox says that a decision needs the form exactly when the engine would refuse it', () => {
  const offer = (values: Readonly<Record<string, JsonValue>>) =>
    inboxOffer(
      KIM,
      { instance: at(1, values), definition, pending: false } as unknown as InboxRequest,
      { grants: [], values }
    ).needsAnswers
  expect(offer({ ...COMPLETE, agree: false, checked: true })).toBe(false)
  expect(offer({ ...COMPLETE, checked: false })).toBe(true)
})
