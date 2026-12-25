// AG-6, DF-1, DF-5, FM-2, FM-5, DX-6, I6: everything that is wrong with a
// definition, in one answer.
//
// `parse` stops at the first mistake, which is right for a push and slow for an
// author, who then finds the next one. This module judges each part of a
// document on its own, and the judge is `parse` itself, so no rule is written
// twice and a part that passes here passes at the push. What it adds are
// warnings: a document that is valid and will not do what its author meant.
// Pure and deterministic (I6): it reads its arguments only.

import type { CaseFile } from './caseFile.js'
import { type CaseResult, mergeData, runCases } from './cases.js'
import { compileRules } from './compile.js'
import {
  CONTEXT_KEY,
  type Field,
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type JsonValue,
  parse,
  type Target,
} from './definition.js'
import type { DefinitionChange } from './edit.js'
import { partsOf, partWarnings } from './parts.js'
import { transitionWarnings } from './transitions.js'
import { walk } from './workflow.js'

/** One reason that a push would refuse the document, and the place in it. */
export type Problem = {
  /** Steps, sections and fields by their keys, as `DefinitionChange.path`; by position where a key is missing or stands twice. */
  readonly path: string
  readonly message: string
}

/** What a warning is about: a stable name, so a program can tell them apart. */
export const WARNING_CODES = [
  'unknown-key',
  'duplicate-key',
  'empty-form',
  'no-targets',
  'target-field',
  'unknown-team',
  'no-options',
  'never-filled-in',
  'condition-operator',
  'condition-field',
  'condition-may-be-empty',
  'reject-goes-on',
  'parts-may-all-skip',
  'requester-may-approve',
] as const
export type WarningCode = (typeof WARNING_CODES)[number]

/** A document that is valid and may not do what its author meant. */
export type Warning = Problem & { readonly code: WarningCode }

export type DefinitionCheck = {
  readonly problems: readonly Problem[]
  readonly warnings: readonly Warning[]
  /** The definition as a push would store it; absent while there is a problem. */
  readonly definition?: FlowDefinition
}

/** Check a document. `teams` are the teams that exist, when the caller knows them. */
export function checkDefinition(body: unknown, teams?: readonly string[]): DefinitionCheck {
  let definition: FlowDefinition | undefined
  let first = ''
  try {
    definition = compileRules(parse(JSON.stringify(body)))
  } catch (error) {
    first = wordsOf(error)
  }
  if (definition !== undefined) {
    return { problems: [], warnings: warningsOf(body, definition, teams), definition }
  }
  const found = problemsOf(body)
  return {
    // The parts can each be right and the whole be wrong, for example in its size.
    problems: found.length === 0 ? [{ path: '', message: first }] : found,
    warnings: unknownKeys(body),
  }
}

type Doc = Readonly<Record<string, unknown>>

/** What `parse` says of a document, or undefined when it takes it. */
function refusal(steps: readonly unknown[], settings: Doc = {}): string | undefined {
  try {
    compileRules(parse(JSON.stringify({ ...settings, schemaVersion: 2, steps })))
    return undefined
  } catch (error) {
    return wordsOf(error)
  }
}

/** The reason without the name of the module and the requirement behind it. */
function wordsOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^flow definition: /, '').replace(/ \([A-Z]{2}-\d+\)$/, '')
}

/** A request form in front of the step under test, which has more freedom than the first one. */
const FORM = { key: '\u0000form', targets: [] }

