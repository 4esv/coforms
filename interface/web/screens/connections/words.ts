// Connections in words: the state of one and since when, what became of a call,
// the ready-made shapes, and what the server needs for a secret. Pure.

import type { Tone } from '../../lib/words.js'
import type { State } from '../../ui/status.js'
import type { Call, Connection, Definition, HttpDefinition } from './api.js'

const REASONS: Readonly<Record<string, string>> = {
  timeout: 'No answer in time',
  unreachable: 'The other system could not be reached',
  'the secret is not configured': 'The secret is not set on the server',
  'the secret is not for this destination': 'The secret is for another address',
  'the secret is not a header value': 'The secret does not fit in a header',
  'the operation is not configured': 'The operation does not exist any more',
  'the address is private; the installation can allow it in connectors.privateHosts':
    'The address is inside the network, and the server does not allow it',
  'a parameter is missing': 'A value that it needs was empty',
  'the answer is not JSON of at most 1 MB': 'The answer was not JSON of at most 1 MB',
}

/** What became of a call. A demo that sends nothing is no error. */
export function outcomeWords(outcome: string): State {
  if (outcome === 'sent') return { key: 'sent', label: 'Delivered', tone: 'success' }
  if (/\bdemo\b/i.test(outcome)) {
    return { key: 'suppressed', label: 'Sending is off', tone: 'neutral' }
  }
  const status = /^http (\d+)$/.exec(outcome)?.[1]
  const label =
    status === undefined
      ? (REASONS[outcome] ?? outcome)
      : `Refused by the other system (HTTP ${status})`
  return { key: 'failed', label, tone: 'error' }
}
export const failedCall = (call: Call): boolean => outcomeWords(call.outcome).key === 'failed'

export interface Health {
  readonly state: State
  /** The first of the calls in a row that say so; undefined when it goes back further than the calls kept. */
  readonly since: number | undefined
  /** Why, when it is not well. */
  readonly reason: string | undefined
}

const state = (key: string, label: string, tone: Tone): State => ({ key, label, tone })

/** How a connection is, from its secret and its last calls; on a server that calls nothing it is off. */
export function healthOf(connection: Connection, off = false): Health {
  if (off) {
    return {
      state: state('demo', 'Switched off', 'neutral'),
      since: undefined,
      reason: 'This server calls no other system.',
    }
  }
  const calls = [...(connection.calls ?? [])].sort((a, b) => b.at - a.at)
  const [last] = calls
  if (connection.secretReady === false) {
    return {
      state: state('secret-missing', 'Secret missing', 'warning'),
      since: undefined,
      reason: 'The server has no value for its secret, so every call fails.',
    }
  }
  if (last === undefined) {
    return {
      state: state('unused', 'Not called', 'neutral'),
      since: undefined,
      reason: undefined,
    }
  }
  const kind = outcomeWords(last.outcome)
  const end = calls.findIndex((call) => outcomeWords(call.outcome).key !== kind.key)
  const since = end === -1 ? undefined : calls[end - 1]?.at
  if (kind.key === 'failed') {
    return {
      state: state('failing', 'Failing', 'error'),
      since: since ?? calls.at(-1)?.at,
      reason: kind.label,
    }
  }
  if (kind.key === 'suppressed') {
    return {
      state: state('demo', 'Switched off', 'neutral'),
      since: undefined,
      reason: undefined,
    }
  }
  return { state: state('working', 'Working', 'success'), since, reason: undefined }
}

export function hostOf(definition: Definition | undefined): string | undefined {
  if (definition?.kind !== 'http') return undefined
  return URL.canParse(definition.url) ? new URL(definition.url).host : definition.url
}

export type Preset = 'webhook' | 'chat' | 'http'

export const PRESETS: Readonly<
  Record<
    Preset,
    {
      readonly label: string
      readonly description: string
      readonly name: string
      readonly address: string
      readonly definition: HttpDefinition
    }
  >
