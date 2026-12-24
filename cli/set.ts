// FM-1, FM-8, DX-3: `--set key=value` for a task's form. The control of the
// field says how to read the text. The server validates the value again (FM-4).

import type { InstanceField } from '../interface/client/client.js'

/** What stands before the name in the value of a signature field. */
const SIGNED = 'signed:'

/** Read every `--set` against the fields of the current step. */
export function valuesOf(
  sets: readonly string[],
  fields: readonly InstanceField[]
): Record<string, unknown> {
  return Object.fromEntries(
    sets.map((text) => {
      const at = text.indexOf('=')
      if (at < 1) throw new Error(`--set takes <field>=<value>, not ${text}`)
      const key = text.slice(0, at)
      const field = fields.find((entry) => entry.key === key)
      if (field === undefined) {
        const known = fields.map((entry) => entry.key).join(', ') || 'none'
        throw new Error(`--set: the step shows no field ${key}; its fields are ${known}`)
      }
      return [key, readValue(field, text.slice(at + 1))]
    })
  )
}

function readValue(field: InstanceField, text: string): unknown {
  switch (field.control) {
    case 'signature':
      if (!text.startsWith(SIGNED)) {
        throw new Error(`--set: sign ${field.key} with ${field.key}="${SIGNED}Your name"`)
      }
      return { typed: text.slice(SIGNED.length) }
    case 'number':
    case 'money': {
      const number = Number(text)
      if (text.trim() === '' || !Number.isFinite(number)) {
        throw new Error(`--set: ${field.key} must be a number, not ${text}`)
      }
      return number
    }
    case 'checkbox':
      if (text !== 'true' && text !== 'false') {
        throw new Error(`--set: ${field.key} must be true or false, not ${text}`)
      }
      return text === 'true'
    case 'multi-select':
      return text === '' ? [] : text.split(',').map((entry) => entry.trim())
    case 'repeating':
      throw new Error(`--set: ${field.key} is a list of records; use --data <file>`)
    default:
      return text
  }
}
