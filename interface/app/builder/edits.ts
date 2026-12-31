// Issue #294, DF-1, FM-1, FM-2, FM-3: the edits the builder makes to its model
// beyond typing in one place: adding, moving, removing and renaming steps and
// fields, with every reference to them kept in step. Pure functions (I6).

import { outcomeInCalls, renameInCalls } from './mapping.js'
import {
  type BuilderControl,
  type BuilderField,
  type BuilderModel,
  type BuilderStep,
  CHOICE_CONTROLS,
  type Condition,
  defaultStep,
  NOTHING,
  readModel,
  splitList,
  targetsOfStep,
  writeStep,
} from './model.js'

/** The words a key shows as when nothing else names the thing: `chair_review` is "Chair review". */
export function wordsOf(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words === '' ? 'Untitled' : words.charAt(0).toUpperCase() + words.slice(1)
}

/** The words that a definition gives a part, when it does (ADR 0032). */
function labelOf(part: { readonly raw?: Record<string, unknown> }): string | undefined {
  const label = part.raw?.label
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : undefined
}

/** The name of a step on the screen; a step nobody named says so. */
export function stepName(step: {
  readonly key: string
  readonly raw?: Record<string, unknown>
}): string {
  const label = labelOf(step)
  if (label !== undefined) return label
  const fresh = /^step(\d+)$/.exec(step.key)
  return fresh === null ? wordsOf(step.key) : `Step ${fresh[1]}`
}

/** The name of a field on the screen. */
export function fieldName(field: { readonly key: string; readonly label: string }): string {
  if (field.label.trim() !== '') return field.label.trim()
  return isFreshKey(field.key) ? 'Untitled field' : wordsOf(field.key)
}

/** A key from what a person typed; a text that is a key already stays as it is. */
export function keyFrom(text: string, taken: readonly string[]): string {
  const trimmed = text.trim()
  const key = /^[A-Za-z0-9][\w.-]*$/.test(trimmed)
    ? trimmed
    : trimmed
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40)
  if (key === '') return ''
  if (!taken.includes(key)) return key
  let number = 2
  while (taken.includes(`${key}_${number}`)) number += 1
  return `${key}_${number}`
}

/** The start of a key that the builder made and nobody named yet. */
const FRESH = 'field_'

function isFreshKey(key: string): boolean {
  return new RegExp(`^${FRESH}[a-z0-9]{6}$`).test(key)
}

/** The key of a step that nobody named yet, unlike any that another person adds at this moment. */
export const freshStepKey = (token: string): string => `step_${token}`

const isFreshStep = (key: string): boolean => /^step_[0-9a-f]{6}$/.test(key)

export function stepOf(model: BuilderModel, key: string): BuilderStep | undefined {
  return model.steps.find((step) => step.key === key)
}

export function fieldOf(step: BuilderStep | undefined, key: string): BuilderField | undefined {
  return step?.fields.find((field) => field.key === key)
}

/** Every field key of the flow, which a new key must not repeat. */
function fieldKeys(model: BuilderModel): readonly string[] {
  return ['context', ...model.steps.flatMap((step) => step.fields.map((field) => field.key))]
}

/** Add a step at a position; the step before it gains the outcome that leads on. */
/** Add a step. With a `token`, two people who add one at the same time get two (DF-3). */
export function addStep(model: BuilderModel, at: number, token?: string): string {
  const taken = model.steps.map((step) => step.key)
  let number = model.steps.length + 1
  while (taken.includes(`step${number}`)) number += 1
  const key = token === undefined ? `step${number}` : freshStepKey(token)
  const last = at >= model.steps.length
  const previous = model.steps.at(-1)
  if (last && previous !== undefined && ['', 'submit'].includes(previous.outcomes.trim())) {
    if (model.steps.length > 1) previous.outcomes = 'approve'
  }
  model.steps.splice(at, 0, {
    ...defaultStep(number),
    key,
    outcomes: 'approve, reject',
    ...(token === undefined ? {} : { raw: { label: `Step ${number}` } }),
  })
  return key
}

/** Move a step to a position in the list without it. */
export function moveStep(model: BuilderModel, key: string, to: number): void {
  const from = model.steps.findIndex((step) => step.key === key)
  const [step] = from === -1 ? [] : model.steps.splice(from, 1)
  if (step !== undefined) model.steps.splice(Math.max(0, to), 0, step)
  settleFirst(model)
}

