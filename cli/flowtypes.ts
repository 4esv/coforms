import type { Field, FlowDefinition, FlowStep } from '../engine/definition.js'
import { fieldsOf } from '../engine/definition.js'

// DX-1, DX-5, FM-1, FM-7: the TypeScript types of the values of a flow, for a
// person who reads submissions through the API.

/** Write the types. `source` says which definition they come from. */
export function typesOf(slug: string, source: string, definition: FlowDefinition): string {
  const name = pascal(slug)
  const fields = new Map<string, { readonly field: Field; readonly always: boolean }>()
  for (const [index, step] of definition.steps.entries()) {
    for (const field of fieldsOf(step)) {
      if (['static', 'signature'].includes(field.control) || fields.has(field.key)) continue
      fields.set(field.key, { field, always: index === 0 && isAlways(step, field) })
    }
  }
  const lines = [
    `// ${source}. Written by \`coforms flow types\`; run it again when the flow changes.`,
    '',
    '/** The values of a submitted request. A value that a later step or a rule decides on may be absent. */',
    `export type ${name}Values = {`,
  ]
  for (const { field, always } of fields.values()) {
    if (field.label !== undefined) lines.push(`  /** ${field.label.replaceAll('*/', '* /')} */`)
    lines.push(`  ${property(field.key)}${always ? '' : '?'}: ${typeOf(field)}`)
  }
  lines.push('}', '', '/** The steps, in order. */')
  lines.push(`export type ${name}Step = ${union(definition.steps.map((step) => step.key))}`)
  lines.push(
    '',
    '/** The outcomes of each step that has any. */',
    `export type ${name}Outcomes = {`
  )
  for (const step of definition.steps) {
    if ((step.outcomes ?? []).length === 0) continue
    lines.push(`  ${property(step.key)}: ${union(step.outcomes ?? [])}`)
  }
  lines.push('}', '')
  return lines.join('\n')
}

/** Whether a submit is refused without the field: required, shown, and out of reach of a rule. */
function isAlways(step: FlowStep, field: Field): boolean {
  if (field.required !== true) return false
  if (step.visible !== undefined && !step.visible.includes(field.key)) return false
  const section = step.sections?.find((one) => one.fields.some((entry) => entry.key === field.key))
  return !(step.rules ?? []).some(
    (rule) =>
      (rule.effect === 'hide' || rule.effect === 'skip') &&
      rule.targets.some((target) => target === field.key || target === `section:${section?.key}`)
  )
}

/** The type of the value that a control records (FM-1, fields.ts). */
function typeOf(field: Field): string {
  const option = field.options === undefined ? 'string' : union(field.options)
  switch (field.control) {
    case 'number':
    case 'money':
      return 'number'
    case 'checkbox':
      return 'boolean'
    case 'yes-no':
      return "'yes' | 'no'"
    case 'select':
    case 'radio':
      return option
    case 'multi-select':
      return `Array<${option}>`
    case 'repeating':
      return 'Array<Record<string, unknown>>'
    default:
      return 'string'
  }
}

function union(names: readonly string[]): string {
  return names.length === 0 ? 'never' : names.map(quoted).join(' | ')
}

function quoted(text: string): string {
  return `'${JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
}

function property(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : quoted(key)
}

function pascal(slug: string): string {
  const name = slug
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return /^[A-Za-z]/.test(name) ? name : `Flow${name}`
}
