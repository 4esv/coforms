import { expect, test } from 'vitest'
import {
  amountValue,
  answerWords,
  dayValue,
  fullTime,
  humanize,
  isTimeZone,
  outcomePast,
  outcomeVerb,
  shortDay,
  statusWords,
} from '../engine/wording.js'
import * as screen from '../interface/web/lib/words.js'

// SE-2, OU-1, A4, I6: an email and a printed request use the words of the
// screens. The interface reads the public API only (I12), so it has its own table;
// this test holds the two together.

test('VT-1 an outcome has the same words on a screen, in an email and on paper', () => {
  for (const outcome of [
    ...['approve', 'reject', 'decline', 'deny', 'send_back', 'send-back', 'sendback'],
    ...['submit', 'complete', 'done', 'approve_with_conditions'],
  ]) {
    expect(outcomeVerb(outcome), outcome).toBe(screen.outcomeVerb(outcome))
    expect(outcomePast(outcome), outcome).toBe(screen.outcomePast(outcome))
  }
  for (const [outcome, label] of [
    ['approve', 'Approve'],
    ['approve', 'Sign the agreement'],
    ['approve', 'Yes'],
    ['refer_to_committee', 'Refer to committee'],
    ['release', 'Let it go'],
  ] as const) {
    expect(outcomePast(outcome, { [outcome]: label }), label).toBe(
      screen.outcomePast(outcome, label)
    )
  }
  expect(outcomeVerb('escalate', { escalate: 'Ask finance' })).toBe('Ask finance')
  expect(outcomePast('escalate', { escalate: 'Ask finance' })).toBe('Chose “Ask finance”')
})

test('VT-1 a status has the same label and the same tone', () => {
  const open = { state: 'waiting', unassigned: false, returned: false, opened: false }
  const { STATUS } = screen
  const expectSame = (standing: Parameters<typeof statusWords>[0], key: keyof typeof STATUS) => {
    const { label, tone } = STATUS[key]
    expect(statusWords(standing), key).toEqual({ label, tone })
  }
  expectSame(open, 'waiting')
  expectSame({ ...open, opened: true }, 'in-review')
  expectSame({ ...open, returned: true }, 'returned')
  expectSame({ ...open, unassigned: true }, 'no-assignee')
  expectSame({ ...open, state: 'draft' }, 'draft')
  expectSame({ ...open, state: 'done' }, 'completed')
  expectSame({ ...open, state: 'done', result: 'rejected' }, 'rejected')
  expectSame({ ...open, state: 'withdrawn' }, 'withdrawn')
  expectSame({ ...open, state: 'cancelled' }, 'cancelled')
})

test('I6 a time is the one of the zone, on both sides of a change of the clock', () => {
  const zone = 'America/New_York'
  expect(fullTime(Date.UTC(2026, 6, 1, 14, 30), zone)).toBe('Wed, Jul 1, 2026, 10:30 AM EDT')
  expect(fullTime(Date.UTC(2026, 11, 24, 15), zone)).toBe('Thu, Dec 24, 2026, 10:00 AM EST')
  // Already January in Tokyo, still December in New York.
  const at = Date.UTC(2026, 11, 31, 20)
  expect(shortDay(at, zone, at)).toBe('Dec 31')
  expect(shortDay(at, 'Asia/Tokyo', Date.UTC(2026, 5, 1))).toBe('Jan 1, 2027')
  expect(isTimeZone('Europe/Zurich')).toBe(true)
  expect(isTimeZone('Mars/Olympus')).toBe(false)
  expect(isTimeZone('')).toBe(false)
})

test('FM-7 an answer reads as people write it', () => {
  const field = (control: 'money' | 'date' | 'yes-no' | 'user' | 'multi-select' | 'file') =>
    ({ key: 'k', control }) as const
  expect(answerWords(field('money'), 12480)).toBe('12,480.00')
  expect(amountValue(12480.5, 'USD')).toBe('$12,480.50')
  expect(amountValue(12480, 'JPY')).toBe('¥12,480')
  expect(answerWords(field('date'), '2027-01-02')).toBe('Jan 2, 2027')
  expect(dayValue('soon')).toBe('soon')
  expect(answerWords(field('yes-no'), 'yes')).toBe('Yes')
  expect(answerWords(field('user'), 'p1', () => 'Wei Zhang')).toBe('Wei Zhang')
  expect(answerWords(field('user'), 'p1')).toBe('Unknown person')
  expect(answerWords(field('multi-select'), ['Grant', 'Gift'])).toBe('Grant, Gift')
  expect(answerWords(field('file'), { name: 'q.pdf', size: 245760 })).toBe('q.pdf (240 KB)')
  expect(answerWords(field('money'), null)).toBe('')
  expect(humanize('ciso_approval')).toBe('CISO approval')
})

test('WF-2 an outcome with the name of something that every object has is a word like another', () => {
  for (const outcome of ['constructor', 'toString', '__proto__']) {
    const words = humanize(outcome)
    expect(outcomeVerb(outcome, {})).toBe(words)
    expect(outcomePast(outcome, {})).toBe(`Chose “${words}”`)
    expect(screen.outcomeVerb(outcome)).toBe(words)
    expect(screen.outcomePast(outcome)).toBe(`Chose “${words}”`)
  }
})
