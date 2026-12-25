// AG-6: the JSON Schemas of the tools, and the check of what a model sends.
//
// The check covers the part of JSON Schema that these builders write and
// nothing else, so it stays small, and it answers in sentences that let a model
// correct its call. mcp/schema.test.ts holds it against a full validator.

import type { JsonObject } from './protocol.js'

export type Schema = JsonObject

export const text = (description: string, more: JsonObject = {}): Schema => ({
  type: 'string',
  description,
  ...more,
})
export const choice = (description: string, values: readonly string[]): Schema => ({
  type: 'string',
  description,
  enum: values,
})
export const whole = (description: string, minimum = 0, maximum?: number): Schema => ({
  type: 'integer',
  description,
  minimum,
  ...(maximum === undefined ? {} : { maximum }),
})
export const flag = (description: string): Schema => ({ type: 'boolean', description })
export const list = (description: string, items: Schema, more: JsonObject = {}): Schema => ({
  type: 'array',
  description,
  items,
  ...more,
})
/** An object whose keys the caller chooses, such as the answers of a form. */
export const open = (description: string): Schema => ({
  type: 'object',
  description,
  additionalProperties: true,
})
/** Any JSON value. */
export const any = (description: string): Schema => ({ description })

/** An object with these keys and no others. The ones in `optional` may be absent. */
export function shape(
  properties: Readonly<Record<string, Schema>>,
  optional: Readonly<Record<string, Schema>> = {},
  description?: string
): Schema {
  const required = Object.keys(properties)
  return {
    type: 'object',
    ...(description === undefined ? {} : { description }),
    properties: { ...properties, ...optional },
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  }
}

/** The shape of the answer of a tool. Each one opens with the sentences, which `runTool` puts there. */
export const answerShape: typeof shape = (properties, optional, description) =>
  shape(
    { summary: text('What a person would be told, and what stands in the data.'), ...properties },
    optional,
    description
  )

/**
 * A schema with its names and types alone, down to the entries of its lists. A
 * client puts the list of tools into every conversation, and an answer explains
 * itself when it comes, so the list says of an answer what a program needs to
 * find its way. Whatever fits the whole schema fits this one.
 */
export function outline(schema: Schema, inList = false): Schema {
  const { type } = schema
  const properties = schema.properties as Readonly<Record<string, Schema>> | undefined
  const items = inList ? undefined : (schema.items as Schema | undefined)
  return {
    ...(type === undefined ? {} : { type }),
    ...(properties === undefined
      ? {}
      : {
          properties: Object.fromEntries(
            Object.entries(properties).map(([key, part]) => [key, outline(part, inList)])
          ),
        }),
    ...(items === undefined ? {} : { items: outline(items, true) }),
  }
}

/** Everything that is wrong with a value, each as a sentence with the name of the argument. */
export function mistakesOf(schema: Schema, value: unknown, name = ''): readonly string[] {
  const at = name === '' ? 'The arguments' : name
  const { type } = schema
  if (type === undefined) return []
  if (type === 'object') {
    if (!isObject(value)) return [`${at} must be an object`]
    const properties = (schema.properties ?? {}) as Readonly<Record<string, Schema>>
    const required = (schema.required ?? []) as readonly string[]
    const inside = (key: string): string => (name === '' ? key : `${name}.${key}`)
    const known = Object.keys(properties)
    return [
      ...required
        .filter((key) => value[key] === undefined)
        .map((key) => `${inside(key)} is missing: ${String(properties[key].description ?? '')}`),
      ...Object.entries(value).flatMap(([key, entry]) => {
        if (Object.hasOwn(properties, key)) {
          return entry === undefined ? [] : mistakesOf(properties[key], entry, inside(key))
        }
        if (schema.additionalProperties !== false) return []
        const names = known.length === 0 ? 'it takes none' : `it takes ${known.join(', ')}`
        return [`${inside(key)} is not an argument; ${names}`]
      }),
    ]
  }
  if (type === 'array') {
    if (!Array.isArray(value)) return [`${at} must be a list`]
    const { minItems = 0, maxItems = Number.POSITIVE_INFINITY } = schema as Limits
    if (value.length < minItems) return [`${at} needs at least ${minItems}`]
    if (value.length > maxItems) return [`${at} takes at most ${maxItems}`]
    return value.flatMap((entry, index) =>
      mistakesOf(schema.items as Schema, entry, `${name}[${index}]`)
    )
  }
  if (type === 'boolean') return typeof value === 'boolean' ? [] : [`${at} must be true or false`]
  if (type === 'integer') {
    const { minimum = Number.MIN_SAFE_INTEGER, maximum = Number.MAX_SAFE_INTEGER } =
      schema as Limits
    if (!Number.isSafeInteger(value)) return [`${at} must be a whole number`]
    const number = value as number
    return number < minimum || number > maximum
      ? [`${at} must be from ${minimum} to ${maximum}`]
      : []
  }
  if (typeof value !== 'string') return [`${at} must be a text`]
  const { minLength = 0, maxLength = Number.POSITIVE_INFINITY, pattern } = schema as Limits
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return [`${at} must be one of ${schema.enum.join(', ')}`]
  }
  if (value.length < minLength) return [`${at} is empty`]
  if (value.length > maxLength) return [`${at} has at most ${maxLength} characters`]
  if (pattern !== undefined && !new RegExp(pattern, 'u').test(value)) {
    return [`${at} does not fit: ${String(schema.description ?? '')}`]
  }
  return []
}

type Limits = {
  readonly minItems?: number
  readonly maxItems?: number
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly pattern?: string
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