function problemsOf(body: unknown): readonly Problem[] {
  if (!isRecord(body)) return [{ path: '', message: 'the document is not an object' }]
  if (body.schemaVersion !== 2) {
    // Version 1 has a reader of its own, so the first reason is all there is to say.
    return body.schemaVersion === 1
      ? []
      : [{ path: '/schemaVersion', message: 'schemaVersion must be 2' }]
  }
  if (!Array.isArray(body.steps) || body.steps.length === 0) {
    return [{ path: '/steps', message: 'steps must be a list of at least one step' }]
  }
  const found: Problem[] = []
  const names = namesIn(body.steps)
  const steps = body.steps.map((step, index) => soundStep(step, `/steps/${names[index]}`, found))
  // From here on each step is right on its own, and only what joins them is judged.
  const plain = steps.map(({ transitions: _, ...step }) => step)
  const [form, ...rest] = plain
  const asked = refusal([form])
  if (asked !== undefined) {
    const setting = (form as Doc).parts === undefined ? 'completion' : 'parts'
    found.push({ path: `/steps/${names[0]}/${setting}`, message: asked })
    plain.splice(0, plain.length, { ...form, completion: undefined, parts: undefined }, ...rest)
  }
  for (const [index, { transitions }] of steps.entries()) {
    if (transitions === undefined) continue
    const path = `/steps/${names[index]}/transitions`
    const alone = (value: unknown) =>
      refusal(plain.map((step, at) => (at === index ? { ...step, transitions: value } : step)))
    const entries = isRecord(transitions) ? Object.entries(transitions) : []
    const wrong = entries.flatMap(([outcome, value]) => {
      const message = alone({ [outcome]: value })
      return message === undefined ? [] : [{ path: `${path}/${part(outcome)}`, message }]
    })
    const message = wrong.length === 0 ? alone(transitions) : undefined
    found.push(...wrong, ...(message === undefined ? [] : [{ path, message }]))
  }
  for (const [key, value] of Object.entries(body)) {
    if (key === 'schemaVersion' || key === 'steps') continue
    const message = refusal(plain, { [key]: value })
    if (message !== undefined) found.push({ path: `/${part(key)}`, message })
  }
  return found
}

/** The settings of a step whose entries are judged one by one. */
const LISTS: ReadonlySet<string> = new Set([
  'targets',
  'visible',
  'editable',
  'rules',
  'calls',
  'escalationTargets',
])

/** The settings of a step that `soundStep` takes in an order of its own. */
const JUDGED_ALONE: ReadonlySet<string> = new Set([
  'key',
  'fields',
  'sections',
  'outcomes',
  'visible',
  'parts',
  'transitions',
  'rules',
])

/** Judge one step part by part, and give back the parts that hold. */
function soundStep(body: unknown, path: string, found: Problem[]): Doc {
  const none = { key: path, targets: [] }
  if (!isRecord(body)) {
    found.push({ path, message: 'a step is not an object' })
    return none
  }
  const judge = (at: string, step: Doc): boolean => {
    const message = refusal([FORM, step])
    if (message !== undefined) found.push({ path: at, message })
    return message === undefined
  }
  const named = judge(`${path}/key`, { key: body.key, targets: [] })
  const step: Record<string, unknown> = { key: named ? body.key : path, targets: [] }
  const kept = (key: string, items: unknown, each: (item: unknown, at: string) => unknown) => {
    if (items === undefined) return undefined
    if (!Array.isArray(items)) {
      judge(`${path}/${key}`, { ...step, [key]: items })
      return undefined
    }
    const names = namesIn(items)
    return items.flatMap((item, index) => {
      const good = each(item, `${path}/${key}/${names[index]}`)
      return good === undefined ? [] : [good]
    })
  }
  const fields = kept('fields', body.fields, (field, at) => soundField(field, at, found))
  const sections = kept('sections', body.sections, (section, at) =>
    soundSection(section, at, found)
  )
  if (fields !== undefined && sections !== undefined) {
    found.push({ path, message: 'a step has either fields or sections, not both' })
  }
  // Both stay known, so that a list which names one of them is not wrong a second time.
  step.fields = [
    ...(fields ?? []),
    ...(sections ?? []).flatMap((section) => (section as { fields: unknown[] }).fields),
  ]
  // A section is known to a rule only as a section.
  const forRules = sections === undefined ? step : { ...step, fields: undefined, sections }
  const settle = (key: string, on: Doc = step): void => {
    const value = body[key]
    if (value === undefined) return
    if (!Array.isArray(value) || !LISTS.has(key)) {
      if (judge(`${path}/${key}`, { ...on, [key]: value })) step[key] = value
      return
    }
    step[key] = value.filter((item, index) =>
      judge(`${path}/${key}/${index}`, { ...on, [key]: [item] })
    )
  }
  if (body.targets === undefined && body.parts === undefined) {
    judge(`${path}/targets`, { key: step.key })
  }
  // The outcomes stand first, because the labels, the transitions and the calls name them.
  settle('outcomes')
  // The parts name fields that the step shows, and leave it no targets or completion of its own.
  settle('visible')
  const parts = kept('parts', body.parts, (one, at) => soundPart(one, at, step, found))
  if (parts !== undefined && judge(`${path}/parts`, { ...step, parts })) step.parts = parts
  for (const key of Object.keys(body)) {
    if (JUDGED_ALONE.has(key)) continue
    settle(key)
  }
  settle('rules', forRules)
  if (sections !== undefined) step.rules = undefined
  return body.transitions === undefined ? step : { ...step, transitions: body.transitions }
}

