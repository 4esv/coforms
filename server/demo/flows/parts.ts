// Issue #295, DE-4, FM-1, FM-3: the small pieces that the demo flows share.

import type { Field, FlowDefinition, JsonValue, Section } from '../../../engine/definition.js'
import type { Transitions } from '../../../engine/transitions.js'
import type { Cast, PersonKey } from '../people.js'
import type { Moment } from '../script.js'

/** One flow of the demo organization. */
export type DemoFlow = {
  readonly key: string
  readonly title: string
  /** The field that says what a request is about, for a list and a heading. */
  readonly subject: string
  /** The flow owner: gets the alerts, reassigns and cancels. */
  readonly owner: PersonKey
  readonly definition: (cast: Cast) => FlowDefinition
  /** An earlier version, so the change feed and the diff have something to show. */
  readonly earlier?: {
    readonly definition: (cast: Cast) => FlowDefinition
    readonly until: Moment
  }
  /** What the owner works on and has not published. */
  readonly next?: (cast: Cast) => FlowDefinition
}

/** A rejection ends the submission and says why (WF-2, ADR 0018). */
export const REJECTION: Transitions = { reject: { end: 'rejected', comment: 'required' } }

/** A rejection, and an approval that names its conditions. */
export const DECISION: Transitions = {
  ...REJECTION,
  approve_with_conditions: { next: true, comment: 'required' },
}

/** One day in minutes, the unit of a reminder and a deadline. */
export const DAY = 24 * 60

/**
 * Fields of an earlier step, shown again for the person who decides. The step
 * leaves them out of `editable`, so they are read-only, and nothing requires
 * them a second time.
 */
export function shown(fields: readonly Field[]): readonly Field[] {
  return fields
    .filter((field) => field.control !== 'static')
    .map(({ required: _required, default: _default, ...field }) => field)
}

/** A section of an earlier step, shown again. */
export function shownSection(section: Section): Section {
  return { ...section, fields: shown(section.fields) }
}

/** The keys that a person can fill in: every field except the static text. */
export function keysOf(...sections: readonly Section[]): readonly string[] {
  return sections
    .flatMap((section) => section.fields)
    .filter((field) => field.control !== 'static')
    .map((field) => field.key)
}

/** Whether a field holds a value. */
export const is = (field: string, value: JsonValue): JsonValue => ({
  '==': [{ var: field }, value],
})
export const isNot = (field: string, value: JsonValue): JsonValue => ({
  '!=': [{ var: field }, value],
})
export const above = (field: string, limit: number): JsonValue => ({
  '>': [{ var: field }, limit],
})
export const upTo = (field: string, limit: number): JsonValue => ({
  '<=': [{ var: field }, limit],
})
export const isOneOf = (field: string, values: readonly string[]): JsonValue => ({
  in: [{ var: field }, values],
})
export const isNoneOf = (field: string, values: readonly string[]): JsonValue => ({
  '!': [isOneOf(field, values)],
})

/** The departments of the two colleges, which route to their dean. */
export const ENGINEERING = ['Civil Engineering', 'Electrical Engineering'] as const
export const ARTS_AND_SCIENCES = ['Chemistry', 'History'] as const

export const DEPARTMENTS = [
  ...ENGINEERING,
  ...ARTS_AND_SCIENCES,
  'Accounts Payable',
  'Enterprise Applications',
  'Facilities Services',
  'Human Resources',
  'Information Security',
  'Legal Affairs',
  'Procurement Services',
  'Registrar',
  'Research Administration',
] as const

/** Where the money of a request comes from. */
export const FUNDING = [
  'Department operating budget',
  'Sponsored project',
  'Gift or endowment',
  'Capital project',
] as const

const field = (
  control: Field['control'],
  key: string,
  label: string,
  more: Omit<Field, 'key' | 'control' | 'label'> = {}
): Field => ({
  key,
  control,
  label,
  ...(control === 'money' || (control === 'repeating' && /price|cost|value/.test(label))
    ? { currency: 'USD' }
    : {}),
  ...more,
})

/** The field that every request has: the department it is for. */
export const department: Field = field('select', 'department', 'Department', {
  options: DEPARTMENTS,
  required: true,
})

export const costCenter: Field = field('text', 'cost_center', 'Cost center', {
  required: true,
})

/** A field that must be filled in, and one that may stay empty. */
export const must = (
  control: Field['control'],
  key: string,
  label: string,
  options?: readonly string[]
): Field =>
  field(control, key, label, { ...(options === undefined ? {} : { options }), required: true })

export const may = (
  control: Field['control'],
  key: string,
  label: string,
  options?: readonly string[]
): Field => field(control, key, label, options === undefined ? {} : { options })

/** A line of help between the fields. */
export const help = (key: string, label: string): Field => field('static', key, label)

/** A signature with the statement that it stands under (FM-8). */
export const signature = (key: string, label: string, statement: string): Field =>
  field('signature', key, label, { statement, required: true })
