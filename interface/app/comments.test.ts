import { expect, test } from 'vitest'
import type { InstanceComment, InstanceReader } from '../client/client.js'
import { mentionAt, namedIn, newOnes, peopleMatching, threadsOf } from './comments.js'

// VT-8: the pure parts of the conversation panel.

const people: readonly InstanceReader[] = [
  { id: '1', displayName: 'Owen Trask', decides: true },
  { id: '2', displayName: 'Dilys Morgan', decides: true },
  { id: '3', displayName: 'Arjun Pillai', decides: false },
]

const comment = (id: string, actor: string, replyTo?: string): InstanceComment => ({
  id,
  seq: Number(id),
  at: 0,
  actor,
  text: id,
  audience: 'everyone',
  mentions: [],
  ...(replyTo === undefined ? {} : { replyTo }),
})

test('VT-8 an @ offers names at a word start, for one or two words', () => {
  expect(mentionAt('Hello @ow', 9)).toEqual({ from: 6, query: 'ow' })
  expect(mentionAt('@', 1)).toEqual({ from: 0, query: '' })
  expect(mentionAt('@owen tr', 8)).toEqual({ from: 0, query: 'owen tr' })
  expect(mentionAt('mail@example.org', 9)).toBeUndefined()
  expect(mentionAt('@owen trask is away', 19)).toBeUndefined()
  expect(mentionAt('@ow and more', 3)).toEqual({ from: 0, query: 'ow' })
})

test('VT-8 a name matches by the start of any of its words', () => {
  const names = (query: string) => peopleMatching(people, query).map((person) => person.id)
  expect(names('')).toEqual(['1', '2', '3'])
  expect(names('mor')).toEqual(['2'])
  expect(names('TR ow')).toEqual(['1'])
  expect(names('wen')).toEqual([])
})

test('VT-8 a text names the people whose whole name follows an @', () => {
  expect(namedIn('@Owen Trask and Dilys Morgan', people).map((person) => person.id)).toEqual(['1'])
})

test('VT-8 an answer stands in the thread of the comment it answers', () => {
  const threads = threadsOf([comment('1', 'a'), comment('2', 'b'), comment('3', 'b', '1')])
  expect(threads.map(({ first, answers }) => [first.id, answers.map(({ id }) => id)])).toEqual([
    ['1', ['3']],
    ['2', []],
  ])
})

test('VT-8 the new comments are the last ones of other people', () => {
  const comments = [comment('1', 'me'), comment('2', 'b'), comment('3', 'c'), comment('4', 'me')]
  expect([...newOnes(comments, 'me', 1)]).toEqual(['3'])
  expect([...newOnes(comments, 'me', 0)]).toEqual([])
})
