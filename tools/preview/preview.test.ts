import { createHash } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { rowsOf } from './rows.js'
import { Buffer as PageBuffer } from './shims/buffer.js'
import { createHash as pageHash, timingSafeEqual } from './shims/crypto.js'
import { type Engine, Pool, setEngine } from './shims/pg.js'
import { Request as PageRequest } from './shims/request.js'

// The browser edition replaces the modules at the edges of the server. These
// tests hold the replacements to what the originals do; the whole edition runs
// in tools/preview/prove.mjs and prove-page.mjs, which need PGlite.

test('the page hashes a definition to the same SHA-256 as Node', () => {
  // Lengths around the 64-byte block, where the padding changes.
  for (const length of [0, 1, 55, 56, 63, 64, 65, 1000]) {
    const text = 'é{"steps":[]}'.repeat(100).slice(0, length)
    expect(pageHash('sha256').update(text).digest('hex')).toBe(
      createHash('sha256').update(text).digest('hex')
    )
  }
})

test('the page compares secrets by content and length', () => {
  expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true)
  expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false)
  expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1))).toBe(false)
})

test('the byte array of the page writes the encodings that the server uses', () => {
  const bytes = Buffer.from([0, 250, 251, 252, 253, 254, 255])
  for (const encoding of ['hex', 'base64', 'base64url'] as const) {
    const text = bytes.toString(encoding)
    expect(PageBuffer.from(bytes).toString(encoding)).toBe(text)
    expect([...PageBuffer.from(text, encoding)]).toEqual([...bytes])
  }
})

test('ID-2: a request that the server makes out of another keeps its cookie', async () => {
  const cookie = 'session=1'
  const asked = new PageRequest('http://page.example/requests/REQ-1', {
    method: 'POST',
    headers: { cookie },
    body: 'text',
  })
  expect(asked.headers.get('content-type')).toMatch(/^text\/plain/)
  const { method, headers } = asked
  const again = new PageRequest('http://page.example/requests/1', { method, headers, body: 'text' })
  expect(again.headers.get('cookie')).toBe(cookie)
  expect(new PageRequest(asked).headers.get('cookie')).toBe(cookie)
  expect(await again.text()).toBe('text')
})

/** A database that records what reaches it, and answers a little later. */
function recorder() {
  const seen: string[] = []
  let notify: (channel: string, payload: string) => void = () => {}
  const run = async (text: string) => {
    seen.push(text)
    await new Promise((resolve) => setTimeout(resolve))
    if (text === 'fail') throw new Error('refused')
    return { rows: [], affectedRows: 3, fields: [] }
  }
  const engine: Engine = {
    query: (text) => run(text),
    exec: async (text) => [await run(text)],
    onNotification: (listener) => {
      notify = listener
    },
  }
  setEngine(engine)
  return { seen, notify: (channel: string, payload: string) => notify(channel, payload) }
}

afterEach(() => vi.restoreAllMocks())

test('I2: a transaction holds the one session until it commits', async () => {
  const { seen } = recorder()
  const pool = new Pool()
  const client = await pool.connect()
  await client.query('begin')
  const other = pool.query('other')
  await client.query('inside')
  await client.query('commit')
  await other
  expect(seen).toEqual(['begin', 'inside', 'commit', 'other'])
})

test('I2: a client that comes back inside a transaction rolls it back', async () => {
  const { seen } = recorder()
  const pool = new Pool()
  const client = await pool.connect()
  await client.query('begin')
  await expect(client.query('fail')).rejects.toThrow('refused')
  client.release()
  await pool.query('next')
  expect(seen).toEqual(['begin', 'fail', 'rollback', 'next'])
})

test('RT-1: a notification reaches the client that listens, until it is released', async () => {
  const { notify } = recorder()
  const client = await new Pool().connect()
  const heard = vi.fn()
  client.on('notification', heard)
  notify('coforms_log', '7')
  client.release()
  notify('coforms_log', '8')
  expect(heard.mock.calls).toEqual([[{ channel: 'coforms_log', payload: '7' }]])
})

test('a write answers the number of rows it touched, as pg does', async () => {
  recorder()
  expect((await new Pool().query('update x set y = $1', [1])).rowCount).toBe(3)
})

test('a list opens with the cells that hold commas, quotes and lines', () => {
  expect(
    rowsOf('\uFEFFNumber,Subject\r\nREQ-1,"Frame, 25 kN"\r\nREQ-2,"say ""no""\nthen go"\r\n')
  ).toEqual([
    ['Number', 'Subject'],
    ['REQ-1', 'Frame, 25 kN'],
    ['REQ-2', 'say "no"\nthen go'],
  ])
  expect(rowsOf('a,,c')).toEqual([['a', '', 'c']])
})