/** One person fills in the first step, so it cannot wait for several people or parts (AS-7, WF-6). */
function settleFirst(model: BuilderModel): void {
  const [first] = model.steps
  if (first === undefined) return
  first.completion = ''
  if (first.parts.length > 0) {
    first.targets = [...targetsOfStep(first)]
    first.parts = []
  }
}

export function removeStep(model: BuilderModel, key: string): void {
  if (model.steps.length <= 1) return
  model.steps = model.steps.filter((step) => step.key !== key)
  settleFirst(model)
  if (model.finalStep === key) model.finalStep = ''
  for (const entry of model.steps) {
    for (const [name, way] of Object.entries(entry.transitions))
      if (way.to === key) delete entry.transitions[name]
  }
}

/** Put a copy of a step after it, with fields of its own. Returns the key of the copy. */
export function copyStep(model: BuilderModel, key: string): string {
  const at = model.steps.findIndex((step) => step.key === key)
  const step = model.steps[at]
  if (step === undefined) return ''
  const copy = structuredClone(step)
  copy.key = keyFrom(
    key,
    model.steps.map((entry) => entry.key)
  )
  const taken = [...fieldKeys(model)]
  for (const field of step.fields) {
    const next = keyFrom(field.key, taken)
    taken.push(next)
    swapKey(copy, [copy], field.key, next)
  }
  model.steps.splice(at + 1, 0, copy)
  return copy.key
}

/** What the clipboard holds of fields: each as the definition writes it. */
export type CopiedFields = { readonly coforms: 'fields'; readonly fields: readonly unknown[] }

/** The text that carries fields to another step or another form. */
export function copyFields(step: BuilderStep, keys: readonly string[]): string {
  const fields = step.fields.filter((field) => keys.includes(field.key))
  const flat = { ...defaultStep(1), fields: fields.map((field) => ({ ...field })) }
  const copied: CopiedFields = {
    coforms: 'fields',
    fields: (writeStep(flat).fields as readonly unknown[] | undefined) ?? [],
  }
  return JSON.stringify(copied)
}

/** The fields that a text carries; none when it is any other text. */
export function readCopied(text: string): readonly BuilderField[] {
  try {
    const held = JSON.parse(text) as Partial<CopiedFields>
    if (held?.coforms !== 'fields' || !Array.isArray(held.fields)) return []
    return (
      readModel({ schemaVersion: 2, steps: [{ key: 'copied', fields: held.fields }] }).steps[0]
        ?.fields ?? []
    )
  } catch {
    return []
  }
}

/** Put copies of fields after a field, or at the end. Returns the keys they have now. */
export function pasteFields(
  model: BuilderModel,
  stepKey: string,
  fields: readonly BuilderField[],
  after?: string
): readonly string[] {
  const step = stepOf(model, stepKey)
  if (step === undefined) return []
  let at = step.fields.findIndex((field) => field.key === after)
  const section = step.fields[at]?.section ?? step.sections.at(-1)?.key ?? ''
  const taken = [...fieldKeys(model)]
  return fields.map((field) => {
    const key = keyFrom(field.key, taken)
    taken.push(key)
    at = at === -1 ? step.fields.length : at + 1
    step.fields.splice(at, 0, { ...structuredClone(field), key, section })
    if (step.visible.trim() !== '') step.visible = addTo(step.visible, key)
    if (step.editable.trim() !== '') step.editable = addTo(step.editable, key)
    return key
  })
}

/** The key of an outcome from its words: "Send back" is `send_back`. */
export function outcomeFrom(text: string, taken: readonly string[]): string {
  return keyFrom(text.trim().toLowerCase(), taken)
}

/** The label that the definition gives an outcome (WF-2, ADR 0032), or undefined. */
export function outcomeLabel(step: BuilderStep, outcome: string): string | undefined {
  const label = (step.raw?.outcomeLabels as Record<string, unknown> | undefined)?.[outcome]
  return typeof label === 'string' ? label : undefined
}

