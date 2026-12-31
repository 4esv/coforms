// What the draft still needs before people can use it, as far as the model can
// tell. The server decides at the publication (A9); these say it earlier.

import {
  fieldLabels,
  fieldName,
  fieldOf,
  fieldsInOrder,
  readsOf,
  stepName,
  unsureReads,
} from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderModel,
  type BuilderStep,
  CHOICE_CONTROLS,
  type Condition,
  optionList,
  splitList,
} from '../../../../app/builder/model.js'
import { nameOfPart } from '../../../../app/builder/parts.js'
import { hidesNothing, ruleWords } from '../fields/rules.js'
import { partsOf, placeOf } from './places.js'
import { sectionName } from './sections.js'
import { accessOf, homeOf } from './shared.js'

export interface FormProblem {
  /** An error is a form that nobody can complete; a warning is likely a mistake. */
  readonly level: 'error' | 'warning'
  readonly words: string
  readonly place: string
  /** Where one repairs it, when the place does not say so. */
  readonly tab?: 'fields' | 'workflow'
}

/** The tab where one repairs a problem: a field on the form, the rest in the workflow. */
export const tabOfProblem = ({ place, tab }: FormProblem): 'fields' | 'workflow' =>
  tab ?? (partsOf(place).field === undefined ? 'workflow' : 'fields')

export function problemsOf(model: BuilderModel): readonly FormProblem[] {
  const found: FormProblem[] = []
  const labels = fieldLabels(model)
  const known = new Set(labels.keys())
  if (model.steps.every((step) => step.fields.length === 0)) {
    found.push({
      level: 'warning',
      words: 'The form has no fields',
      place: placeOf(model.steps[0]?.key),
      tab: 'fields',
    })
  }
  for (const step of model.steps) {
    const place = placeOf(step.key)
    const name = stepName(step)
    // The model shows "Requester" for a step without a target, so the draft itself says it.
    // The people of a step with parts are in its parts, each with a check of its own (WF-6).
    const targets = step.raw?.targets
    if (step.parts.length === 0 && Array.isArray(targets) && targets.length === 0) {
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
      if (homeOf(model, field.key) === step && nobodyFillsIn(model, field)) {
        found.push({
          level: 'warning',
          words: `Nobody can fill in ${fieldName(field)}: ${name}${step === model.steps.at(-1) ? ' only shows' : ' and the steps after it only show'} it`,
          place: at,
        })
      }
      for (const rule of step.rules) {
        if (!splitList(rule.targets).includes(field.key) || !hidesNothing(step, rule)) continue
        const says = ruleWords(model, step, rule)
        found.push({
          level: 'warning',
          words: `${fieldName(field)} in ${name} is ${says.charAt(0).toLowerCase()}${says.slice(1)}`,
          place: at,
        })
      }
    }
    found.push(...ofConditions(model, step))
    const reads = [
      ...readsOf(step.skipWhen),
      ...step.rules.flatMap((rule) => readsOf(rule.when)),
      ...step.parts.flatMap((part) => readsOf(part.skipWhen)),
    ].filter((key) => !key.startsWith('context.') && !known.has(key.split('.')[0] ?? key))
    for (const key of new Set(reads)) {
      found.push({
        level: 'error',
        words: `A condition of ${name} reads a field that does not exist${key === '' ? '' : `: ${key}`}`,
        place,
      })
    }
    // A copy on a later step is never required; the step that asks decides (FM-3).
    const unsure = new Set(unsureReads(model, step.skipWhen).map((field) => field.key))
    for (const key of unsure) {
      const field = fieldOf(homeOf(model, key), key)
      if (field === undefined || field.required || field.control === 'yes-no') continue
      found.push({
        level: 'warning',
        words: `${name} is skipped by ${fieldName(field)}, which people may leave empty`,
        place,
      })
    }
  }
  return found
}

/** Whether every step only shows a field that has no value of its own (FM-3). */
const nobodyFillsIn = (model: BuilderModel, field: BuilderField): boolean =>
  field.control !== 'static' &&
  field.raw?.default === undefined &&
  field.raw?.valueFrom === undefined &&
  !model.steps.some((step) => accessOf(step, field.key) === 'edit')

/** The conditions of the fields of a step that have no answer to read, or nothing to compare it with. */
function ofConditions(model: BuilderModel, step: BuilderStep): readonly FormProblem[] {
  const found: FormProblem[] = []
  const index = model.steps.indexOf(step)
  const labels = fieldLabels(model)
  for (const rule of step.rules) {
    const [target = ''] = splitList(rule.targets)
    const isSection = target.startsWith('section:')
    const section = step.sections.find((entry) => `section:${entry.key}` === target)
    const about =
      isSection && section !== undefined ? sectionName(section) : (labels.get(target) ?? target)
    const place = placeOf(step.key, isSection ? undefined : target)
    const say = (level: FormProblem['level'], words: string): void => {
      if (found.some((entry) => entry.words === words)) return
      found.push({
        level,
        words: `A condition of ${about} ${words}`,
        place,
        ...(isSection ? { tab: 'fields' as const } : {}),
      })
    }
    for (const key of new Set(readsOf(rule.when))) {
      const home = homeOf(model, key)
      if (home !== undefined && model.steps.indexOf(home) > index)
        say('error', `reads ${labels.get(key) ?? key}, which a later step asks`)
    }
    for (const key of new Set(emptyValues(rule.when)))
      say('warning', `compares ${labels.get(key) ?? key} with nothing`)
    for (const [key, option] of goneOptions(model, rule.when))
      say('warning', `reads “${option}”, which ${labels.get(key) ?? key} does not offer`)
  }
  // The conditions that decide who gets the request.
  const route = [
    [stepName(step), step.skipWhen] as const,
    ...step.parts.map(
      (part) => [`${nameOfPart(part)} (${stepName(step)})`, part.skipWhen] as const
    ),
  ]
  for (const [about, condition] of route) {
    if (condition === undefined) continue
    for (const [key, option] of goneOptions(model, condition))
      found.push({
        level: 'warning',
        words: `A condition of ${about} reads “${option}”, which ${labels.get(key) ?? key} does not offer`,
        place: placeOf(step.key),
      })
  }
  return found
}

/** The fields that a condition compares with an empty value. */
function emptyValues(condition: Condition): readonly string[] {
  if (condition.kind === 'group') return condition.items.flatMap(emptyValues)
  if (condition.kind === 'not') return emptyValues(condition.item)
  if (condition.kind !== 'compare') return []
  const { left, right } = condition
  return right === '' || (Array.isArray(right) && right.length === 0) ? [left] : []
}

/** The options that a condition compares with and that their field no longer has. */
function goneOptions(
  model: BuilderModel,
  condition: Condition
): readonly (readonly [key: string, option: string])[] {
  if (condition.kind === 'group') return condition.items.flatMap((item) => goneOptions(model, item))
  if (condition.kind === 'not') return goneOptions(model, condition.item)
  if (condition.kind !== 'compare') return []
  const { left, right } = condition
  const field = fieldOf(homeOf(model, left), left)
  // A list of another system can offer more than the form knows (FM-6).
  if (field === undefined || !CHOICE_CONTROLS.has(field.control)) return []
  if (field.raw?.optionsFrom !== undefined) return []
  const offered = optionList(field)
  return (Array.isArray(right) ? right : [right])
    .map(String)
    .filter((option) => option !== '' && !offered.includes(option))
    .map((option) => [left, option] as const)
}
