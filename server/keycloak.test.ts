import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { groupsNamedIn } from '../engine/resolve.js'
import { defaultConfig } from './config.js'
import { directoryGroupMembers, listDirectoryGroups, oidcConfiguration } from './keycloak.js'

// A container calls Keycloak at one address and a browser at another. The
// server reads the discovery document at the first and still holds it to the
// issuer at the second.

const PUBLIC = 'http://public.invalid'
let internal = ''
/** The groups whose members were read. */
const asked: string[] = []

const server = createServer((request, response) => {
  const path = request.url?.split('?')[0] ?? ''
  if (path.endsWith('/token')) {
    response.end(JSON.stringify({ access_token: 'token', expires_in: 60 }))
    return
  }
  if (path.endsWith('/groups')) {
    response.end(
      JSON.stringify([
        { id: 'gone', name: 'Gone' },
        { id: 'here', name: 'Here' },
      ])
    )
    return
  }
  if (path.endsWith('/members')) {
    asked.push(path.split('/').at(-2) ?? '')
    if (path.includes('down')) {
      response.statusCode = 503
      response.end('{}')
      return
    }
    response.statusCode = path.includes('gone') ? 404 : 200
    response.end(path.includes('gone') ? '{"error":"Could not find group"}' : '[{"id":"ana"}]')
    return
  }
  const realm = request.url?.split('/')[2]
  const issuer = `${realm === 'other' ? 'http://elsewhere.invalid' : PUBLIC}/realms/${realm}`
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify({ issuer, token_endpoint: `${internal}/token` }))
})

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  internal = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

function config(realm: string) {
  return {
    ...defaultConfig,
    keycloak: { ...defaultConfig.keycloak, url: internal, publicUrl: PUBLIC, realm },
  }
}

test('discovery goes to the internal address and names the public issuer', async () => {
  const configuration = await oidcConfiguration(config('coforms-local'))
  expect(configuration.serverMetadata().issuer).toBe(`${PUBLIC}/realms/coforms-local`)
})

test('discovery refuses a provider that names another issuer', async () => {
  await expect(oidcConfiguration(config('other'))).rejects.toThrow()
})

test('I10 a group that is deleted while the groups are read holds nobody, and the read goes on', async () => {
  const groups = await listDirectoryGroups(config('coforms-local'))
  expect(groups.map(({ id, members }) => [id, members.length])).toEqual([
    ['gone', 0],
    ['here', 1],
  ])
})

test('AS-4 I10 an action reads the groups its form names, and an outage is not an empty group', async () => {
  const definition = {
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }] },
      {
        key: 'review',
        targets: [{ group: 'here' }, { group: 'gone' }],
        escalation: { add: [{ group: 'here' }] },
      },
    ],
  }
  asked.length = 0
  const members = await directoryGroupMembers(config('coforms-local'), groupsNamedIn(definition))
  expect([...members]).toEqual([
    ['here', ['ana']],
    ['gone', []],
  ])
  expect(asked.toSorted()).toEqual(['gone', 'here'])
  await expect(directoryGroupMembers(config('coforms-local'), ['down'])).rejects.toThrow('503')
})
