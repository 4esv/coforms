// DX-6, DR-1: the file that holds the test cases of a flow (schemas/cases/v1.json).
//
// `readCases` is strict: a misspelled expectation would otherwise pass for ever.
// The types stand apart from the runner (cases.ts), because a case file in
// TypeScript imports them (sdk/) into a project that has none of the engine.

import type { JsonValue } from './definition.js'
import { minutesOfDuration } from './duration.js'

export type Data = Readonly<Record<string, JsonValue>>

/** What a case says of a field, and `section:<key>` of a section. */
export const FIELD_STATES = [
  'shown',
  'hidden',
  'required',
  'optional',
  'locked',
  'skipped',
  'collapsed',
] as const
export type FieldState = (typeof FIELD_STATES)[number]

/** The kinds of email that a case names. */
export const EMAIL_KINDS = [
  'assigned',
  'reminder',
  'escalation',
  'sent back',
  'unroutable',
  'ended',
  'completed',
] as const
export type EmailKind = (typeof EMAIL_KINDS)[number]

/** One email that must be sent. A part that is left out may be anything. */
export type ExpectedEmail = {
  readonly to?: string
  readonly step?: string
  /** One part of the step that the email is about (WF-6). */
  readonly part?: string
  readonly kind?: EmailKind
}

/** One person who acts on the step where the submission stands. */
export type CaseAction = {
  readonly by: string
  /** The button. Absent submits the request form again, after a send back to it. */
  readonly outcome?: string
  readonly data?: Data
  readonly comment?: string
  /** The step a send back returns to; the request form when it is left out. */
  readonly to?: string
  /** The part that the person decides for (WF-6); needed when they belong to more than one. */
  readonly part?: string
}

/** What must follow. Only what a case names is checked. */
export type Expectation = {
  /** Every step that runs, in order. */
  readonly route?: readonly string[]
  /** Every step that a condition skips. */
  readonly skipped?: readonly string[]
  /** The parts of a step that apply, by step (WF-6). */
  readonly parts?: Readonly<Record<string, readonly string[]>>
  /** The people that a step goes to, or one part of it as `step/part`. An empty list says that nobody can take it. */
  readonly who?: Readonly<Record<string, readonly string[]>>
  /** The buttons of a step. */
  readonly outcomes?: Readonly<Record<string, readonly string[]>>
  /** The state of fields on a step, after its rules. */
  readonly fields?: Readonly<
    Record<string, Readonly<Record<string, FieldState | readonly FieldState[]>>>
  >
  /** Every email of the case, in any order. */
  readonly emails?: readonly ExpectedEmail[]
  /** The step where the submission stands after the actions. */
  readonly at?: string
  /** The parts that the open step still waits for after the actions (WF-6). */
  readonly waits?: readonly string[]
  /** Whether the submission is done after the actions. */
  readonly done?: boolean
  /**
   * The last action, or the submit when there is none, is refused: `true`,
   * words of the reason, or the message of each field.
   */
  readonly refused?: true | string | Readonly<Record<string, string>>
}

export type Case = {
  readonly name: string
  readonly starter?: string
  /** Merged over the data of the file. `null` takes a value away. */
  readonly data?: Data
  readonly actions?: readonly CaseAction[]
  /** How long the submission then waits: the reminders and the escalation of that time are sent. */
  readonly after?: string
  readonly expect: Expectation
}

/** The test cases of one flow, with the people they need. */
export type CaseFile = {
  readonly people?: Readonly<Record<string, { readonly manager?: string }>>
  readonly teams?: Readonly<Record<string, readonly string[]>>
  readonly groups?: Readonly<Record<string, readonly string[]>>
  /** Who submits, when the case does not say. */
  readonly starter?: string
  /** The values that every case starts from. */
  readonly data?: Data
  readonly cases: readonly Case[]
}

/** Read a case file from parsed JSON. It throws with the path of the first part that is wrong. */
export function readCases(body: unknown): CaseFile {
  const file = objectAt(body, 'the case file', [
    'people',
    'teams',
    'groups',
    'starter',
    'data',
    'cases',
  ])
  for (const [name, person] of Object.entries(recordAt(file.people, 'people'))) {
    const { manager } = objectAt(person, `people.${name}`, ['manager'])
    textAt(manager, `people.${name}.manager`)
  }
  for (const kind of ['teams', 'groups']) {
    for (const [name, members] of Object.entries(recordAt(file[kind], kind))) {
      textsAt(members, `${kind}.${name}`)
    }
  }
  textAt(file.starter, 'starter')
  recordAt(file.data, 'data')
  if (!Array.isArray(file.cases) || file.cases.length === 0) {
    throw new Error('cases: cases must be a list with at least one case')
  }
  const names = new Set<string>()
  for (const [index, one] of file.cases.entries()) {
    const name = readCase(one, `cases[${index}]`)
    if (names.has(name)) throw new Error(`cases: two cases have the name "${name}"`)
    names.add(name)
    if ((one as Case).starter === undefined && file.starter === undefined) {
      throw new Error(`cases: cases[${index}] has no starter, and the file gives none`)
    }
  }
  return file as unknown as CaseFile
}

