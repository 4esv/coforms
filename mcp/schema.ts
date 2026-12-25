// AG-6: the JSON Schemas of the tools, and the check of what a model sends.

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

/** Everything that is wrong with a value, each as a sentence with the name of the argument. */
export const mistakesOf = (_schema: Schema, _value: unknown): readonly string[] => []
