import { describe, expect, it } from 'vitest'
import { readModel } from '../../../../app/builder/model.js'
import type { DryRunResult } from '../../../../client/client.js'
import {
  choicesAt,
  dataOf,
  routeChange,
  routeFields,
  stepsOfRun,
  walkOf,
  withExamples,
} from './run.js'

const model = readModel({
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'title', control: 'text', label: 'Title', required: true },
        { key: 'total', control: 'money', label: 'Total', required: true },
      ],
    },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      outcomes: ['approve', 'ask', 'reject', 'send_back'],
      transitions: { reject: { end: 'rejected' }, ask: { to: 'finance', comment: 'required' } },
    },
    {
      key: 'finance',
      targets: [{ user: 'u1' }],
      outcomes: ['approve', 'send_back'],
      skipWhen: { '<=': [{ var: 'total' }, 100] },
    },
    { key: 'order', targets: [{ user: 'u2' }], outcomes: ['issue', 'send_back'] },
  ],
})

const run = (active: readonly string[], skipped: readonly string[]): DryRunResult => ({
  flow: 'purchase',
  version: 'draft',
  actor: 'me',
  now: 0,
  route: { active, skipped: skipped.map((step) => ({ step })) },
  assignees: [],
  next: 'manager',
  intents: [],
  timers: [],
  reads: [],
  writes: [],
})
const small = run(['request', 'manager', 'order'], ['finance'])
const large = run(['request', 'manager', 'finance', 'order'], [])

describe('a test run', () => {
  it('names the answers that decide the route, and fills only what is empty', () => {
    expect(routeFields(model).map((field) => field.key)).toEqual(['total'])
    const values = withExamples(model, { total: 5 }, 0, 'me')
    expect(values).toEqual({ title: 'Example title', total: 5 })
    expect(dataOf({ a: '', b: undefined, c: false })).toEqual({ c: false })
  })

  it('walks along the outcomes to an end', () => {
    const approve = [{ step: 'manager', outcome: 'approve' }]
    expect(walkOf(model, small, []).current).toBe('manager')
    expect(walkOf(model, small, approve).current).toBe('order')
    expect(walkOf(model, large, approve).current).toBe('finance')
    expect(walkOf(model, small, [...approve, { step: 'order', outcome: 'issue' }]).end).toBe('done')
    expect(walkOf(model, small, [{ step: 'manager', outcome: 'reject' }]).end).toBe('rejected')
  })

  it('enters a skipped step when an outcome jumps to it, and goes on from there', () => {
    const jumped = walkOf(model, small, [{ step: 'manager', outcome: 'ask' }])
    expect(jumped.current).toBe('finance')
    expect(choicesAt(model, small, 'finance').find((c) => c.outcome === 'approve')?.to).toBe(
      'order'
    )
  })

  it('opens the later steps again after a return', () => {
    const back = walkOf(model, large, [
      { step: 'manager', outcome: 'approve' },
      { step: 'finance', outcome: 'send_back', back: 'request' },
    ])
    expect(back.current).toBe('request')
    expect([...back.decided]).toEqual([])
    expect(choicesAt(model, large, 'finance').at(-1)?.earlier).toEqual(['request', 'manager'])
  })

  it('keeps the skipped steps in their place and says what changed since the run before', () => {
    expect(stepsOfRun(model, small)).toEqual(['request', 'manager', 'finance', 'order'])
    expect(routeChange(small, large)).toEqual({ added: ['finance'], gone: [] })
    expect(routeChange(large, large)).toBeUndefined()
  })
})
