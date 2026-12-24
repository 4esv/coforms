// FM-1, FM-3: the edits of a step that edits.ts does not have: its sections,
// and one act on several fields. Pure, on the model that `edit` hands out.

import {
  fieldOf,
  fieldsInOrder,
  keyFrom,
  placeField,
  removeField,
} from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderSection,
  type BuilderStep,
  splitList,
} from '../../../../app/builder/model.js'

/** The target of a rule that names a section. */
export const sectionTarget = (key: string): string => `section:${key}`

const freshSection = /^section_?(\d+)$/

/** The name of a section on the screen; a new one says so. */
export function sectionName(section: { readonly key: string; readonly label?: string }): string {
  if (section.label !== undefined && section.label.trim() !== '') return section.label.trim()
  const { key } = section
  const fresh = freshSection.exec(key)
  if (fresh !== null) return `Section ${fresh[1]}`
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words === '' ? 'Untitled section' : words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Add a section after another one, or at the end. A step shows flat fields or
 * sections, so the first section takes the fields that are there.
 */
export function addSection(step: BuilderStep, after?: string): string {
  const taken = step.sections.map((section) => section.key)
  let number = step.sections.length + 1
  while (taken.includes(`section_${number}`)) number += 1
  const key = `section_${number}`
  const at = taken.indexOf(after ?? '')
  step.sections.splice(at === -1 ? taken.length : at + 1, 0, { key, collapsed: false })
  if (step.sections.length === 1) for (const field of step.fields) field.section = key
  return key
}

/**
 * Give a section another name. A new one takes its key from the name; after
 * that only the label changes, so that no condition loses it. Returns the key.
 */
export function renameSection(step: BuilderStep, key: string, text: string): string {
  const section = step.sections.find((entry) => entry.key === key)
  const name = text.trim()
  if (section === undefined || name === '' || name === sectionName(section)) return key
  const fresh = freshSection.test(key) && section.label === undefined
  section.label = name
  if (!fresh) return key
  const next = keyFrom(
    name.toLowerCase(),
    step.sections.filter((entry) => entry !== section).map((entry) => entry.key)
  )
  if (next === '') return key
  section.key = next
  if (sectionName({ key: next }) === name) delete section.label
  for (const field of step.fields) if (field.section === key) field.section = next
  for (const rule of step.rules) {
    rule.targets = splitList(rule.targets)
      .map((target) => (target === sectionTarget(key) ? sectionTarget(next) : target))
      .join(', ')
  }
  return next
}

/** Remove a section. Its fields go with it, or join the section beside it. */
export function removeSection(step: BuilderStep, key: string, withFields: boolean): void {
  const at = step.sections.findIndex((entry) => entry.key === key)
  if (at === -1) return
  const inside = fieldsInSection(step, key).map((field) => field.key)
  if (withFields) for (const field of inside) removeField(step, field)
  const heir = step.sections[at - 1] ?? step.sections[at + 1]
  step.sections.splice(at, 1)
  for (const field of step.fields) if (field.section === key) field.section = heir?.key ?? ''
  for (const rule of step.rules) {
    rule.targets = splitList(rule.targets)
      .filter((target) => target !== sectionTarget(key))
      .join(', ')
  }
  step.rules = step.rules.filter((rule) => rule.targets !== '')
}

/** Put a section before another one, or at the end. */
export function placeSection(step: BuilderStep, key: string, before?: string): void {
  if (key === before) return
  const section = step.sections.find((entry) => entry.key === key)
  if (section === undefined) return
  const rest = step.sections.filter((entry) => entry !== section)
  const at = rest.findIndex((entry) => entry.key === before)
  rest.splice(at === -1 ? rest.length : at, 0, section)
  step.sections = rest
}

/** The fields that the form shows in a section, in order. */
export function fieldsInSection(step: BuilderStep, key: string): readonly BuilderField[] {
  const known = new Set(step.sections.map((section) => section.key))
  const first = step.sections[0]?.key
  return fieldsInOrder(step).filter(
    (field) => field.section === key || (key === first && !known.has(field.section))
  )
}

/** The parts of a step as the outline and the canvas show them; flat fields are one part without a section. */
export function partsOfStep(
  step: BuilderStep
): readonly { readonly section?: BuilderSection; readonly fields: readonly BuilderField[] }[] {
  if (step.sections.length === 0) return [{ fields: step.fields }]
  return step.sections.map((section) => ({ section, fields: fieldsInSection(step, section.key) }))
}

/** Move fields together to a place, in the order that they have on the form. */
export function placeFields(
  step: BuilderStep,
  keys: readonly string[],
  section: string,
  before: string | undefined
): void {
  const moving = fieldsInOrder(step)
    .map((field) => field.key)
    .filter((key) => keys.includes(key))
  // A place inside the moving fields is the place after them.
  const order = fieldsInOrder(step)
  let at = order.findIndex((field) => field.key === before)
  while (at !== -1 && at < order.length && moving.includes(order[at]?.key ?? '')) at += 1
  const next = at === -1 ? undefined : order[at]
  const target = next !== undefined && next.section === section ? next.key : undefined
  for (const key of moving) placeField(step, key, section, target)
}

/** The chosen fields in the order of the form. */
export function inOrder(step: BuilderStep, keys: readonly string[]): readonly BuilderField[] {
  return fieldsInOrder(step).filter((field) => keys.includes(field.key))
}

/** Set or clear "required" on every chosen field: one that is not required makes all required. */
export function toggleRequired(step: BuilderStep, keys: readonly string[]): void {
  const fields = keys
    .map((key) => fieldOf(step, key))
    .filter((field) => field !== undefined && field.control !== 'static') as BuilderField[]
  const next = fields.some((field) => !field.required)
  for (const field of fields) field.required = next
}
