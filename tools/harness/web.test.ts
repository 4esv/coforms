import { expect, test } from 'vitest'
import { guiGolden, guiSeed } from '../../stories/S14-find-status/scenario.js'
import { startApi } from './server.js'
import { ACTOR_COOKIE, startWeb } from './web.js'

// ADR 0025, I8: the session and the reads that the harness gives the request
// screen. They come from the engine over the same log, so a person who may not
// read a request gets nothing of it here either.

test('ADR 0025 I8 the harness answers a session by its cookie and rows only to a reader', async () => {
  const seams = { bootstrap: guiGolden.bootstrap, membership: guiGolden.membership }
  const api = startApi(guiSeed(), seams)
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve))
  const web = await startWeb(api, seams)
  const read = async (actor: string, path: string) => {
    const answer = await fetch(`${web.origin}/api/v1${path}`, {
      headers: actor === '' ? {} : { cookie: `${ACTOR_COOKIE}=${encodeURIComponent(actor)}` },
    })
    return { status: answer.status, body: await answer.json() }
  }
  try {
    expect((await read('', '/session')).status).toBe(401)
    expect(await read('user:sam', '/session')).toMatchObject({
      status: 200,
      body: { principal: { id: 'user:sam', displayName: 'Sam' } },
    })
    expect(await read('user:sam', '/instances?q=inst-1')).toMatchObject({
      body: {
        total: 1,
        items: [
          {
            id: 'inst-1',
            number: 'REQ-1001',
            state: 'waiting',
            currentStep: 'registrar',
            starter: { id: 'user:sam', displayName: 'Sam' },
          },
        ],
      },
    })
    expect(await read('user:sam', '/instances/inst-1')).toMatchObject({
      status: 200,
      body: { number: 'REQ-1001', names: { 'user:sam': 'Sam' }, canWithdraw: true },
    })
    expect(await read('user:nobody', '/instances?q=inst-1')).toMatchObject({ body: { total: 0 } })
    expect((await read('user:nobody', '/instances/inst-1')).status).toBe(403)
    expect((await read('user:nobody', '/instances/inst-1/comments')).status).toBe(403)
  } finally {
    await web.stop()
    await new Promise<void>((resolve) => api.server.close(() => resolve()))
  }
})
