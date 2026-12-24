// Issue #79, FM-6, A3: connector read operations supply option lists and
// default values. The server runs the reads and hands their answers here,
// keyed by `connector.operation`; this module applies them to a form. It calls
// nothing and reads no I/O (I6).

import type { JsonValue } from './definition.js'
import { type Field, type FlowDefinition, type FlowStep, fieldsOf } from './definition.js'

/** What each read answered. A read that failed has no entry. */
export type Sources = Readonly<Record<string, JsonValue>>

/** The reads that a step's fields name, each one time. */
export function sourceNames(step: FlowStep): readonly string[] {
  const names = fieldsOf(step).flatMap((field) => [field.optionsFrom, field.valueFrom])
  return [...new Set(names.filter((name): name is string => name !== undefined))]
}

/**
 * The text or number of one item of an answer: itself, the `value` of an
 * object, or the first column of a row.
 */
function scalarOf(item: JsonValue | undefined): string | number | boolean | undefined {
  const value = Array.isArray(item)
    ? item[0]
    : typeof item === 'object' && item !== null
      ? (item as Readonly<Record<string, JsonValue>>).value
      : item
  return typeof value === 'object' ? undefined : value
}

/** The field with the options that its read answered. */
function withOptions(field: Field, sources: Sources): Field {
  const answer = field.optionsFrom === undefined ? undefined : sources[field.optionsFrom]
  if (!Array.isArray(answer)) return field
  const options = answer.map(scalarOf).filter((value) => value !== undefined)
  return { ...field, options: [...new Set(options.map(String))] }
}

/** The definition with every option list that the reads supplied. */
export function withSources(definition: FlowDefinition, sources: Sources = {}): FlowDefinition {
  const apply = (field: Field) => withOptions(field, sources)
  return {
    ...definition,
    steps: definition.steps.map((step) => ({
      ...step,
      ...(step.fields === undefined ? {} : { fields: step.fields.map(apply) }),
      ...(step.sections === undefined
        ? {}
        : {
            sections: step.sections.map((section) => ({
              ...section,
              fields: section.fields.map(apply),
            })),
          }),
    })),
  }
}

/** The default of each field whose read answered one: the first item. */
export function sourcedDefaults(
  step: FlowStep | undefined,
  sources: Sources = {}
): Readonly<Record<string, JsonValue>> {
  if (step === undefined) return {}
  return Object.fromEntries(
    fieldsOf(step).flatMap((field) => {
      const answer = field.valueFrom === undefined ? undefined : sources[field.valueFrom]
      const value = scalarOf(Array.isArray(answer) ? answer[0] : answer)
      return value === undefined ? [] : [[field.key, value]]
    })
  )
}

/** What the reads supply to one form: the options and the default of each field. */
export function formSources(definition: FlowDefinition, sources: Sources) {
  const step = withSources(definition, sources).steps[0]
  if (step === undefined) return { options: {}, defaults: {} }
  const options = fieldsOf(step).flatMap((field) =>
    field.optionsFrom === undefined || field.options === undefined
      ? []
      : [[field.key, field.options]]
  )
  return { options: Object.fromEntries(options), defaults: sourcedDefaults(step, sources) }
}
