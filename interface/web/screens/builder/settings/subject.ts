// VT-7, ADR 0026: the subject of a request is a text with the keys of fields in
// braces. A person reads and picks labels, the definition keeps keys. Pure.

import { fieldName } from '../../../../app/builder/edits.js'
import type { BuilderField } from '../../../../app/builder/model.js'

export const MAX_SUBJECT = 200

/** The template with the label of each field: `Travel to {Destination}`. */
export function withLabels(template: string, fields: readonly BuilderField[]): string {
  return template.replace(/\{([^{}]*)\}/g, (whole, key: string) => {
    const field = fields.find((entry) => entry.key === key.trim())
    return field === undefined ? whole : `{${fieldName(field)}}`
  })
}

/** The template with keys again. A label that two fields have means the first. */
export function withKeys(text: string, fields: readonly BuilderField[]): string {
  return text.replace(/\{([^{}]*)\}/g, (whole, words: string) => {
    const wanted = words.trim()
    const field =
      fields.find((entry) => fieldName(entry) === wanted) ??
      fields.find((entry) => fieldName(entry).toLowerCase() === wanted.toLowerCase()) ??
      fields.find((entry) => entry.key === wanted)
    return field === undefined ? whole : `{${field.key}}`
  })
}

/** Why the server would refuse the template, or undefined. */
export function subjectProblem(text: string, fields: readonly BuilderField[]): string | undefined {
  if (text.trim() === '') return undefined
  const template = withKeys(text, fields)
  if (template.trim().length > MAX_SUBJECT) return `Use at most ${MAX_SUBJECT} characters.`
  for (const [, words = ''] of template.matchAll(/\{([^{}]*)\}/g)) {
    if (!fields.some((field) => field.key === words.trim()))
      return words.trim() === ''
        ? 'Name a field between the braces.'
        : `No field is called “${words.trim()}”.`
  }
  if (/[{}]/.test(template.replace(/\{[^{}]*\}/g, ''))) return 'A brace has no pair.'
  return undefined
}

/** A made-up answer of each kind, for the example under the template. */
export function exampleOf(field: BuilderField): string {
  const value = field.raw?.default
  if (typeof value === 'string' && value !== '') return value
  if (typeof value === 'number') return value.toLocaleString()
  const options = field.options
    .split('\n')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  switch (field.control) {
    case 'number':
      return '12'
    case 'money':
      return '1,250.00'
    case 'date':
      return '14 Jan 2027'
    case 'yes-no':
    case 'checkbox':
      return 'Yes'
    case 'email':
      return 'name@example.org'
    case 'phone':
      return '555 0100'
    case 'user':
      return 'Dana Fox'
    case 'select':
    case 'radio':
    case 'multi-select':
      return options[0] ?? 'First option'
    default:
      return 'Example answer'
  }
}

/** The answers of a request, in words, by the key of the field. */
export type Answers = Readonly<Record<string, string>>

/** What a list shows for a request: with the answers of one, else with made-up ones. */
export function exampleSubject(
  template: string,
  title: string,
  fields: readonly BuilderField[],
  answers: Answers = {}
): string {
  const said = (field: BuilderField): string => answers[field.key] ?? exampleOf(field)
  if (template.trim() === '') {
    const text = fields.find((field) => field.control === 'text')
    return text === undefined ? title : `${title}: ${said(text)}`
  }
  const words = template.replace(/\{([^{}]*)\}/g, (_, key: string) => {
    const field = fields.find((entry) => entry.key === key.trim())
    return field === undefined ? '' : said(field)
  })
  return words.replace(/\s+/g, ' ').trim() || title
}

/** Put a field at the caret. */
export function insertField(
  text: string,
  at: number,
  name: string
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, at)
  const after = text.slice(at)
  const gap = before === '' || /[\s(]$/.test(before) ? '' : ' '
  const token = `${gap}{${name}}`
  return { text: before + token + after, caret: at + token.length }
}
