// Issue #294, DF-1, FM-1, FM-2, FM-3: the edits the builder makes to its model
// beyond typing in one place: adding, moving, removing and renaming steps and
// fields, with every reference to them kept in step. Pure functions (I6).

import {
  type BuilderControl,
  type BuilderField,
  type BuilderModel,
  type BuilderStep,
  CHOICE_CONTROLS,
  type Condition,
  defaultStep,
  splitList,
} from './model.js'

/** The words a key shows as when nothing else names the thing: `chair_review` is "Chair review". */
export function wordsOf(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words === '' ? 'Untitled' : words.charAt(0).toUpperCase() + words.slice(1)
}

/** The name of a step on the screen; a step nobody named says so. */
export function stepName(step: { readonly key: string }): string {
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
export function addStep(model: BuilderModel, at: number): string {
  const taken = model.steps.map((step) => step.key)
  let number = model.steps.length + 1
  while (taken.includes(`step${number}`)) number += 1
  const key = `step${number}`
  const last = at >= model.steps.length
  const previous = model.steps.at(-1)
  if (last && previous !== undefined && ['', 'submit'].includes(previous.outcomes.trim())) {
    if (model.steps.length > 1) previous.outcomes = 'approve'
  }
  model.steps.splice(at, 0, { ...defaultStep(number), key, outcomes: 'approve, reject' })
  return key
}

/** Move a step to a position in the list without it. */
export function moveStep(model: BuilderModel, key: string, to: number): void {
  const from = model.steps.findIndex((step) => step.key === key)
  const [step] = from === -1 ? [] : model.steps.splice(from, 1)
  if (step !== undefined) model.steps.splice(Math.max(0, to), 0, step)
  settleFirst(model)
}

/** One person fills in the first step, so it cannot wait for several (AS-7). */
function settleFirst(model: BuilderModel): void {
  const [first] = model.steps
  if (first !== undefined) first.completion = ''
}

export function removeStep(model: BuilderModel, key: string): void {
  if (model.steps.length <= 1) return
  model.steps = model.steps.filter((step) => step.key !== key)
  settleFirst(model)
  if (model.finalStep === key) model.finalStep = ''
}

/** Give a step a new key, and the final step with it. Returns the key it has now. */
export function renameStep(model: BuilderModel, key: string, text: string): string {
  const step = stepOf(model, key)
  const others = model.steps.filter((entry) => entry !== step).map((entry) => entry.key)
  const next = keyFrom(text, others)
  if (step === undefined || next === '') return key
  step.key = next
  if (model.finalStep === key) model.finalStep = next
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
  step.editable = without(step.editable, key)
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
  field.key = next
  const swap = (list: string): string =>
    splitList(list)
      .map((entry) => (entry === key ? next : entry))
      .join(', ')
  step.visible = swap(step.visible)
  step.editable = swap(step.editable)
  for (const rule of step.rules) rule.targets = swap(rule.targets)
  for (const entry of model.steps) {
    entry.targets = entry.targets.map((target) =>
      target === `field:${key}` ? `field:${next}` : target
    )
    if (entry.skipWhen !== undefined) entry.skipWhen = renamed(entry.skipWhen, key, next)
    for (const rule of entry.rules) rule.when = renamed(rule.when, key, next)
  }
  return next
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
