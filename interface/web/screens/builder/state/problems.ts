// What the draft still needs before people can use it, as far as the model can
// tell. The server decides at the publication (A9); these say it earlier.

import {
  fieldLabels,
  fieldName,
  fieldsInOrder,
  readsOf,
  stepName,
  unsureReads,
} from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  CHOICE_CONTROLS,
  optionList,
  splitList,
} from '../../../../app/builder/model.js'
import { placeOf } from './places.js'

export interface FormProblem {
  /** An error is a form that nobody can complete; a warning is likely a mistake. */
  readonly level: 'error' | 'warning'
  readonly words: string
  readonly place: string
}

export function problemsOf(model: BuilderModel): readonly FormProblem[] {
  const found: FormProblem[] = []
  const labels = fieldLabels(model)
  const known = new Set(labels.keys())
  if (model.steps.every((step) => step.fields.length === 0)) {
    found.push({
      level: 'error',
      words: 'The form has no fields',
      place: placeOf(model.steps[0]?.key),
    })
  }
  const earlier = new Set<string>()
  for (const step of model.steps) {
    const place = placeOf(step.key)
    const name = stepName(step)
    // The model shows "Requester" for a step without a target, so the draft itself says it.
    const targets = step.raw?.targets
    if (Array.isArray(targets) && targets.length === 0) {
      found.push({ level: 'error', words: `${name} has no assignee`, place })
    }
    if (splitList(step.outcomes).length === 0) {
      found.push({
        level: 'error',
        words: `${name} has no outcome, so nobody can finish it`,
        place,
      })
    }
    for (const field of fieldsInOrder(step)) {
      const at = placeOf(step.key, field.key)
      if (CHOICE_CONTROLS.has(field.control) && field.raw?.optionsFrom === undefined) {
        if (optionList(field).length === 0) {
          found.push({ level: 'error', words: `${fieldName(field)} has no options`, place: at })
        }
      }
      if (field.label.trim() === '') {
        found.push({ level: 'warning', words: `A field in ${name} has no label`, place: at })
      }
      earlier.add(field.key)
    }
    const reads = [
      ...readsOf(step.skipWhen),
      ...step.rules.flatMap((rule) => readsOf(rule.when)),
    ].filter((key) => !key.startsWith('context.') && !known.has(key.split('.')[0] ?? key))
    for (const key of new Set(reads)) {
      found.push({
        level: 'error',
        words: `A condition of ${name} reads a field that does not exist${key === '' ? '' : `: ${key}`}`,
        place,
      })
    }
    for (const field of unsureReads(model, step.skipWhen)) {
      found.push({
        level: 'warning',
        words: `${name} is skipped by ${fieldName(field)}, which people may leave empty`,
        place,
      })
    }
  }
  return found
}