/** Judge one part of a step (WF-6) beside another one, because a step has two or more. */
function soundPart(body: unknown, path: string, step: Doc, found: Problem[]): Doc | undefined {
  if (!isRecord(body)) {
    found.push({ path, message: 'a part is not an object' })
    return undefined
  }
  const starter = { starter: 'starter' }
  const other = { key: '\u0000other', targets: [starter] }
  const inStep = (part: Doc): Doc => ({ ...step, parts: [part, other] })
  const targets = Array.isArray(body.targets) ? body.targets : undefined
  const needed = { key: body.key, targets: [starter] }
  if (targets === undefined || targets.length === 0) {
    const message = refusal([FORM, inStep({ ...needed, targets: body.targets })])
    if (message !== undefined) found.push({ path: `${path}/targets`, message })
  }
  for (const [index, target] of (targets ?? []).entries()) {
    const message = refusal([FORM, inStep({ ...needed, targets: [target] })])
    if (message !== undefined) found.push({ path: `${path}/targets/${index}`, message })
  }
  return soundParts(needed, body, path, found, inStep)
}

function soundSection(body: unknown, path: string, found: Problem[]): Doc | undefined {
  if (!isRecord(body)) {
    found.push({ path, message: 'a section is not an object' })
    return undefined
  }
  const names = Array.isArray(body.fields) ? namesIn(body.fields) : []
  const fields = Array.isArray(body.fields)
    ? body.fields.flatMap((field, index) => {
        const good = soundField(field, `${path}/fields/${names[index]}`, found)
        return good === undefined ? [] : [good]
      })
    : body.fields
  return soundParts({ key: body.key, fields }, body, path, found, (section) => ({
    ...FORM,
    key: 'step',
    sections: [section],
  }))
}

function soundField(body: unknown, path: string, found: Problem[]): Doc | undefined {
  if (!isRecord(body)) {
    found.push({ path, message: 'a field is not an object' })
    return undefined
  }
  const inStep = (field: Doc): Doc => ({ ...FORM, key: 'step', fields: [field] })
  const control = refusal([FORM, inStep({ key: 'field', control: body.control })])
  if (control === undefined) {
    return soundParts({ key: body.key, control: body.control }, body, path, found, inStep)
  }
  found.push({ path: `${path}/control`, message: control })
  // A currency or a statement can only be judged with the control that it belongs to.
  const { control: _, currency: __, statement: ___, ...rest } = body
  return soundParts({ key: body.key, control: 'text' }, rest, path, found, inStep)
}