function readCase(body: unknown, path: string): string {
  const one = objectAt(body, path, ['name', 'starter', 'data', 'actions', 'after', 'expect'])
  if (typeof one.name !== 'string' || one.name.trim() === '') {
    throw new Error(`cases: ${path} has no name`)
  }
  textAt(one.starter, `${path}.starter`)
  recordAt(one.data, `${path}.data`)
  textAt(one.after, `${path}.after`)
  if (typeof one.after === 'string') minutesOfDuration(one.after, `cases: ${path}.after`)
  for (const [index, body] of listAt(one.actions, `${path}.actions`).entries()) {
    const at = `${path}.actions[${index}]`
    const action = objectAt(body, at, ['by', 'outcome', 'data', 'comment', 'to', 'part'])
    if (typeof action.by !== 'string') throw new Error(`cases: ${at} does not say who acts (by)`)
    for (const key of ['outcome', 'comment', 'to', 'part']) textAt(action[key], `${at}.${key}`)
    recordAt(action.data, `${at}.data`)
  }
  readExpectation(one.expect, `${path}.expect`)
  return one.name
}

function readExpectation(body: unknown, path: string): void {
  if (body === undefined) throw new Error(`cases: ${path} is missing`)
  const expect = objectAt(body, path, [
    'route',
    'skipped',
    'parts',
    'who',
    'outcomes',
    'fields',
    'emails',
    'at',
    'waits',
    'done',
    'refused',
  ])
  for (const key of ['route', 'skipped', 'waits']) textsAt(expect[key], `${path}.${key}`)
  for (const key of ['who', 'outcomes', 'parts']) {
    for (const [step, items] of Object.entries(recordAt(expect[key], `${path}.${key}`))) {
      textsAt(items, `${path}.${key}.${step}`)
    }
  }
  for (const [step, states] of Object.entries(recordAt(expect.fields, `${path}.fields`))) {
    for (const [field, wanted] of Object.entries(recordAt(states, `${path}.fields.${step}`))) {
      for (const state of Array.isArray(wanted) ? wanted : [wanted]) {
        if (!FIELD_STATES.includes(state as FieldState)) {
          throw new Error(
            `cases: ${path}.fields.${step}.${field} is ${JSON.stringify(state)}; it can be ${FIELD_STATES.join(', ')}`
          )
        }
      }
    }
  }
  for (const [index, body] of listAt(expect.emails, `${path}.emails`).entries()) {
    const at = `${path}.emails[${index}]`
    const email = objectAt(body, at, ['to', 'step', 'part', 'kind'])
    for (const key of ['to', 'step', 'part', 'kind']) textAt(email[key], `${at}.${key}`)
    if (email.kind !== undefined && !EMAIL_KINDS.includes(email.kind as EmailKind)) {
      throw new Error(
        `cases: ${at}.kind is ${JSON.stringify(email.kind)}; it can be ${EMAIL_KINDS.join(', ')}`
      )
    }
  }
  textAt(expect.at, `${path}.at`)
  if (expect.done !== undefined && typeof expect.done !== 'boolean') {
    throw new Error(`cases: ${path}.done must be true or false`)
  }
  const { refused } = expect
  if (refused !== undefined && refused !== true && typeof refused !== 'string') {
    for (const [field, message] of Object.entries(recordAt(refused, `${path}.refused`))) {
      textAt(message, `${path}.refused.${field}`)
    }
  }
}

function recordAt(value: unknown, path: string): Readonly<Record<string, unknown>> {
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`cases: ${path} must be an object`)
  }
  return value as Record<string, unknown>
}

/** An object with known keys only. */
function objectAt(
  value: unknown,
  path: string,
  keys: readonly string[]
): Readonly<Record<string, unknown>> {
  const record = recordAt(value, path)
  const unknown = Object.keys(record).find((key) => !keys.includes(key) && key !== '$schema')
  if (unknown !== undefined) {
    throw new Error(`cases: ${path} has no ${unknown}; it can have ${keys.join(', ')}`)
  }
  return record
}

function listAt(value: unknown, path: string): readonly unknown[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`cases: ${path} must be a list`)
  return value
}

function textsAt(value: unknown, path: string): void {
  if (listAt(value, path).some((item) => typeof item !== 'string')) {
    throw new Error(`cases: ${path} must be a list of strings`)
  }
}

function textAt(value: unknown, path: string): void {
  if (value !== undefined && typeof value !== 'string') {
    throw new Error(`cases: ${path} must be a string`)
  }
}
