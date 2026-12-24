import { describe, expect, it } from 'vitest'
import type { InstanceView } from '../../../client/client.js'
import { Problem } from '../../lib/errors.js'
import { detailOf, titleOf } from './decided.js'
import { plainRefusal } from './refusal.js'

const view = (change: Record<string, unknown>): InstanceView =>
  ({
    number: 'REQ-1',
    status: { currentStep: 'budget_check', state: 'waiting', step: 2, totalSteps: 3, skipped: [] },
    tracker: [{ key: 'budget_check', state: 'unopened' }],
    ...change,
  }) as unknown as InstanceView
const name = (id: string): string => ({ a: 'Ann Lee', b: 'Bo Marsh' })[id] ?? id

describe('the words after a decision', () => {
  it('says what the reader decided', () => {
    expect(titleOf(view({}), 'approve')).toBe('Budget check: approved')
    expect(titleOf(view({}), 'approve_with_conditions')).toBe(
      'Budget check: approved with conditions'
    )
    expect(titleOf(view({}), 'needs_quote')).toBe('Budget check: chose “Needs quote”')
    expect(titleOf(view({}), 'reject')).toBe('REQ-1: rejected')
    expect(titleOf(view({}), 'send_back', 'request')).toBe('REQ-1: returned for changes to Request')
  })

  it('says where the request went', () => {
    expect(detailOf(view({ ended: { result: 'rejected' } }), name)).toBe('This ended the request.')
    expect(detailOf(view({ status: { state: 'done' } }), name)).toBe('The request is completed.')
    expect(detailOf(view({}), name)).toBe('Next step: Budget check.')
    const held = { currentStep: 'budget_check', state: 'in-progress', holder: 'a' }
    expect(detailOf(view({ status: held }), name)).toBe(
      'Next step: Budget check, assigned to Ann Lee.'
    )
    const group = {
      key: 'budget_check',
      state: 'opened',
      required: 3,
      approves: 'approve',
      decisions: [{ actor: 'a', outcome: 'approve', at: 1 }],
      pending: ['b'],
    }
    expect(detailOf(view({ tracker: [group] }), name)).toBe(
      'Budget check: 1 of 3 approvals, waiting for Bo Marsh.'
    )
  })

  it('says a refusal for people: names for ids, and what to do after another change', () => {
    const id = '11111111-2222-3333-4444-555555555555'
    const said = (message: string): string =>
      plainRefusal(new Problem('conflict', message), () => 'Ann Lee').message
    expect(said(`${id} is not an assignee.`)).toBe('Ann Lee is not an assignee.')
    expect(said(`${id} is idle for 4202 ms, so the takeover needs 14395798 ms more.`)).toBe(
      'Ann Lee worked on it a moment ago. You can take it over in 4 h.'
    )
    expect(said('The view is stale, refresh and retry.')).toContain('What you typed is kept')
    expect(said('The instance has no current step to complete.')).toBe(
      'Somebody else has decided this step already.'
    )
  })
})