/** Judge the settings of a field or a section, each beside the ones that it needs. */
function soundParts(
  needed: Doc,
  body: Doc,
  path: string,
  found: Problem[],
  inStep: (part: Doc) => Doc
): Doc | undefined {
  const message = refusal([FORM, inStep(needed)])
  if (message !== undefined) {
    found.push({ path, message })
    return typeof needed.key === 'string' && Array.isArray(needed.fields) ? needed : undefined
  }
  for (const [key, value] of Object.entries(body)) {
    if (Object.hasOwn(needed, key)) continue
    const wrong = refusal([FORM, inStep({ ...needed, [key]: value })])
    if (wrong !== undefined) found.push({ path: `${path}/${part(key)}`, message: wrong })
  }
  return needed
}

/** What each entry of a list is called in a path: its key, or its position when the key does not name it. */
function namesIn(items: readonly unknown[]): readonly string[] {
  const keys = items.map((item) =>
    isRecord(item) && typeof item.key === 'string' && item.key !== '' ? item.key : undefined
  )
  return keys.map((key, index) =>
    key !== undefined && keys.indexOf(key) === keys.lastIndexOf(key) ? part(key) : String(index)
  )
}

/** One part of a JSON pointer (RFC 6901). */
function part(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1')
}

/** The keys that the format has, by the kind of object. tools/check.test.ts holds them against schemas/flow/v2.json. */
export const KNOWN_KEYS: Readonly<
  Record<'flow' | 'step' | 'part' | 'section' | 'field' | 'rule', readonly string[]>
> = {
  flow: [
    'schemaVersion',
    'title',
    'description',
    'category',
    'emailFields',
    'anonymous',
    'undoHours',
    'finalStep',
    'steps',
  ],
  step: [
    'key',
    'label',
    'targets',
    'fields',
    'sections',
    'visible',
    'editable',
    'outcomes',
    'outcomeLabels',
    'completion',
    'parts',
    'transitions',
    'takeover',
    'idleMinutes',
    'reminderMinutes',
    'deadlineMinutes',
    'escalationTargets',
    'commentReaders',
    'skipWhen',
    'rules',
    'calls',
  ],
  part: [
    'key',
    'label',
    'targets',
    'completion',
    'skipWhen',
    'fields',
    'reminderMinutes',
    'deadlineMinutes',
    'escalationTargets',
  ],
  section: ['key', 'label', 'fields', 'collapsed'],
  field: [
    'key',
    'control',
    'label',
    'help',
    'currency',
    'statement',
    'options',
    'required',
    'default',
    'optionsFrom',
    'valueFrom',
  ],
  rule: ['when', 'effect', 'targets'],
}

/** The keys that a push would drop without a word, so a misspelled setting does not vanish. */
function unknownKeys(body: unknown): readonly Warning[] {
  const found: Warning[] = []
  const look = (kind: keyof typeof KNOWN_KEYS, value: unknown, path: string): Doc => {
    if (!isRecord(value)) return {}
    for (const key of Object.keys(value)) {
      if (KNOWN_KEYS[kind].includes(key)) continue
      const near = KNOWN_KEYS[kind].find((known) => plainKey(known) === plainKey(key))
      found.push({
        code: 'unknown-key',
        path: `${path}/${part(key)}`,
        message: `a ${kind} has no setting ${key}, so it is dropped when the form is saved${near === undefined ? '' : `; write ${near}`}`,
      })
    }
    return value
  }
  const all = (value: unknown, path: string, each: (item: unknown, at: string) => void): void => {
    if (!Array.isArray(value)) return
    const names = namesIn(value)
    for (const [index, item] of value.entries()) each(item, `${path}/${names[index]}`)
  }
  const flow = look('flow', body, '')
  all(flow.steps, '/steps', (one, at) => {
    const step = look('step', one, at)
    all(step.fields, `${at}/fields`, (field, place) => look('field', field, place))
    all(step.parts, `${at}/parts`, (part, place) => look('part', part, place))
    all(step.rules, `${at}/rules`, (rule, place) => look('rule', rule, place))
    all(step.sections, `${at}/sections`, (section, place) => {
      const { fields } = look('section', section, place)
      all(fields, `${place}/fields`, (field, inner) => look('field', field, inner))
    })
  })
  return found
}

const plainKey = (key: string): string => key.toLowerCase().replace(/[-_ ]/g, '')

