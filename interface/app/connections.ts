// SE-6, SE-7, ADR 0023: connections in words, apart from the DOM. The server
// answers an outcome in a few fixed words; here a person reads what happened.
// The ready-made shapes are ordinary connector definitions, filled in.

import type { Tone } from './ui.js'

/** The two kinds of definition, as the API document describes them. */
export type HttpDefinition = {
  readonly kind: 'http'
  readonly purpose?: string
  readonly url: string
  readonly secret?: string
  readonly operations: readonly {
    readonly name: string
    readonly access?: 'read' | 'write'
    readonly method: string
    readonly path: string
    readonly params?: readonly string[]
    readonly timeoutMs?: number
  }[]
}
export type SqlDefinition = {
  readonly kind: 'sql'
  readonly operations: readonly { readonly name: string; readonly query: string }[]
}
export type Definition = HttpDefinition | SqlDefinition

/** What became of a call. A demo that sends nothing is no error. */
export function outcomeWords(outcome: string): { readonly text: string; readonly tone: Tone } {
  if (outcome === 'sent') return { text: 'Arrived', tone: 'good' }
  if (/\bdemo\b/i.test(outcome)) return { text: 'Not sent, this is a demo', tone: 'plain' }
  const status = /^http (\d+)$/.exec(outcome)?.[1]
  if (status !== undefined) return { text: `Refused by the other system (${status})`, tone: 'bad' }
  const words: Readonly<Record<string, string>> = {
    timeout: 'The other system did not answer in time',
    unreachable: 'The other system could not be reached',
    'the secret is not configured': 'Its secret is not set on the server',
    'the secret is not for this destination': 'Its secret is for another address',
    'the secret is not a header value': 'Its secret does not fit in a header',
    'the operation is not configured': 'This connection no longer exists',
    'the address is private; the installation can allow it in connectors.privateHosts':
      'Its address is inside the network, and the server does not allow that one',
    'a parameter is missing': 'A value it needs was empty',
    'the answer is not JSON of at most 1 MB': 'The answer was not JSON of at most 1 MB',
  }
  return { text: words[outcome] ?? outcome, tone: 'bad' }
}

/** What became of the call of a submission, with whether it is tried again by itself. */
export function callWords(call: {
  readonly status: string
  readonly attempts: number
  readonly lastError?: string
}): { readonly text: string; readonly tone: Tone; readonly retry: boolean } {
  if (call.status === 'sent') return { ...outcomeWords('sent'), retry: false }
  if (call.status === 'suppressed') return { ...outcomeWords('demo'), retry: false }
  if (call.status !== 'failed') return { text: 'Waiting to go out', tone: 'plain', retry: false }
  const { text, tone } = outcomeWords(call.lastError ?? 'it did not arrive')
  if (tone === 'plain') return { text, tone, retry: false }
  return call.attempts < 5
    ? { text: `${text}. It is tried again by itself.`, tone: 'warn', retry: false }
    : { text: `${text}. Tried ${call.attempts} times.`, tone, retry: true }
}

export type Preset = 'webhook' | 'chat' | 'api'

/** The ready-made shapes, with what the form of each one starts with. */
export const PRESETS: Readonly<
  Record<
    Preset,
    {
      readonly label: string
      readonly says: string
      readonly name: string
      readonly address: string
      readonly definition: HttpDefinition
    }
  >
> = {
  webhook: {
    label: 'Webhook',
    says: 'Posts the number, the form, the step, the answer and the fields you choose to an address, signed.',
    name: 'webhook',
    address: 'https://example.edu/hooks/coforms',
    definition: {
      kind: 'http',
      url: '',
      secret: 'webhook',
      operations: [{ name: 'notify', access: 'write', method: 'POST', path: '/' }],
    },
  },
  chat: {
    label: 'Chat message',
    says: 'Posts a message to a channel through an incoming webhook, as Slack and Mattermost make them.',
    name: 'chat',
    address: 'https://hooks.slack.com',
    definition: {
      kind: 'http',
      url: '',
      secret: 'chat',
      operations: [
        { name: 'message', access: 'write', method: 'POST', path: '/', params: ['text'] },
      ],
    },
  },
  api: {
    label: 'Another system',
    says: 'Reads lists for a form, or sends what a step decided, through an HTTP API.',
    name: '',
    address: 'https://sis.example.edu/api',
    definition: {
      kind: 'http',
      url: '',
      operations: [{ name: '', access: 'read', method: 'GET', path: '/' }],
    },
  },
}

/** The shape that a definition has, to say the right things beside its fields. */
export function presetOf(definition: HttpDefinition): Preset {
  const [operation, ...more] = definition.operations
  if (more.length > 0 || operation?.method !== 'POST') return 'api'
  if (operation.params?.length === 1 && operation.params[0] === 'text') return 'chat'
  return operation.name === 'notify' ? 'webhook' : 'api'
}

/** A name that a connector or an operation may have, made from what a person types. */
export function nameFrom(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 63)
}

/**
 * The address without its secret part. The address of a chat webhook is its
 * secret, so the page drops everything after the host before it sends anything.
 */
export function chatOrigin(address: string): string {
  return URL.canParse(address) ? new URL(address).origin : address
}

/** What the administrator of the server puts in its configuration for a connection. */
export function secretLines(preset: Preset, secret: string, address: string): string {
  const origin = URL.canParse(address) ? new URL(address).origin : 'https://…'
  const held = {
    webhook: 'signingKey = "a long random text that the receiver also has"',
    chat: 'path = "/services/…"  # the rest of the webhook address',
    api: 'authorization = "Bearer …"',
  }[preset]
  return `[connectorSecrets.${secret}]\norigin = "${origin}"\n${held}`
}
