import { expect, test } from 'vitest'
import {
  callWords,
  chatOrigin,
  nameFrom,
  outcomeWords,
  PRESETS,
  presetOf,
  secretLines,
} from './connections.js'

// SE-6, A4, ADR 0023: an outcome in words, and the ready-made shapes.

test('SE-6 an outcome reads as what happened, and a demo as no error', () => {
  expect(outcomeWords('sent')).toEqual({ text: 'Arrived', tone: 'good' })
  expect(outcomeWords('http 503').text).toContain('503')
  expect(outcomeWords('not sent, this is a demo')).toEqual({
    text: 'Not sent, this is a demo',
    tone: 'plain',
  })
})

test('SE-6 a call offers another try only when nothing else will try it', () => {
  expect(callWords({ status: 'failed', attempts: 2, lastError: 'timeout' }).retry).toBe(false)
  expect(callWords({ status: 'failed', attempts: 5, lastError: 'timeout' }).retry).toBe(true)
  expect(callWords({ status: 'failed', attempts: 5, lastError: 'this is a demo' }).retry).toBe(
    false
  )
  expect(callWords({ status: 'sent', attempts: 1 }).retry).toBe(false)
})

test('SE-6 the secret part of a chat address never leaves the page', () => {
  expect(chatOrigin('https://hooks.slack.com/services/T0/B0/x')).toBe('https://hooks.slack.com')
  expect(secretLines('chat', 'chat', 'https://hooks.slack.com')).toContain(
    '[connectorSecrets.chat]'
  )
})

test('SE-6 a ready-made shape is recognised again when it is edited', () => {
  for (const preset of ['webhook', 'chat', 'api'] as const)
    expect(presetOf(PRESETS[preset].definition)).toBe(preset)
  expect(nameFrom('  Élèves & Cours 2 ')).toBe('eleves-cours-2')
})