function warningsOf(
  body: unknown,
  definition: FlowDefinition,
  teams: readonly string[] | undefined
): readonly Warning[] {
  const names = namesIn(definition.steps)
  const at = (index: number): string => `/steps/${names[index]}`
  const placed =
    (code: WarningCode, setting: string) =>
    (text: string): Warning => {
      const key = /^step (.*?): /.exec(text)?.[1] ?? ''
      const index = definition.steps.findIndex((step) => step.key === key)
      return {
        code,
        path: `${at(index)}/${setting}`,
        message: text.replace(/^step .*?: /, '').replace(/ \([A-Z]{2}-\d+\)$/, ''),
      }
    }
  return [
    ...unknownKeys(body),
    ...repeated(definition.steps, '/steps', 'step'),
    ...definition.steps.flatMap((_, index) => stepWarnings(definition, index, at(index), teams)),
    ...transitionWarnings(definition).map(placed('reject-goes-on', 'transitions')),
    ...partWarnings(definition.steps).map(placed('parts-may-all-skip', 'parts')),
    ...ownApprovals(definition).map(
      ({ index, message }): Warning => ({
        code: 'requester-may-approve',
        path: `${at(index)}/targets`,
        message,
      })
    ),
  ]
}

/**
 * The steps where the person who asks can approve, when no other step has
 * somebody else approve. No rule of the engine keeps people from their own
 * request, and an author seldom means it. Who is in a team or has a manager is
 * not in the definition, so those count as somebody else.
 */
function ownApprovals(
  definition: FlowDefinition
): readonly { readonly index: number; readonly message: string }[] {
  const [form, ...later] = definition.steps
  if (form === undefined) return []
  const chosen = new Set(form.editable ?? fieldsOf(form).map((field) => field.key))
  const approvals = later.flatMap((step, at) => {
    const targets = [...step.targets, ...partsOf(step).flatMap((one) => one.targets)]
    return step.outcomes?.includes('approve') === true && targets.length > 0
      ? [{ index: at + 1, targets }]
      : []
  })
  const isOwn = (target: Target): boolean =>
    'starter' in target || ('field' in target && chosen.has(target.field))
  if (!approvals.every(({ targets }) => targets.every(isOwn))) return []
  return approvals.map(({ index, targets }) => ({
    index,
    message: `${
      targets.some((target) => 'field' in target)
        ? 'the person who asks chooses who approves, and can choose themselves'
        : 'the person who asks approves their own request'
    }; no other step has somebody else approve, so add one for a team or for their manager`,
  }))
}

/** Two of the same key: every reference means the first one. */
function repeated(
  items: readonly { readonly key: string }[],
  path: string,
  kind: string
): readonly Warning[] {
  return items.flatMap((item, index) =>
    items.findIndex((other) => other.key === item.key) === index
      ? []
      : [
          {
            code: 'duplicate-key' as const,
            path: `${path}/${index}/key`,
            message: `the ${kind} ${item.key} stands twice; give each its own key`,
          },
        ]
  )
}

const CHOICES: ReadonlySet<string> = new Set(['select', 'multi-select', 'radio'])

