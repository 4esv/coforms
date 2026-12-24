import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { parseConnector } from '../engine/connector.js'
import { defaultConfig, loadConfig, writeConfig } from './config.js'
import { callConnector } from './connectors.js'

// Issue #84, SE-6, I3, ADR 0015: a connector call has a timeout and an
// idempotency key, and its secret goes to one origin and nowhere else.

type Received = { method: string; url: string; headers: IncomingHttpHeaders; body: string }

const received: Received[] = []
let server: Server
let origin = ''

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      received.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
      })
      if (request.url?.startsWith('/slow')) return
      if (request.url?.startsWith('/moved')) {
        response.writeHead(302, { location: '/elsewhere' }).end()
        return
      }
      const status = request.url?.startsWith('/broken') ? 500 : 200
      response.writeHead(status).end('a body that holds Bearer s3cret')
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  origin = `http://127.0.0.1:${address.port}`
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

function connectors(secret?: string) {
  const operation = (name: string, method: string, timeoutMs?: number) => ({
    name,
    method,
    path: `/${name}`,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })
  const connector = parseConnector('sis', {
    kind: 'http',
    url: origin,
    ...(secret === undefined ? {} : { secret }),
    operations: [
      operation('enroll', 'POST'),
      operation('find', 'GET'),
      operation('broken', 'POST'),
      operation('moved', 'POST'),
      operation('slow', 'POST', 100),
    ],
  })
  return new Map([['sis', connector]])
}

function call(operation: string, secrets = {}, secret?: string) {
  const request = {
    name: `connector:sis.${operation}`,
    params: { student: 's-1' },
    idempotencyKey: 'op-1:0',
  }
  // The other system of this suite is on the loopback address (ADR 0024).
  const egress = { privateHosts: ['127.0.0.1'] }
  return callConnector(connectors(secret), secrets, request, undefined, egress)
}

test('#84 SE-6 I3 every call carries its idempotency key, again on a retry', async () => {
  received.length = 0
  expect(await call('broken')).toBe('http 500')
  expect(await call('broken')).toBe('http 500')
  expect(received.map((request) => request.headers['idempotency-key'])).toEqual([
    'op-1:0',
    'op-1:0',
  ])
  expect(received[0]?.body).toBe('{"student":"s-1"}')
})

test('#84 SE-6 a read sends its parameters in the query', async () => {
  received.length = 0
  expect(await call('find')).toBe('sent')
  expect(received[0]?.url).toBe('/find?student=s-1')
})

test('#84 SE-6 a call that takes too long ends with a timeout', async () => {
  expect(await call('slow')).toBe('timeout')
})

test('#84 SE-6 a redirect is not followed', async () => {
  received.length = 0
  expect(await call('moved')).toBe('http 302')
  expect(received.map((request) => request.url)).toEqual(['/moved'])
})

test('#84 SE-6 a secret goes to its own origin and to no other', async () => {
  received.length = 0
  const secrets = { sis: { authorization: 'Bearer s3cret', origin } }
  expect(await call('enroll', secrets, 'sis')).toBe('sent')
  expect(received[0]?.headers.authorization).toBe('Bearer s3cret')

  received.length = 0
  const elsewhere = { sis: { authorization: 'Bearer s3cret', origin: 'https://sis.example.edu' } }
  expect(await call('enroll', elsewhere, 'sis')).toBe('the secret is not for this destination')
  expect(await call('enroll', {}, 'sis')).toBe('the secret is not configured')
  expect(received).toEqual([])
})

test('#84 SE-6 an outcome never holds the secret or the response', async () => {
  const bad = { sis: { authorization: 'Bearer s3cret\nx', origin } }
  expect(await call('enroll', bad, 'sis')).toBe('the secret is not a header value')
})

test('#84 SE-6 the secrets come from the file or the environment and survive a rewrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coforms-connectors-'))
  const path = join(dir, 'coforms.toml')
  try {
    const sis = { authorization: 'Bearer s3cret', origin: 'https://sis.example.edu' }
    writeConfig({ ...defaultConfig, connectorSecrets: { sis } }, path)
    const flags = new Map([['--config', [path]]])
    expect(loadConfig(flags, {}).connectorSecrets).toEqual({ sis })
    const env = { COFORMS_CONNECTOR_SECRETS: JSON.stringify({ lms: sis }) }
    expect(Object.keys(loadConfig(flags, env).connectorSecrets)).toEqual(['sis', 'lms'])
    for (const broken of ['{"sis": "Bearer s3cret"}', '{"sis": Bearer s3cret']) {
      expect(() => loadConfig(flags, { COFORMS_CONNECTOR_SECRETS: broken })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining('s3cret') })
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
