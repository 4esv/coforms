import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { parseConnector } from '../engine/connector.js'
import { defaultConfig, loadConfig } from './config.js'
import { callConnector, egressOf } from './connectors.js'
import { DEMO_CALLS_NOTHING, type Egress, isPrivateAddress, PRIVATE_ADDRESS } from './egress.js'
import { type IntentContext, resolveClientOperation } from './intents.js'

// ADR 0024, SE-6, I8: a connector call reaches no address inside the network
// of the server, unless the installation names it.

let server: Server
let port = 0
const received: string[] = []

beforeAll(async () => {
  server = createServer((request, response) => {
    received.push(request.url ?? '')
    if (request.url === '/away')
      response.writeHead(302, { location: `http://127.0.0.1:${port}/in` })
    response.end('{"rooms":["A1"]}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
})
afterAll(() => {
  server.close()
})

function call(url: string, egress?: Egress, path = '/read'): Promise<string> {
  const connector = parseConnector('sis', {
    kind: 'http',
    url,
    operations: [{ name: 'read', method: 'GET', path, timeoutMs: 2000 }],
  })
  const request = { name: 'connector:sis.read', params: {}, idempotencyKey: 'k' }
  return callConnector(new Map([['sis', connector]]), {}, request, () => undefined, egress)
}

describe('ADR 0024 the address of a connector call', () => {
  test.each([
    '127.0.0.1',
    '127.9.9.9',
    '0.0.0.0',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.100.100.200',
    '169.254.169.254',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '::7f00:1',
    '64:ff9b::10.0.0.1',
    '2002:7f00:1::',
    'fd00:ec2::254',
    'fe80::1%eth0',
    'not an address',
  ])('%s is private', (address) => {
    expect(isPrivateAddress(address)).toBe(true)
  })

  test.each(['8.8.8.8', '172.32.0.1', '192.169.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    '%s is public',
    (address) => {
      expect(isPrivateAddress(address)).toBe(false)
    }
  )

  test('SE-6 a call to a private address is refused in every spelling, also through a name', async () => {
    received.length = 0
    for (const host of [
      '127.0.0.1',
      '2130706433',
      '0x7f.1',
      '[::1]',
      '[::ffff:7f00:1]',
      'localhost',
    ])
      expect(await call(`http://${host}:${port}`)).toBe(PRIVATE_ADDRESS)
    expect(await call('http://169.254.169.254')).toBe(PRIVATE_ADDRESS)
    expect(received).toEqual([])
  })

  test('SE-6 the installation can allow a name, an address or a range', async () => {
    const url = `http://localhost:${port}`
    expect(await call(url, { privateHosts: ['localhost'] })).toBe('sent')
    expect(await call(url, { privateHosts: ['127.0.0.0/8', '::1'] })).toBe('sent')
    expect(await call(url, { privateHosts: ['10.0.0.0/8', 'other.example'] })).toBe(PRIVATE_ADDRESS)
  })

  test('SE-6 a redirect to a private address is not followed', async () => {
    received.length = 0
    expect(await call(`http://127.0.0.1:${port}`, { privateHosts: ['127.0.0.1'] }, '/away')).toBe(
      'http 302'
    )
    expect(received).toEqual(['/away'])
  })

  test('ID-7 a demo server makes no call and takes no connector', async () => {
    const demo = { ...defaultConfig, identity: { provider: 'demo' as const, demoKey: '' } }
    expect(await call(`http://127.0.0.1:${port}`, egressOf(demo))).toBe(DEMO_CALLS_NOTHING)
    const context = { principal: { id: 'p' }, grants: [], demo: true } as unknown as IntentContext
    expect(
      resolveClientOperation(context, { type: 'config.connector.changed@1', id: 'a', at: 1 })
    ).toMatchObject({ status: 403, code: 'demo-connectors' })
  })

  test('ADR 0011 the allowed hosts come from the environment', () => {
    const env = {
      COFORMS_CONFIG: '/nowhere',
      COFORMS_CONNECTOR_PRIVATE_HOSTS: 'erp.test, 10.0.0.0/8',
    }
    expect(loadConfig(new Map(), env).connectors.privateHosts).toEqual(['erp.test', '10.0.0.0/8'])
  })
})
