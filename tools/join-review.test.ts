import { expect, test } from 'vitest'
import { claim, complete } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import { type JsonValue, parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf, type ProjectedInstance } from '../engine/instances.js'
import type { Operation, OperationDeps } from '../engine/operation.js'
import type { TargetResolver } from '../engine/routing.js'
import { sendBack } from '../engine/sendBack.js'
import { staysOf } from '../engine/stays.js'
import { editDraft, startInstance, submitInstance } from '../engine/submission.js'

// Where two features of one release meet: outcomes that lead back (ADR 0018),
// signatures (ADR 0020), read-only defaults (FM-6) and the numbers over time (VT-9).

const SAM = 'user:sam'
const LEE = 'user:lee'
const ID = 'inst-1'
type Values = Readonly<Record<string, JsonValue>>

const resolve: TargetResolver = (target) =>
  'user' in target ? [target.user] : 'starter' in target ? [SAM] : []

/** One submission on a log; each accepted write is folded back and compared (I4). */
function run(...steps: readonly object[]) {
  const definition = parse(JSON.stringify({ schemaVersion: 2, steps }))
  let state: State = emptyState
  let tick = 0
  const deps = (): OperationDeps => {
    tick += 1
    const at = tick
    return { clock: () => at * 1000, ids: () => `op-${at}` }
  }
  const add = (operation: Operation | undefined): void => {
    if (operation !== undefined) state = apply(operation, state)
  }
  const pushed = push(createFlow('f'), definition, deps(), LEE)
  const { flow, operation } = publish(pushed.flow, deps(), LEE)
  add(pushed.operation)
  add(operation)
  const instance = (): ProjectedInstance => instanceOf(state.log, ID) as ProjectedInstance
  const context = { flow: 'f', definition, resolve, owner: LEE, signedAt: 5 }
  type Written = {
    readonly instance: object
    readonly operation?: Operation
    readonly reason?: string
  }
  const write = (result: Written): string | undefined => {
    add(result.operation)
    if (result.operation !== undefined) {
      expect(instance()).toMatchObject(JSON.parse(JSON.stringify(result.instance)))
    }
    return result.reason
  }
  const version = () => instance().version ?? 0
  const take = () => write(claim(instance(), LEE, version(), deps()))
  return {
    definition,
    instance,
    log: () => state.log,
    start: (values: Values) => add(startInstance(flow, ID, values, SAM, deps(), resolve).operation),
    edit: (values: Values) => write(editDraft(instance(), SAM, values, deps())),
    submit: (values: Values) =>
      write(submitInstance(instance(), SAM, values, version(), context, deps())),
    choose: (outcome: string, values: Values = {}, comment?: string) => {
      take()
      return write(complete(instance(), LEE, outcome, values, version(), context, deps(), comment))
    },
    back: (to: string) => {
      take()
      return write(sendBack(instance(), LEE, to, 'Please correct it', version(), context, deps()))
    },
  }
}

const step = (key: string, more: object = {}) => ({
  key,
  targets: [{ user: LEE }],
  outcomes: ['approve', 'revise', 'send_back'],
  ...more,
})
const form = (more: object = {}) => ({
  key: 'request',
  targets: [{ starter: 'starter' }],
  fields: [{ key: 'total', control: 'number' }],
  editable: ['total'],
  ...more,
})

test('FM-7 WF-3 what a later step filled in is still there when the starter sends the form again', () => {
  const code = [{ key: 'code', control: 'text' }]
  const at = run(form(), step('finance', { fields: code, editable: ['code'] }), step('director'))
  at.start({ total: 1 })
  // Nobody at the finance step wrote this one (FM-3).
  at.edit({ code: 'mine' })
  at.submit({})
  expect(at.instance().values).toEqual({ total: 1 })
  at.choose('approve', { code: 'A-1' })
  at.back('request')
  expect(at.submit({ total: 2 })).toBeUndefined()
  expect(at.instance().values).toEqual({ total: 2, code: 'A-1' })
})

test('FM-6 FM-8 a read-only answer of the form counts, and an unchanged form keeps its signature', () => {
  const fields = [
    { key: 'total', control: 'number' },
    { key: 'unit', control: 'text' },
    { key: 'signed', control: 'signature' },
  ]
  const always = { '==': [1, 1] }
  const rules = [{ effect: 'require', targets: ['unit', 'signed'], when: always }]
  const at = run(form({ fields, editable: ['total', 'signed'], rules }), step('finance'))
  at.start({ unit: 'Exhibits' })
  expect(at.submit({ total: 1, signed: { typed: 'Sam Reed' } })).toBeUndefined()
  at.back('request')
  expect(at.submit({})).toBeUndefined()
  at.back('request')
  expect(at.submit({ total: 2 })).toMatch(/signed needs a new signature/)
})

test('VT-9 WF-2 an outcome that leads back is counted by its own name', () => {
  const at = run(form(), step('finance', { transitions: { revise: { to: 'request' } } }))
  at.start({ total: 1 })
  at.submit({})
  at.choose('revise', {}, 'Which project?')
  expect(staysOf(at.definition, at.log())).toMatchObject([
    { step: 'finance', end: 'sent-back', choices: ['revise'] },
    { step: 'request' },
  ])
})

test('FM-4 a blank optional answer sends and clears an earlier one, a blank required one is only required', () => {
  const fields = [
    { key: 'total', control: 'number', required: true },
    { key: 'email', control: 'email' },
    { key: 'phone', control: 'phone' },
    { key: 'code', control: 'radio', options: ['a', 'b'] },
    { key: 'day', control: 'date' },
  ]
  const at = run(form({ fields, editable: fields.map(({ key }) => key) }), step('finance'))
  at.start({ email: 'sam@example.org', day: '2027-03-01' })
  expect(at.submit({ total: null })).toBe('step request: total is required (FM-4)')
  expect(at.submit({ total: 1, email: 'sam' })).toBe(
    'step request: email must be an email address (FM-4)'
  )
  expect(at.submit({ total: 1, email: '', phone: '', code: null, day: null })).toBeUndefined()
  expect(at.instance().values).toEqual({ total: 1, email: '', phone: '', code: null, day: null })
})