function stepWarnings(
  definition: FlowDefinition,
  index: number,
  path: string,
  teams: readonly string[] | undefined
): readonly Warning[] {
  const step = definition.steps[index]
  const fields = fieldsOf(step)
  const found: Warning[] = [...repeated(fields, `${path}/fields`, 'field')]
  const warn = (code: WarningCode, place: string, message: string): void => {
    found.push({ code, path: place, message })
  }
  if (index === 0 && !fields.some((field) => field.control !== 'static')) {
    warn('empty-form', path, 'the first step is the form that people fill in, and it asks nothing')
  }
  if (step.targets.length === 0 && step.parts === undefined) {
    warn('no-targets', `${path}/targets`, 'nobody can act on this step, because it names no target')
  }
  const known = new Map(definition.steps.flatMap(fieldsOf).map((field) => [field.key, field]))
  const partNames = namesIn(partsOf(step))
  const targets = [
    ...step.targets.map((target, place) => [target, `${path}/targets/${place}`] as const),
    ...partsOf(step).flatMap((one, at) =>
      one.targets.map(
        (target, place) => [target, `${path}/parts/${partNames[at]}/targets/${place}`] as const
      )
    ),
  ]
  for (const [target, place] of targets) {
    if ('field' in target && known.get(target.field)?.control !== 'user') {
      warn(
        'target-field',
        place,
        known.has(target.field)
          ? `the field ${target.field} holds no person; a target needs a field with the control user`
          : `no step has the field ${target.field}`
      )
    }
    if ('team' in target && teams !== undefined && !teams.includes(target.team)) {
      warn(
        'unknown-team',
        place,
        `there is no team ${target.team} here${teams.length === 0 ? '' : `; the teams are ${teams.join(', ')}`}`
      )
    }
  }
  const names = namesIn(fields)
  for (const [place, field] of fields.entries()) {
    const here = `${path}/fields/${names[place]}`
    if (CHOICES.has(field.control) && field.optionsFrom === undefined && !field.options?.length) {
      warn(
        'no-options',
        here,
        `the field ${field.key} has nothing to choose from; list its options`
      )
    }
    if (firstShownAt(definition, field) === index && neverFilledIn(definition, field)) {
      warn(
        'never-filled-in',
        here,
        `nobody can fill in ${field.key}: no step before this one asks it, and this step does not name it in editable`
      )
    }
  }
  const conditions: readonly (readonly [string, JsonValue, boolean])[] = [
    ...(step.skipWhen === undefined ? [] : [[`${path}/skipWhen`, step.skipWhen, true] as const]),
    ...partsOf(step).flatMap(({ skipWhen }, at) =>
      skipWhen === undefined
        ? []
        : [[`${path}/parts/${partNames[at]}/skipWhen`, skipWhen, true] as const]
    ),
    ...(step.rules ?? []).map(
      (rule, at) => [`${path}/rules/${at}/when`, rule.when, false] as const
    ),
  ]
  for (const [place, condition, skips] of conditions) {
    found.push(...conditionWarnings(definition, index, place, condition, skips))
  }
  return found
}

const shows = (step: FlowStep, key: string): boolean =>
  fieldsOf(step).some((field) => field.key === key)

function firstShownAt(definition: FlowDefinition, field: Field): number {
  return definition.steps.findIndex((step) => shows(step, field.key))
}

/** Whether a field that first shows on a later step is in no step's `editable`. */
function neverFilledIn(definition: FlowDefinition, field: Field): boolean {
  if (field.control === 'static' || field.valueFrom !== undefined) return false
  if (field.default !== undefined || firstShownAt(definition, field) === 0) return false
  return !definition.steps.some((step) => step.editable?.includes(field.key) === true)
}

const OPERATORS: ReadonlySet<string> = new Set(
  'var in cat and or not ! !! if == === != !== < <= > >= + - * / %'.split(' ')
)

/**
 * What a condition gets wrong before anybody runs it. The evaluator throws on an
 * operator that it does not know and on an answer that is not there, and then
 * the request is refused.
 */
