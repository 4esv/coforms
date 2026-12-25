import { describe, expect, it } from 'vitest'
import type { InstanceView, TimelineEntry } from '../../../client/client.js'
import { Problem } from '../../lib/errors.js'
import {
  detailOf,
  overtakenWords,
  shortOf,
  standsFrom,
  type Turn,
  titleOf,
  undoneTitle,
} from './decided.js'
import { plainRefusal } from './refusal.js'
import { eventWords } from './sentences.js'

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
    expect(titleOf(view({}), 'approve', name)).toBe('You approved this')
    expect(shortOf(view({}), 'approve')).toBe('Approved')
    expect(titleOf(view({}), 'approve_with_conditions', name)).toBe(
      'You approved this with conditions'
    )
    expect(titleOf(view({}), 'needs_quote', name)).toBe('You chose “Needs quote”')
    expect(titleOf(view({}), 'reject', name)).toBe('You rejected this')
    expect(titleOf(view({}), 'send_back', name)).toBe('You returned this for changes')
    // AS-8: the reader stood in for somebody.
    expect(titleOf(view({ standsFor: 'a' }), 'approve', name)).toBe('You approved this for Ann Lee')
  })

  it('says where the request went', () => {
    const at = Date.UTC(2026, 11, 1, 12)
    const said = (change: Record<string, unknown>, turn?: Turn): string | undefined =>
      detailOf(view(change), name, turn, at)
    expect(said({ ended: { result: 'rejected' } })).toBe('This ended the request.')
    expect(said({ status: { state: 'done' } })).toBe('The request is completed.')
    expect(said({})).toBe('Next: Budget check.')
    expect(said({}, { names: ['Ann Lee'], more: 0 })).toBe('Now with Ann Lee.')
    expect(said({}, { names: ['Ann Lee', 'Bo Marsh'], more: 3 })).toBe(
      'Now with Ann Lee or 4 others.'
    )
    const held = { currentStep: 'budget_check', state: 'in-progress', holder: 'a' }
    expect(said({ status: held })).toBe('Now with Ann Lee.')
    const group = {
      key: 'budget_check',
      state: 'opened',
      required: 3,
      approves: 'approve',
      decisions: [{ actor: 'a', outcome: 'approve', at: 1 }],
      pending: ['b'],
    }
    expect(said({ tracker: [group] })).toBe('1 of 3 approved, waiting on Bo Marsh.')
  })

  it('says who was faster, and that the decision of the reader does not count (AS-7, A4)', () => {
    const over = {
      status: { currentStep: 'record', state: 'waiting', step: 3, totalSteps: 3, skipped: [] },
      tracker: [
        {
          key: 'budget_check',
          state: 'completed',
          required: 2,
          approves: 'approve',
          decisions: [
            { actor: 'a', outcome: 'approve', at: 1 },
            { actor: 'b', outcome: 'approve', at: 2 },
          ],
          pending: [],
        },
        { key: 'record', state: 'unopened' },
      ],
    }
    const words = (me: string, change = over, timeline: readonly TimelineEntry[] = []) =>
      overtakenWords({
        view: view(change),
        timeline,
        step: 'budget_check',
        me,
        nameOf: name,
        tried: true,
      })
    expect(words('me')).toEqual({
      who: 'Ann Lee and Bo Marsh approved this.',
      mine: 'Your decision came after that, so it was not needed and does not count.',
    })
    // The reader is one of them, so nobody was faster; and an open step is over for nobody.
    expect(words('a')).toBeUndefined()
    expect(words('me', view({}) as unknown as typeof over)).toBeUndefined()
    // One person decides: the history says who.
    const alone = { ...over, tracker: [{ key: 'budget_check', state: 'completed' }] }
    const entry = (more: object): TimelineEntry =>
      ({ seq: 7, at: 7, type: 'step.completed@1', step: 'budget_check', ...more }) as TimelineEntry
    const change = alone as unknown as typeof over
    expect(words('me', change, [entry({ actor: 'b', outcome: 'reject' })])?.who).toBe(
      'Bo Marsh rejected this.'
    )
    // AS-8: somebody stood in for another person, or for the reader.
    const inPlace = (person: string) =>
      words('me', change, [entry({ actor: 'b', outcome: 'approve', standsFor: person })])?.who
    expect(inPlace('a')).toBe('Bo Marsh approved this for Ann Lee.')
    expect(inPlace('me')).toBe('Bo Marsh approved this for you.')
    expect(words('me', change)).toBeUndefined()
    expect(standsFrom(view(over), [], 'a', 'budget_check', 0)).toBe(true)
    expect(standsFrom(view(alone), [entry({ actor: 'me' })], 'me', 'budget_check', 6)).toBe(true)
    expect(standsFrom(view(alone), [entry({ actor: 'me' })], 'me', 'budget_check', 7)).toBe(false)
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

it('S16 an undo says what it took back, and whose it was', () => {
  const at = (type: string, actor: string) => undoneTitle({ type, actor }, 'ann')
  expect(undoneTitle(undefined, 'ann')).toBe('Your decision was undone')
  expect(at('step.decided@1', 'ann')).toBe('Your decision was undone')
  expect(at('step.sent-back@1', 'bo')).toBe('The decision was undone')
  expect(at('step.taken-over@1', 'bo')).toBe('The last action was undone')
})

describe('the words about a part of a step (#317, WF-6)', () => {
  const review = {
    key: 'review',
    state: 'opened',
    required: 2,
    approves: 'approve',
    decisions: [{ actor: 'a', outcome: 'approve', at: 5, part: 'legal' }],
    parts: [
      { key: 'legal', state: 'approved', pending: [] },
      { key: 'finance', state: 'waiting', pending: ['b'] },
    ],
  }
  const open = view({ status: { currentStep: 'review', state: 'in-progress' }, tracker: [review] })

  it('names the part of the decision and who the request waits for', () => {
    expect(titleOf(open, 'approve', name, { key: 'finance' })).toBe('You approved this for Finance')
    expect(titleOf(open, 'approve', name, { key: 'finance', standsFor: 'b' })).toBe(
      'You approved this for Bo Marsh (Finance)'
    )
    // The reader acts for somebody in one part and for themselves in the other one.
    expect(titleOf({ ...open, standsFor: 'b' }, 'approve', name, { key: 'legal' })).toBe(
      'You approved this for Legal'
    )
    expect(detailOf(open, name, undefined, 0)).toBe('Waits for Finance. Legal approved.')
    const short = review.parts.map((part) => ({ ...part, unroutable: part.key === 'finance' }))
    expect(
      detailOf(view({ ...open, tracker: [{ ...review, parts: short }] }), name, undefined, 0)
    ).toBe('Waits for Finance. Legal approved. Too few people are assigned to Finance.')
    const entry = { type: 'step.decided@1', step: 'review', outcome: 'approve', partLabel: 'Legal' }
    expect(eventWords(entry, 'request')).toBe('approved this (Review: Legal)')
    expect(eventWords({ ...entry, forWhom: 'Bo Marsh' }, 'request')).toBe(
      'approved this for Bo Marsh (Review: Legal)'
    )
  })

  it('says who decided for the part of the reader while the step goes on', () => {
    const said = (me: string, parts: readonly string[]) =>
      overtakenWords({
        view: open,
        timeline: [],
        step: 'review',
        me,
        nameOf: name,
        tried: false,
        parts,
      })
    expect(said('b', ['legal'])).toEqual({
      who: 'Ann Lee approved this for Legal.',
      mine: 'Your decision is not needed any more.',
    })
    const stood = { ...review.decisions[0], standsFor: 'b' }
    const inPlace = view({ ...open, tracker: [{ ...review, decisions: [stood] }] })
    const told = { view: inPlace, timeline: [], step: 'review', nameOf: name, tried: false }
    expect(overtakenWords({ ...told, me: 'b', parts: ['legal'] })?.who).toBe(
      'Ann Lee approved this for you (Legal).'
    )
    expect(said('a', ['legal']), 'the reader decided').toBeUndefined()
    expect(said('b', ['finance']), 'the part still waits').toBeUndefined()
  })

  it('knows a decision of the reader by its part', () => {
    expect(standsFrom(open, [], 'a', 'review', 0, 'legal')).toBe(true)
    expect(standsFrom(open, [], 'a', 'review', 0, 'finance')).toBe(false)
  })
})