> = {
  http: {
    label: 'HTTP API',
    description: 'Reads lists for a form, or sends what a step decided.',
    name: '',
    address: 'https://records.example.edu/api',
    definition: {
      kind: 'http',
      url: '',
      operations: [{ name: '', access: 'read', method: 'GET', path: '/' }],
    },
  },
  webhook: {
    label: 'Webhook',
    description:
      'Posts the request, the step, the outcome and the chosen fields, with a signature.',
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
    description: 'Posts a message to a channel through an incoming webhook.',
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
}
export const presetNamed = (name: string | null): Preset | undefined =>
  name !== null && name in PRESETS ? (name as Preset) : undefined

/** The shape that a definition has. */
export function presetOf(definition: Definition | undefined): Preset | 'sql' {
  if (definition?.kind === 'sql') return 'sql'
  const [operation, ...more] = definition?.operations ?? []
  if (more.length > 0 || operation?.method !== 'POST') return 'http'
  if (operation.params?.length === 1 && operation.params[0] === 'text') return 'chat'
  return operation.name === 'notify' ? 'webhook' : 'http'
}
export function typeOf(connection: Connection): string {
  const preset = connection.kind === 'sql' ? 'sql' : presetOf(connection.definition)
  return preset === 'sql' ? 'SQL database' : PRESETS[preset].label
}

/** A name that a connection or an operation may have, from what a person types. */
export function nameFrom(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 63)
}

/** The host of a chat webhook. The rest of its address is a secret and does not leave the page. */
export const withoutPath = (address: string): string =>
  URL.canParse(address) ? new URL(address).origin : address

/** What whoever runs the server adds to its configuration. It names the secret and holds no value. */
export function secretLines(preset: Preset, secret: string, address: string): string {
  const origin = URL.canParse(address) ? new URL(address).origin : 'https://…'
  const value = {
    webhook: 'signingKey = "a long random text that the receiver also has"',
    chat: 'path = "/services/…"  # the rest of the webhook address',
    http: 'authorization = "Bearer …"',
  }[preset]
  return `[connectorSecrets.${secret}]\norigin = "${origin}"\n${value}`
}

/** Whether a definition of a form calls a connection: a call of a step, or a list or default of a field. */
export function usesConnection(definition: unknown, name: string): boolean {
  if (Array.isArray(definition)) return definition.some((part) => usesConnection(part, name))
  if (typeof definition !== 'object' || definition === null) return false
  return Object.entries(definition).some(([key, value]) =>
    ['operation', 'optionsFrom', 'valueFrom'].includes(key) && typeof value === 'string'
      ? value.startsWith(`${name}.`)
      : usesConnection(value, name)
  )
}

export interface FormValues {
  readonly name: string
  readonly purpose: string
  readonly url: string
  readonly secret: string
  readonly operations: readonly {
    readonly name: string
    readonly access: 'read' | 'write'
    readonly method: string
    readonly path: string
    readonly params: string
    readonly timeoutMs?: number
  }[]
}

export function valuesOf(definition: HttpDefinition, name: string): FormValues {
  return {
    name,
    purpose: definition.purpose ?? '',
    url: definition.url,
    secret: definition.secret ?? '',
    operations: definition.operations.map((one) => ({
      name: one.name,
      access: one.access ?? 'write',
      method: one.method,
      path: one.path,
      params: (one.params ?? []).join(', '),
      ...(one.timeoutMs === undefined ? {} : { timeoutMs: one.timeoutMs }),
    })),
  }
}

/** The definition that the server gets. */
export function definitionFrom(values: FormValues, preset: Preset): HttpDefinition {
  const secret = nameFrom(values.secret)
  const url = values.url.trim()
  return {
    kind: 'http',
    ...(values.purpose.trim() === '' ? {} : { purpose: values.purpose.trim() }),
    url: preset === 'chat' ? withoutPath(url) : url,
    ...(secret === '' ? {} : { secret }),
    operations: values.operations.map(({ params, name, path, ...rest }) => {
      const names = params.split(/[\s,]+/).filter((entry) => entry !== '')
      return {
        ...rest,
        name: nameFrom(name),
        path: path.trim(),
        ...(names.length === 0 ? {} : { params: names }),
      }
    }),
  }
}

/** What is missing before the server can be asked, by field. */
export function missingIn(
  values: FormValues,
  taken: readonly string[]
): Readonly<Record<string, string>> {
  const found: Record<string, string> = {}
  const name = nameFrom(values.name)
  if (name === '') found.name = 'Name the connection.'
  else if (taken.includes(name) || name === 'new') found.name = 'Another connection has this name.'
  if (!/^https?:\/\/[^/]/.test(values.url.trim())) {
    found.url = 'Enter a whole address that begins with https://.'
  }
  values.operations.forEach((operation, index) => {
    if (nameFrom(operation.name) === '') found[`operation-${index}`] = 'Name the operation.'
    else if (
      values.operations.findIndex((one) => nameFrom(one.name) === nameFrom(operation.name)) !==
      index
    ) {
      found[`operation-${index}`] = 'Another operation has this name.'
    }
  })
  return found
}
