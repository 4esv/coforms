import { expect, test } from 'vitest'
import type { Read } from './client.js'
import { TASKS, type TaskName } from './tasks.js'

// The tasks of the browser edition find their page in the workspace as it is.
// tools/preview/prove.mjs opens each one in the real demo.

const ME = { id: 'me', displayName: 'Diane Kaplan' }
const row = (id: string, flowSlug = 'purchase-requisition') => ({
  id,
  flowSlug,
  state: 'waiting',
  assignees: [ME],
})

/** The API with a list of requests, the inbox, and what an agent prepared. */
const api =
  (answers: {
    readonly items?: readonly object[]
    readonly inbox?: readonly object[]
    readonly prepared?: readonly string[]
  }): Read =>
  async (url) => {
    if (url === '/api/v1/session') return { principal: ME }
    if (url.startsWith('/api/v1/inbox/requests')) return { items: answers.inbox ?? [] }
    if (url.startsWith('/api/v1/instances?')) return { items: answers.items ?? [] }
    const id = url.slice('/api/v1/instances/'.length)
    return answers.prepared?.includes(id) ? { prepared: [{ outcome: 'approve' }] } : {}
  }

const find = (name: TaskName, read: Read) => TASKS.find((each) => each.name === name)?.find(read)

test('AG-4: the first task opens a request with a decision that an agent prepared', async () => {
  const items = [row('travel', 'travel-authorization'), row('plain'), row('ready')]
  expect(await find('approve', api({ items, prepared: ['travel', 'ready'] }))).toBe(
    '/requests/ready'
  )
  expect(await find('approve', api({ items, prepared: ['travel'] }))).toBe('/requests/travel')
  // Nothing prepared is left, and a purchase still waits.
  expect(await find('approve', api({ items }))).toBe('/requests/plain')
  expect(await find('approve', api({}))).toBeUndefined()
})

test('WF-6: a task opens a request where several offices decide at once', async () => {
  const inbox = [row('one'), { ...row('several'), myParts: [{ key: 'information_security' }] }]
  expect(await find('offices', api({ inbox }))).toBe('/requests/several')
  expect(await find('offices', api({ inbox: [row('one')] }))).toBeUndefined()
})

test('AS-8: a task opens a request that waits for a colleague who is away', async () => {
  const inbox = [row('own'), { ...row('theirs'), standsFor: { id: 'eleanor' } }]
  expect(await find('stand-in', api({ inbox }))).toBe('/requests/theirs')
  expect(await find('stand-in', api({ inbox: [row('own')] }))).toBeUndefined()
})
