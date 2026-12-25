import { expect, test } from 'vitest'
import type { InstanceView, TrackerStep } from '../../client/client.js'
import { approvedWords, partsOf, partsSentence, placeWords } from './parts.js'

// #317, S20, WF-6: the parts of a step in words.

const step: TrackerStep = {
  key: 'review',
  state: 'opened',
  required: 3,
  approves: 'approve',
  decisions: [
    { actor: 'ana', outcome: 'approve', part: 'advisor', at: 1 },
    { actor: 'kim', outcome: 'approve', part: 'finance', at: 2 },
  ],
  pending: ['jo', 'lee'],
  parts: [
    { key: 'advisor', state: 'approved', pending: [] },
    { key: 'finance', state: 'waiting', pending: ['jo'], required: 2, approvals: 1 },
    { key: 'registrar', label: 'Registrar’s office', state: 'waiting', pending: ['jo', 'lee'] },
    { key: 'safety', state: 'skipped' },
  ],
}

test('#317 S20 the sentence says who the request waits for and who approved', () => {
  expect(partsSentence(step.parts)).toBe(
    'Waits for Finance and Registrar’s office. Advisor approved.'
  )
  expect(partsSentence(undefined)).toBe('')
})

test('#317 WF-6 a step counts the parts that approved, and a group its people', () => {
  expect(approvedWords(step)).toBe('1 of 3 parts approved')
  const { parts: _, ...group } = step
  expect(approvedWords(group)).toBe('2 of 3 approved')
  expect(approvedWords({ key: 'order', state: 'unopened' })).toBeUndefined()
})

test('#317 WF-6 AS-8 a person reads the parts that the server says are theirs, with the person of each', () => {
  const status = { currentStep: 'review' } as InstanceView['status']
  const registrar = { key: 'registrar', allowedOutcomes: ['approve'], standsFor: 'lee' }
  const mine = partsOf({ status, tracker: [step], myParts: [registrar] })
  expect(mine).toEqual([{ ...step.parts?.[2], ...registrar }])
  expect(partsOf({ status, tracker: [step] })).toEqual([])
  expect(partsOf(undefined)).toEqual([])
})

test('#317 I10 a list names the parts that wait, or the one that has too few people', () => {
  expect(placeWords('Reviews', step.parts)).toBe('Reviews: Finance and Registrar’s office')
  const parts = (step.parts ?? []).map((part) =>
    part.key === 'finance' ? { ...part, unroutable: true } : part
  )
  expect(placeWords('Reviews', parts)).toBe('Reviews: Finance')
  expect(placeWords('Reviews', undefined)).toBe('Reviews')
})
