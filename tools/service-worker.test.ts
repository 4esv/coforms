import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, test } from 'vitest'

// Issue #262, #291, RT-4, I8, I11: the reads that the service worker keeps
// belong to the person who made them. People share a device, and on a demo
// server they switch on purpose, so the next one finds none of them.

const ORIGIN = 'http://forms.test'
type Listener = (event: Record<string, unknown>) => void

/** The worker over a server that answers as `respond` says, and a cache in memory. */
function worker(respond: (path: string) => Response | undefined) {
  const kept = new Map<string, Response>()
  const cache = {
    match: async (key: string) => kept.get(key)?.clone(),
    put: async (key: string, response: Response) => void kept.set(key, response),
    keys: async () => [...kept.keys()].map((url) => new Request(url)),
    delete: async (request: Request) => kept.delete(request.url),
  }
  const listeners = new Map<string, Listener>()
  runInNewContext(readFileSync(new URL('../interface/app/sw.js', import.meta.url), 'utf8'), {
    URL,
    Request,
    caches: { open: async () => cache },
    fetch: async (request: Request) => {
      const answer = respond(new URL(request.url).pathname)
      if (answer === undefined) throw new TypeError('offline')
      return answer
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    },
  })
  const get = async (path: string): Promise<string | undefined> => {
    let answer: Promise<Response> | undefined
    listeners.get('fetch')?.({
      request: new Request(ORIGIN + path),
      respondWith: (response: Promise<Response>) => {
        answer = response
      },
    })
    try {
      return await (await answer)?.text()
    } catch {
      return undefined
    }
  }
  return { get, kept }
}

const session = (id: string): Response => Response.json({ principal: { id } })

test('I11 the next person finds no read of the one before, also without a connection', async () => {
  let who: string | undefined = 'ana'
  let online = true
  const { get, kept } = worker((path) => {
    if (!online) return undefined
    if (path === '/api/v1/session') {
      return who === undefined ? new Response('', { status: 401 }) : session(who)
    }
    return new Response(`${path} for ${who}`)
  })
  await get('/')
  await get('/api/v1/session')
  await get('/api/v1/instances/inst-1')
  online = false
  // Ana without a connection still sees what she read (RT-4).
  await get('/api/v1/session')
  expect(await get('/api/v1/instances/inst-1')).toBe('/api/v1/instances/inst-1 for ana')
  online = true
  await get('/api/v1/session')
  expect(kept.has(`${ORIGIN}/api/v1/instances/inst-1`)).toBe(true)
  // Lee signs in.
  who = 'lee'
  await get('/api/v1/session')
  online = false
  expect(await get('/api/v1/instances/inst-1')).toBeUndefined()
  // The shell stays: it is the same for everyone.
  expect(kept.has(`${ORIGIN}/`)).toBe(true)
  // The session ends.
  online = true
  await get('/api/v1/instances/inst-1')
  who = undefined
  await get('/api/v1/session')
  expect([...kept.keys()]).toEqual([`${ORIGIN}/`])
})
