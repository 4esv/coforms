import { expect, test } from 'vitest'
import type { Connection } from './api.js'
import {
  definitionFrom,
  healthOf,
  missingIn,
  outcomeWords,
  PRESETS,
  presetOf,
  secretLines,
  usesConnection,
  valuesOf,
} from './words.js'

const call = (at: number, outcome: string) => ({ operation: 'notify', at, outcome })
const connection = (more: Partial<Connection>): Connection => ({
  name: 'erp',
  kind: 'http',
  operations: [],
  secretReady: true,
  ...more,
})

test('SE-7 a connection fails since the first of the failures in a row', () => {
  const health = healthOf(
    connection({
      calls: [call(4, 'timeout'), call(3, 'http 503'), call(2, 'sent'), call(1, 'timeout')],
    })
  )
  expect(health.state.label).toBe('Failing')
  expect(health.since).toBe(3)
  expect(health.reason).toBe('No answer in time')
})

test('SE-7 a missing secret comes before every call, and an unused connection is no failure', () => {
  expect(healthOf(connection({ secretReady: false, calls: [call(1, 'sent')] })).state.key).toBe(
    'secret-missing'
  )
  expect(healthOf(connection({ calls: [] })).state.tone).toBe('neutral')
  expect(outcomeWords('not sent: this is a demo').tone).toBe('neutral')
})

test('SE-7 what a webhook of a chat hides does not reach the definition', () => {
  const values = {
    ...valuesOf(PRESETS.chat.definition, 'finance-chat'),
    url: 'https://hooks.example.com/services/T0/B0/hidden',
  }
  const definition = definitionFrom(values, 'chat')
  expect(definition.url).toBe('https://hooks.example.com')
  expect(JSON.stringify(definition)).not.toContain('hidden')
  expect(presetOf(definition)).toBe('chat')
})

test('SE-7 the lines for the server name the secret and hold no value', () => {
  expect(secretLines('http', 'erp', 'https://erp.example.edu/api')).toBe(
    '[connectorSecrets.erp]\norigin = "https://erp.example.edu"\nauthorization = "Bearer …"'
  )
})

test('SE-7 the form says what is missing at its field', () => {
  const values = valuesOf(PRESETS.http.definition, '')
  expect(Object.keys(missingIn(values, []))).toEqual(['name', 'url', 'operation-0'])
  expect(missingIn({ ...values, name: 'ERP' }, ['erp']).name).toBe(
    'Another connection has this name.'
  )
})

test('SE-7 a form uses a connection by a call, a list or a default', () => {
  const field = { steps: [{ sections: [{ fields: [{ key: 'a', optionsFrom: 'erp.centers' }] }] }] }
  expect(usesConnection(field, 'erp')).toBe(true)
  expect(usesConnection(field, 'er')).toBe(false)
  expect(usesConnection({ steps: [{ calls: [{ operation: 'erp.post' }] }] }, 'erp')).toBe(true)
})

test('SE-6 a server that calls nothing says so of every connection, whatever the old calls did', () => {
  for (const calls of [[], [call(1, 'sent')], [call(1, 'http 500')]]) {
    expect(healthOf(connection({ calls }), true).state).toMatchObject({
      label: 'Switched off',
      tone: 'neutral',
    })
  }
})