/** Say what people read for an outcome; the key, its destination and the grants on it stay. */
export function labelOutcome(step: BuilderStep, outcome: string, text: string): void {
  const labels = { ...(step.raw?.outcomeLabels as Record<string, unknown> | undefined) }
  if (text.trim() === '' || text.trim() === wordsOf(outcome)) delete labels[outcome]
  else labels[outcome] = text.trim()
  step.raw = { ...step.raw, outcomeLabels: labels }
}

/**
 * Give an outcome another name, and its destination with it. One that has a
 * label keeps its key and gets another label.
 */
export function renameOutcome(step: BuilderStep, outcome: string, text: string): void {
  const held = splitList(step.outcomes)
  if (outcomeLabel(step, outcome) !== undefined) {
    labelOutcome(step, outcome, text)
    return
  }
  if (text.trim() === wordsOf(outcome)) return
  const next = outcomeFrom(
    text,
    held.filter((entry) => entry !== outcome)
  )
  if (next === '' || next === outcome) return
  step.outcomes = held.map((entry) => (entry === outcome ? next : entry)).join(', ')
  outcomeInCalls(step, outcome, next)
  const way = step.transitions[outcome]
  delete step.transitions[outcome]
  if (way !== undefined && next !== 'send_back') step.transitions[next] = way
}

export function removeOutcome(step: BuilderStep, outcome: string): void {
  step.outcomes = without(step.outcomes, outcome)
  outcomeInCalls(step, outcome)
  delete step.transitions[outcome]
}

/** Where an outcome leads, in words (WF-2). */
export function outcomeWords(model: BuilderModel, step: BuilderStep, outcome: string): string {
  if (outcome === 'send_back') return 'Goes back to an earlier step, with a comment'
  const way = step.transitions[outcome]
  if (way?.end !== undefined) return `Ends here: ${wordsOf(way.end)}`
  const at = model.steps.indexOf(step)
  const target = way?.to === undefined ? undefined : stepOf(model, way.to)
  if (target !== undefined)
    return `${model.steps.indexOf(target) < at ? 'Goes back to' : 'Goes to'} ${stepName(target)}`
  const next = model.steps[at + 1]
  return next === undefined ? 'Finishes it' : `Goes on to ${stepName(next)}`
}

/**
 * Give a step another name. A step that has a label keeps its key, which the
 * grants name (AC-4), and gets another label. Else the key follows the name,
 * and the final step with it. Returns the key it has now.
 */
export function renameStep(model: BuilderModel, key: string, text: string): string {
  const step = stepOf(model, key)
  if (step === undefined || text.trim() === '') return key
  const name = text.trim().charAt(0).toUpperCase() + text.trim().slice(1)
  if (labelOf(step) !== undefined && !isFreshStep(key)) {
    step.raw = { ...step.raw, label: name }
    return key
  }
  const others = model.steps.filter((entry) => entry !== step).map((entry) => entry.key)
  const next = keyFrom(text.trim().toLowerCase(), others)
  if (next === '') return key
  const { label: _label, ...raw } = step.raw ?? {}
  if (wordsOf(next) !== name && (isFreshStep(key) || name !== stepName(step)))
    step.raw = { ...raw, label: name }
  else if (isFreshStep(key)) step.raw = raw
  step.key = next
  if (model.finalStep === key) model.finalStep = next
  for (const entry of model.steps) {
    for (const [name, way] of Object.entries(entry.transitions))
      if (way.to === key) entry.transitions[name] = { ...way, to: next }
  }
  return next
}

/** The words a new field of each control starts with, and its options when it needs some. */
const OPTIONS = 'Option 1\nOption 2'

/** Add a field after another one, or at the end. `token` makes its key unlike any other person's. */
export function addField(
  model: BuilderModel,
  stepKey: string,
  control: BuilderControl,
  token: string,
  after?: string
): string {
  const step = stepOf(model, stepKey)
  const key = `${FRESH}${token}`
  if (step === undefined) return ''
  const at = step.fields.findIndex((field) => field.key === after)
  const section = step.fields[at]?.section ?? step.sections.at(-1)?.key ?? ''
  step.fields.splice(at === -1 ? step.fields.length : at + 1, 0, {
    key,
    label: '',
    control,
    options: CHOICE_CONTROLS.has(control) ? OPTIONS : '',
    required: false,
    section,
  })
  if (step.visible.trim() !== '') step.visible = addTo(step.visible, key)
  if (step.editable.trim() !== '') step.editable = addTo(step.editable, key)
  return key
}

