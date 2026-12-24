// The browser edition: the page as a client of its own server, to find what the
// first steps of a visitor open (tries.ts). It speaks as a device does.

import type { FromDevice, ToDevice } from './bridge.js'

/** Reads one address of the API as one person. */
export type Read = (url: string) => Promise<unknown>

/** Sign a person in on a port of their own. */
export async function readAs(principal: string, port: MessagePort): Promise<Read> {
  const waiting = new Map<number, (answer: ToDevice) => void>()
  let next = 0
  port.onmessage = ({ data }: MessageEvent<ToDevice>) => waiting.get(data.id)?.(data)
  const call = (method: string, url: string, body?: object): Promise<unknown> =>
    new Promise((resolve, reject) => {
      next += 1
      const id = next
      waiting.set(id, (answer) => {
        waiting.delete(id)
        if (answer.type !== 'response' || answer.status >= 300) reject(new Error(url))
        else resolve(JSON.parse(new TextDecoder().decode(answer.body)))
      })
      const message: FromDevice = {
        type: 'fetch',
        id,
        method,
        url,
        headers: [['content-type', 'application/json']],
        ...(body === undefined
          ? {}
          : { body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer }),
      }
      port.postMessage(message)
    })
  await call('POST', '/api/v1/auth/demo', { principal })
  return (url) => call('GET', url)
}