function conditionWarnings(
  definition: FlowDefinition,
  index: number,
  path: string,
  condition: JsonValue,
  skips: boolean
): readonly Warning[] {
  const found: Warning[] = []
  const read = new Set<string>()
  const visit = (node: JsonValue): void => {
    if (typeof node !== 'object' || node === null) return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if ('ts' in node) return
    for (const [operator, value] of Object.entries(node)) {
      if (!OPERATORS.has(operator)) {
        found.push({
          code: 'condition-operator',
          path,
          message: `${operator} is no operator, so every request that reaches the condition is refused; the operators are ${[...OPERATORS].join(' ')}`,
        })
      } else if (operator === 'var') {
        if (typeof value === 'string') read.add(value)
      } else visit(value)
    }
  }
  visit(condition)
  for (const name of read) {
    const [key] = name.split('.')
    if (key === CONTEXT_KEY) {
      if (skips) {
        found.push({
          code: 'condition-field',
          path,
          message: `a skip condition cannot read ${name}: nobody has the step yet`,
        })
      }
      continue
    }
    const asked = definition.steps.filter((step) => shows(step, key))
    if (asked.length === 0) {
      found.push({
        code: 'condition-field',
        path,
        message: `the condition reads ${key}, and no step has a field with that key`,
      })
    } else if (!surelyAnswered(definition, index, key, skips)) {
      found.push({
        code: 'condition-may-be-empty',
        path,
        message: `the condition reads ${key}, which a person may leave empty, and then the request is refused; make ${key} required where it is asked, or give it a default`,
      })
    }
  }
  return found
}

/** Whether a field has a value whenever a condition of this step reads it. */
function surelyAnswered(
  definition: FlowDefinition,
  index: number,
  key: string,
  skips: boolean
): boolean {
  const until = skips ? index : index + 1
  return definition.steps
    .slice(0, Math.max(until, 1))
    .some((step) =>
      fieldsOf(step).some(
        (field) =>
          field.key === key &&
          (field.required === true || field.default !== undefined || field.valueFrom !== undefined)
      )
    )
}

/** One test case on the new definition, and beside it what the published version does with the same data. */
export type CheckedCase = CaseResult & {
  /** The steps that the data leads through; absent when a condition gives no answer. */
  readonly route?: readonly string[]
  /** The same on the published version, only where it differs. */
  readonly publishedRoute?: readonly string[]
  /** Whether the case holds on the published version; absent when nothing is published. */
  readonly holdsOnPublished?: boolean
}

/** Run the cases on a definition, and on the published one to show what the change does (DX-6, DF-6). */
export function checkCases(
  definition: FlowDefinition,
  file: CaseFile,
  published?: FlowDefinition
): readonly CheckedCase[] {
  const results = runCases(definition, file)
  return results.map((result, index) => {
    const one = file.cases[index]
    const data = mergeData(file.data, one.data)
    const route = routeOf(definition, data)
    const before = published === undefined ? undefined : routeOf(published, data)
    const differs = before !== undefined && before.join() !== route?.join()
    return {
      ...result,
      ...(route === undefined ? {} : { route }),
      ...(differs ? { publishedRoute: before } : {}),
      ...(published === undefined
        ? {}
        : { holdsOnPublished: holdsOn(published, { ...file, cases: [one] }) }),
    }
  })
}

function routeOf(
  definition: FlowDefinition,
  data: Readonly<Record<string, JsonValue>>
): readonly string[] | undefined {
  try {
    return walk(definition, data).active.map((step) => step.key)
  } catch {
    return undefined
  }
}

/** A case may name a step or a field that the published version does not have; then it does not hold there. */
function holdsOn(definition: FlowDefinition, file: CaseFile): boolean {
  try {
    return runCases(definition, file).every((result) => result.ok)
  } catch {
    return false
  }
}

/** What a change needs and what it does to people, from its classes (DF-5, DF-2, RT-6). */
export function changeEffect(
  changes: readonly DefinitionChange[],
  published: boolean
): { readonly needs: 'flow.edit' | 'flow.build'; readonly sentences: readonly string[] } {
  const structural = changes.some((change) => change.class === 'structural')
  const needs = structural ? 'flow.build' : 'flow.edit'
  if (!published) {
    return { needs, sentences: ['Nothing is published yet, so nobody can start a request on it.'] }
  }
  if (changes.length === 0) {
    return { needs, sentences: ['It is the same as the published version.'] }
  }
  return {
    needs,
    sentences: [
      structural
        ? 'It changes what the form asks, who decides or what follows, and not only its words.'
        : 'It changes words and options only.',
      'A request that was sent stays on the version that it started on. A draft that nobody sent yet moves to the new version when its author opens it.',
    ],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