/** The fields of a step in the order the form shows them: section by section. */
export function fieldsInOrder(step: BuilderStep): readonly BuilderField[] {
  if (step.sections.length === 0) return step.fields
  const first = step.sections[0]?.key
  const known = new Set(step.sections.map((section) => section.key))
  return step.sections.flatMap((section) =>
    step.fields.filter(
      (field) =>
        field.section === section.key || (section.key === first && !known.has(field.section))
    )
  )
}

/** Move a field one place up or down on the form, into the next section at the edge of one. */
export function moveField(step: BuilderStep, key: string, by: -1 | 1): void {
  const order = fieldsInOrder(step)
  const field = fieldOf(step, key)
  const at = order.findIndex((entry) => entry.key === key)
  if (field === undefined) return
  const neighbor = order[at + by]
  if (neighbor === undefined || neighbor.section !== field.section) {
    const sections = step.sections.map((section) => section.key)
    const section = sections[sections.indexOf(field.section) + by]
    if (section === undefined) return
    placeField(step, key, section, by === 1 ? firstIn(step, section) : undefined)
    return
  }
  const following = order[at + 2]
  const below = following?.section === field.section ? following.key : undefined
  placeField(step, key, field.section, by === -1 ? neighbor.key : below)
}

function firstIn(step: BuilderStep, section: string): string | undefined {
  return step.fields.find((field) => field.section === section)?.key
}

/** Put a field into a section before another field, or at the section's end. */
export function placeField(
  step: BuilderStep,
  key: string,
  section: string,
  before: string | undefined
): void {
  const field = fieldOf(step, key)
  if (field === undefined || before === key) return
  step.fields = [...fieldsInOrder(step)].filter((entry) => entry !== field)
  field.section = section
  const at = step.fields.findIndex((entry) => entry.key === before)
  if (at !== -1) {
    step.fields.splice(at, 0, field)
    return
  }
  const last = step.fields.findLastIndex((entry) => entry.section === section)
  step.fields.splice(last === -1 ? step.fields.length : last + 1, 0, field)
}

/** Remove a field, and its name from the lists and the rules of its step. */
export function removeField(step: BuilderStep, key: string): void {
  step.fields = step.fields.filter((field) => field.key !== key)
  step.visible = without(step.visible, key)
  // A list that named fields never turns into the empty one, which names all.
  if (step.editable.trim() !== '') step.editable = without(step.editable, key) || NOTHING
  for (const part of step.parts) {
    if (part.fields.trim() !== '') part.fields = without(part.fields, key) || NOTHING
  }
  for (const rule of step.rules) rule.targets = without(rule.targets, key)
  step.rules = step.rules.filter((rule) => rule.targets !== '')
}

/** Give a field a new key, everywhere the flow names it. Returns the key it has now. */
export function renameField(
  model: BuilderModel,
  stepKey: string,
  key: string,
  text: string
): string {
  const step = stepOf(model, stepKey)
  const field = fieldOf(step, key)
  const next = keyFrom(
    text,
    fieldKeys(model).filter((entry) => entry !== key)
  )
  if (step === undefined || field === undefined || next === '' || next === key) return key
  swapKey(step, model.steps, key, next)
  const inEmails = model.raw?.emailFields
  if (Array.isArray(inEmails)) {
    const emailFields = inEmails.map((entry) => (entry === key ? next : entry))
    model.raw = { ...model.raw, emailFields }
  }
  return next
}

/** Put a new key in the place of an old one: on the field, on its step's lists and in every step that reads it. */
function swapKey(
  step: BuilderStep,
  readers: readonly BuilderStep[],
  key: string,
  next: string
): void {
  const field = fieldOf(step, key)
  if (field !== undefined) field.key = next
  const swap = (list: string): string =>
    splitList(list)
      .map((entry) => (entry === key ? next : entry))
      .join(', ')
  step.visible = swap(step.visible)
  step.editable = swap(step.editable)
  for (const part of step.parts) part.fields = swap(part.fields)
  for (const rule of step.rules) rule.targets = swap(rule.targets)
  renameInCalls(readers, key, next)
  for (const entry of readers) {
    const named = (targets: readonly string[]): string[] =>
      targets.map((target) => (target === `field:${key}` ? `field:${next}` : target))
    entry.targets = named(entry.targets)
    for (const part of entry.parts) {
      part.targets = named(part.targets)
      if (part.skipWhen !== undefined) part.skipWhen = renamed(part.skipWhen, key, next)
    }
    if (entry.skipWhen !== undefined) entry.skipWhen = renamed(entry.skipWhen, key, next)
    for (const rule of entry.rules) rule.when = renamed(rule.when, key, next)
  }
}

