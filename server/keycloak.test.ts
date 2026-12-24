import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { defaultConfig } from './config.js'
import { oidcConfiguration } from './keycloak.js'

// A container calls Keycloak at one address and a browser at another. The
// server reads the discovery document at the first and still holds it to the
// issuer at the second.

const PUBLIC = 'http://public.invalid'
let internal = ''

const server = createServer((request, response) => {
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
