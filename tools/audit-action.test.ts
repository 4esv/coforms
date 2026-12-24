import { expect, test } from 'vitest'
import { auditAction } from '../engine/audit.js'

// AC-6, A8, WF-2, FM-8: an auditor looks for who approved, so the action of a
// decision is its outcome in the words of the form.

const done = (payload: Record<string, unknown>, labels?: Record<string, string>) =>
  auditAction({ type: 'step.completed@1', payload }, labels)

test('A8 the action of a decision is its outcome, and a signature says so', () => {
  expect(done({ outcome: 'approve' })).toBe('Approved')
  expect(done({ outcome: 'reject' })).toBe('Rejected')
  expect(
    done(
      { outcome: 'approve_with_conditions' },
      { approve_with_conditions: 'Approve with conditions' }
    )
  ).toBe('Approved with conditions')
  expect(done({ outcome: 'issue' }, { issue: 'Issue order' })).toBe('Issued order')
  expect(done({ outcome: 'approve', signatures: { mark: {} } })).toBe('Signed and approved')
  expect(done({ outcome: 'submit' })).toBe('Completed a step')
  expect(auditAction({ type: 'step.decided@1', payload: { outcome: 'approve' } })).toBe('Approved')
  expect(auditAction({ type: 'step.claimed@1', payload: {} })).toBe('Claimed a step')
})