/** The fields that a condition reads, as far as the builder can tell. */
export function readsOf(condition: Condition | undefined): readonly string[] {
  switch (condition?.kind) {
    case 'compare':
      return [condition.left]
    case 'group':
      return condition.items.flatMap(readsOf)
    case 'not':
      return readsOf(condition.item)
    default: {
      const key = answeredKey(condition)
      return key === undefined ? [] : [key]
    }
  }
}

/** The field of a condition that only asks whether it is answered: `{"!!": [{"var": "project"}]}`. */
export function answeredKey(condition: Condition | undefined): string | undefined {
  if (condition?.kind !== 'json') return undefined
  return /^\{"!!":\[\{"var":"([^"\\]+)"\}\]\}$/.exec(condition.text)?.[1]
}

/** The fields a skip condition reads that a person may leave empty: without an answer the engine cannot decide. */
export function unsureReads(
  model: BuilderModel,
  condition: Condition | undefined
): readonly BuilderField[] {
  const keys = new Set(readsOf(condition))
  // The step that shows a field first asks for it; the later ones only show the answer.
  return model.steps
    .flatMap((step) => step.fields)
    .filter((field, at, all) => all.findIndex((entry) => entry.key === field.key) === at)
    .filter((field) => keys.has(field.key) && !field.required)
}

function renamed(condition: Condition, key: string, next: string): Condition {
  switch (condition.kind) {
    case 'compare':
      return condition.left === key ? { ...condition, left: next } : condition
    case 'group':
      return { ...condition, items: condition.items.map((item) => renamed(item, key, next)) }
    case 'not':
      return { ...condition, item: renamed(condition.item, key, next) }
    case 'json':
      return {
        ...condition,
        text: condition.text.replaceAll(`{"var":"${key}"}`, `{"var":"${next}"}`),
      }
  }
}

/** Name a fresh field after its label, once a person has typed one. */
export function settleKey(model: BuilderModel, stepKey: string, key: string): string {
  const label = fieldOf(stepOf(model, stepKey), key)?.label ?? ''
  return isFreshKey(key) && label.trim() !== ''
    ? renameField(model, stepKey, key, label.toLowerCase())
    : key
}

/** Whether a list of field keys names a field; an empty list names every field (FM-3). */
export function lists(list: string, key: string): boolean {
  const keys = splitList(list)
  return keys.length === 0 || keys.includes(key)
}

/** Put a field on such a list, or take it off. */
export function setListed(step: BuilderStep, list: string, key: string, on: boolean): string {
  const all = step.fields.map((field) => field.key)
  const keys = splitList(list).length === 0 ? all : splitList(list)
  const next = all.filter((entry) => (entry === key ? on : keys.includes(entry)))
  // An empty list means every field, so the last name stays on it.
  return next.length === 0 ? list : next.join(', ')
}

function addTo(list: string, key: string): string {
  return [...splitList(list), key].join(', ')
}

function without(list: string, key: string): string {
  return splitList(list)
    .filter((entry) => entry !== key)
    .join(', ')
}

/** The labels of every field of the flow, by key, in definition order (FM-2). */
export function fieldLabels(model: BuilderModel): ReadonlyMap<string, string> {
  const labels = new Map<string, string>()
  for (const step of model.steps) {
    for (const field of step.fields) {
      if (field.key !== '' && !labels.has(field.key)) labels.set(field.key, fieldName(field))
    }
  }
  return labels
}

/** The first comparison a new condition offers: the first field equals nothing yet. */
export function defaultCondition(labels: ReadonlyMap<string, string>): Condition {
  const first = labels.keys().next()
  return { kind: 'compare', op: '==', left: first.done ? 'context.step' : first.value, right: '' }
}
