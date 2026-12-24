import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { WebSocket } from 'ws'
import { ownOrigin } from './guard.js'
import { createHub, type HubDeps, type Person, RECHECK_MS } from './realtime.js'

// Issue #260, #294, RT-1, RT-2, ID-5, I8: a connection stays open for hours, so
// a session that ends and a grant that is revoked must reach it, and one
// connection cannot keep the server busy.

const ana: Person = { id: 'ana', displayName: 'Ana', groups: [] }

/** A socket as the hub uses it, with what it was sent and how it was closed. */
class Socket extends EventEmitter {
  readonly OPEN = 1
  readyState = 1
  readonly sent: Record<string, unknown>[] = []
  code = 0
  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>)
  }
  close(code = 1000): void {
    if (this.readyState !== 1) return
    this.readyState = 3
    this.code = code
    this.emit('close')
  }
  async say(message: object): Promise<void> {
    this.emit('message', JSON.stringify(message))
    await vi.advanceTimersByTimeAsync(0)
  }
}

let readable = true
let session: Person | undefined = ana
const deps: HubDeps = {
  authenticate: async () => session,
  authorize: async () => (readable ? 'ok' : 'refused'),
  head: async () => 0,
}

function connected(hub = createHub()) {
  hub.configure(deps)
  const socket = new Socket()
  hub.connect(socket as unknown as WebSocket, ana, async () => session)
  return { hub, socket }
}

beforeEach(() => {
  vi.useFakeTimers()
  readable = true
  session = ana
})
afterEach(() => vi.useRealTimers())

test('I8 a revoked grant ends the subscription and the presence of an open connection', async () => {
  const { hub, socket } = connected()
  await socket.say({ type: 'hello', protocol: 1 })
  await socket.say({ type: 'subscribe', flow: 'trip' })
  await socket.say({ type: 'presence', flow: 'trip' })
  readable = false
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  expect(socket.sent.at(-1)).toMatchObject({ type: 'refused', flow: 'trip' })
  expect(hub.presenceOf({ flow: 'trip' })).toEqual([])
  const heard = socket.sent.length
  hub.publish({ seq: 1, type: 'config.flow.title@1', payload: { flow: 'trip' } })
  expect(socket.sent.length).toBe(heard)
  expect(socket.readyState).toBe(1)
})

test.each([
  ['nobody', undefined],
  ['another person', { ...ana, id: 'lee' }],
])('ID-5 a connection closes when its session belongs to %s', async (_, next) => {
  const { hub, socket } = connected()
  session = next
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  expect(socket.code).toBe(1008)
  expect(hub.connections()).toBe(0)
})

test('#260 a flood of messages closes the connection, and a person holds so many at once', async () => {
  const { hub, socket } = connected()
  for (let index = 0; index < 1000; index += 1) socket.emit('message', '{"type":"ping"}')
  expect(socket.code).toBe(1008)
  const open = Array.from({ length: 250 }, () => connected(hub).socket)
  expect(open.filter((each) => each.readyState === 1).length).toBe(200)
  open[0]?.close()
  expect(connected(hub).socket.readyState).toBe(1)
})

test('#260 one connection follows a bounded number of scopes', async () => {
  const { socket } = connected()
  await socket.say({ type: 'hello', protocol: 1 })
  for (let index = 0; index < 40; index += 1) {
    await socket.say({ type: 'subscribe', flow: `f${index}` })
  }
  expect(socket.sent.filter((message) => message.type === 'subscribed').length).toBe(32)
})

test('I8 a WebSocket of another page of the same site is not of this server', () => {
  const from = (headers: Record<string, string>) =>
    ownOrigin(new Headers(headers), 'https://forms.example.org')
  expect(from({ host: 'forms.example.org' })).toBe(true)
  expect(from({ host: 'inner:8080', origin: 'https://forms.example.org' })).toBe(true)
  expect(from({ host: '127.0.0.1:8080', origin: 'http://127.0.0.1:8080' })).toBe(true)
  expect(from({ host: 'forms.example.org', origin: 'https://tmp.example.org' })).toBe(false)
  expect(from({ host: 'forms.example.org', origin: 'null' })).toBe(false)
})
