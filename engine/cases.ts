// DR-1, I7, FM-2, FM-4, WF-1, AS-1, AS-7, SE-3, SE-4, I6: the test cases of a flow.
//
// A case names the data that one person submits and what must follow: the
// steps, who each one goes to, its buttons, the emails and where the
// submission stands. Two paths of the engine answer it, and neither is
// written again here: the dry run gives the whole route, and the submission
// itself is started, submitted and acted on in memory. So a case that a live
// server would refuse is refused here with the same words.
//
// The people come from the case file, not from a directory. The grants of a
// flow are no part of its definition, so a case does not check them.

import {
  type ActionResult,
  COMPLETED_NOTIFICATION,
  claim,
  complete,
  ENDED_NOTIFICATION,
} from './action.js'
import {
  type Case,
  type CaseAction,
  type CaseFile,
  type Data,
  type EmailKind,
  type ExpectedEmail,
  FIELD_STATES,
  type FieldState,
} from './caseFile.js'
import { isTsNode, tsNodeText } from './condition.js'
import { decide } from './decide.js'
import type { FlowDefinition, FlowStep, JsonValue, Target } from './definition.js'
import { type DryRunResult, dryRun } from './dryrun.js'
import { minutesOfDuration } from './duration.js'
import { applyingParts, currentRound, partStates } from './group.js'
import { contentHash, type Instance } from './instance.js'
import type { Operation, OperationDeps } from './operation.js'
import { type OutboxEntry, outboxOfEvent } from './outbox.js'
import { partsIn, partsOf, type StepPart } from './parts.js'
import {
  ESCALATION_EMAIL,
  MINUTE_MS,
  REMINDER_EMAIL,
  timerMails,
  timersOfParts,
} from './reminders.js'
import { createResolver, type Membership } from './resolve.js'
import { type TargetResolver, UNROUTABLE_ALERT } from './routing.js'
import { evaluateRules } from './rules.js'
import { SEND_BACK_OUTCOME, SENT_BACK_NOTIFICATION, sendBack } from './sendBack.js'
import { ASSIGNMENT_EMAIL, type SubmitResult, startInstance, submitInstance } from './submission.js'
import { skipConditionOf } from './workflow.js'

/** The kinds of email that a case names, as the outbox names them (SE-2). */
const OPERATIONS: Readonly<Record<EmailKind, string>> = {
  assigned: ASSIGNMENT_EMAIL,
  reminder: REMINDER_EMAIL,
  escalation: ESCALATION_EMAIL,
  'sent back': SENT_BACK_NOTIFICATION,
  unroutable: UNROUTABLE_ALERT,
  ended: ENDED_NOTIFICATION,
  completed: COMPLETED_NOTIFICATION,
}

/** One expectation that did not hold, and what a reader needs to see why. */
export type Mismatch = {
  readonly what: string
  readonly expected: string
  readonly got: string
  readonly why: readonly string[]
}

export type CaseResult = {
  readonly name: string
  readonly ok: boolean
  readonly mismatches: readonly Mismatch[]
  /** Why the engine refused the submit or an action, also where the case expects that. */
  readonly refusal?: string
}

/** Run every case of a file against a definition, in the order of the file. */
export function runCases(definition: FlowDefinition, file: CaseFile): readonly CaseResult[] {
  return file.cases.map((one) => runCase(definition, file, one))
}

function runCase(definition: FlowDefinition, file: CaseFile, one: Case): CaseResult {
  const starter = one.starter ?? file.starter
  if (starter === undefined) throw new Error(`case "${one.name}" has no starter`)
  const data = mergeData(file.data, one.data)
  const world = { definition, file, starter, membership: membershipOf(file) }
  const walked = walk(world, data, one)
  const all = mergeData(data, ...(one.actions ?? []).map((action) => action.data))
  const mismatches = compare(world, one, data, all, walked)
  const refusal = walked.refusal?.reason
  return {
    name: one.name,
    ok: mismatches.length === 0,
    mismatches,
    ...(refusal === undefined ? {} : { refusal }),
  }
}

type World = {
  readonly definition: FlowDefinition
  readonly file: CaseFile
  readonly starter: string
  readonly membership: Membership
}

/** Where a case ended: the submission, its emails, and the first action that was refused. */
type Walked = {
  readonly instance: Instance
  readonly emails: readonly OutboxEntry[]
  readonly refusal?: {
    /** 0 is the submit, and n the nth action. */
    readonly action: number
    readonly reason: string
    readonly errors: Readonly<Record<string, string>>
  }
}

const SLUG = 'case'

/** Submit the data and take the actions, through the functions that a live operation runs. */
function walk(world: World, data: Data, one: Case): Walked {
  let count = 0
  const deps: OperationDeps = {
    clock: () => 0,
    ids: () => {
      count += 1
      return `op-${count}`
    },
  }
  const { definition, starter } = world
  const version = { version: 1, contentHash: contentHash(definition), definition }
  let { instance } = startInstance(
    { slug: SLUG, versions: [version] },
    SLUG,
    {},
    starter,
    deps,
    resolverOf(world, data)
  )
  const emails: OutboxEntry[] = []
  const actions: readonly CaseAction[] = [{ by: starter, data }, ...(one.actions ?? [])]
  for (const [index, action] of actions.entries()) {
    const result = act(world, instance, action, deps)
    if (!result.accepted) {
      const errors = Object.fromEntries((result.errors ?? []).map((e) => [e.path, e.message]))
      const reason = (result.reason ?? 'refused').replace(/ \([A-Z]{2}-\d+\)$/, '')
      return { instance, emails, refusal: { action: index, reason, errors } }
    }
    instance = result.instance
    if (result.operation !== undefined) emails.push(...emailsOf(result.operation))
  }
  if (one.after !== undefined) emails.push(...overdue(definition, instance, one.after))
  return { instance, emails }
}

type Acted = Pick<SubmitResult & ActionResult, 'accepted' | 'instance' | 'reason' | 'errors'> & {
  readonly operation?: Operation
}

/** One action: a submit of the draft, a send back, a decision, or a claim and a completion. */
function act(world: World, instance: Instance, action: CaseAction, deps: OperationDeps): Acted {
  const { definition } = world
  const refuse = (reason: string): Acted => ({ accepted: false, instance, reason })
  const step = definition.steps.find((candidate) => candidate.key === instance.currentStep)
  if (step === undefined) return refuse('the submission is done')
  const version = instance.version ?? 0
  const data = action.data ?? {}
  const context = {
    flow: SLUG,
    definition,
    resolve: resolverOf(world, { ...instance.values, ...data }),
  }
  if (instance.submitted === false) {
    if (action.outcome !== undefined) {
      return refuse(
        `step ${step.key} is the request form; submit it with an action without an outcome`
      )
    }
    return submitInstance(instance, action.by, data, version, context, deps)
  }
  if (action.outcome === undefined) return refuse(`step ${step.key}: the action has no outcome`)
  if (step.outcomes !== undefined && !step.outcomes.includes(action.outcome)) {
    return refuse(
      `step ${step.key} has no outcome ${action.outcome}; it has ${listOf(step.outcomes)}`
    )
  }
  const group = currentRound(instance) !== undefined
  const held = group ? undefined : claim(instance, action.by, version, deps, context.resolve)
  if (held?.accepted === false) return held
  const taken = held?.instance ?? instance
  const now = taken.version ?? 0
  if (action.outcome === SEND_BACK_OUTCOME) {
    const to = action.to ?? definition.steps[0].key
    return sendBack(taken, action.by, to, action.comment ?? '', now, context, deps, action.part)
  }
  if (!group && action.part !== undefined) {
    return refuse(`step ${step.key} has no parts, so it has no part ${action.part}`)
  }
  return group
    ? decide(taken, action.by, action.outcome, action.comment, now, context, deps, action.part)
    : complete(taken, action.by, action.outcome, data, now, context, deps, action.comment)
}

function emailsOf(operation: Operation): readonly OutboxEntry[] {
  return outboxOfEvent({ ...operation, operationId: operation.id, seq: 0 })
}

/** The reminders and the escalation of the open step, as the clock moves on (SE-3, SE-4, DR-4). */
function overdue(
  definition: FlowDefinition,
  instance: Instance,
  after: string
): readonly OutboxEntry[] {
  const step = definition.steps.find((candidate) => candidate.key === instance.currentStep)
  if (step === undefined || instance.submitted === false) return []
  const to = instance.assignees.find((entry) => entry.step === step.key)?.members[0]
  const until = minutesOfDuration(after, 'after') * MINUTE_MS
  const round = currentRound(instance)
  const settings = { instance: SLUG, since: 0, ...(to === undefined ? {} : { to }) }
  return timersOfParts(step, settings, round === undefined ? [] : applyingParts(round))
    .filter((timer) => timer.fireAt <= until)
    .flatMap((timer) => timerMails(timer.entry, round))
}

/** The people, teams and groups of the file. Everybody that it names anywhere is a person. */
function membershipOf(file: CaseFile): Membership {
  const sets = { ...file.teams, ...file.groups }
  const people = new Set([
    ...Object.keys(file.people ?? {}),
    ...Object.values(file.people ?? {}).flatMap((one) => one.manager ?? []),
    ...Object.values(sets).flat(),
    ...(file.starter === undefined ? [] : [file.starter]),
    ...file.cases.flatMap((one) => one.starter ?? []),
  ])
  return (principal) =>
    Object.hasOwn(sets, principal) ? sets[principal] : people.has(principal) ? [principal] : []
}

function resolverOf(world: World, data: Data): TargetResolver {
  const managerOf = world.file.people?.[world.starter]?.manager ?? ''
  return createResolver(world.membership, { data, starter: world.starter, managerOf })
}

/** Values on top of others; `null` takes one away. */
export function mergeData(...parts: readonly (Data | undefined)[]): Data {
  const all = Object.assign({}, ...parts) as Record<string, JsonValue>
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null))
}

/** Every expectation of a case that does not hold. */
function compare(
  world: World,
  one: Case,
  data: Data,
  all: Data,
  walked: Walked
): readonly Mismatch[] {
  const { definition } = world
  const { expect } = one
  const found: Mismatch[] = []
  const miss = (what: string, expected: string, got: string, why: readonly string[] = []): void => {
    found.push({ what, expected, got, why })
  }

  const asPlanned = compareRefusal(one, walked, miss)

  let dry: DryRunResult | undefined
  let failed = ''
  try {
    dry = dryRun({
      definition,
      data: all,
      actor: world.starter,
      resolve: resolverOf(world, all),
      now: 0,
    })
  } catch (error) {
    failed = messageOf(error)
  }
  const asks = expect.route ?? expect.skipped ?? expect.who
  // A refusal has said it already, in the words of the same rule.
  if (dry === undefined && asks !== undefined && walked.refusal === undefined) {
    miss('route', listOf(expect.route ?? []), 'no route', [failed, ...hintOf(failed)])
  }
  if (dry !== undefined) {
    const { active } = dry.route
    const skipped = dry.route.skipped.map((entry) => entry.step)
    const why = (expected: ReadonlySet<string>) => routeReasons(definition, expected, skipped, all)
    if (expect.route !== undefined && !same(expect.route, active)) {
      miss('route', listOf(expect.route), listOf(active), why(new Set(expect.route)))
    } else if (expect.skipped !== undefined && !sameSet(expect.skipped, skipped)) {
      const runs = active
        .concat(skipped)
        .filter((step) => !(expect.skipped as readonly string[]).includes(step))
      miss('skipped', listOf(expect.skipped), listOf(skipped), why(new Set(runs)))
    }
    for (const [key, people] of Object.entries(expect.who ?? {})) {
      const { step, part } = placeOf(definition, key)
      const entries = dry.assignees.filter(
        (entry) => entry.step === step.key && (part === undefined || entry.part === part.key)
      )
      const got = [...new Set(entries.flatMap((entry) => entry.members))]
      const out = skipped.includes(step.key)
      const none = !out && part !== undefined && !appliesTo(dry, step.key).includes(part.key)
      if (sameSet(people, got) && !out && !none) continue
      const reasons = out
        ? [skipText(step, all, true)]
        : none
          ? [partText(step, part, all, true)]
          : entries.map((entry) => targetReason(world, entry.target, entry.members))
      miss(`who at ${key}`, listOf(people), listOf(got), reasons)
    }
    for (const [key, parts] of Object.entries(expect.parts ?? {})) {
      const step = stepOf(definition, key)
      const got = appliesTo(dry, key)
      if (sameSet(parts, got)) continue
      const wrong = partsOf(step).filter(
        (part) => parts.includes(part.key) !== got.includes(part.key)
      )
      const reasons = wrong.map((part) => partText(step, part, all, !got.includes(part.key)))
      miss(`parts of ${key}`, listOf(parts), listOf(got), reasons)
    }
  }

  for (const [key, outcomes] of Object.entries(expect.outcomes ?? {})) {
    const got = stepOf(definition, key).outcomes ?? []
    if (!sameSet(outcomes, got)) miss(`outcomes of ${key}`, listOf(outcomes), listOf(got))
  }

  for (const [key, states] of Object.entries(expect.fields ?? {})) {
    const step = stepOf(definition, key)
    const values = step === definition.steps[0] ? data : all
    // The person at the step reads its form, and a rule may ask who that is (FM-2).
    const reader =
      step === definition.steps[0]
        ? undefined
        : dry?.assignees.find((entry) => entry.step === step.key)?.members[0]
    compareFields(step, states, values, reader ?? world.starter, miss)
  }

  // After a step that went wrong, where the case stands says nothing more.
  if (!asPlanned) return found
  if (expect.emails !== undefined && !emailsMatch(expect.emails, walked.emails)) {
    const wanted = expect.emails.map((email) =>
      emailText(email.kind, email.to, email.step, email.part)
    )
    miss('emails', linesOf(wanted), linesOf(walked.emails.map(sentText)))
  }

  const { instance } = walked
  const stands = instance.done === true ? 'done' : `step ${instance.currentStep}`
  if (expect.at !== undefined && (instance.done || instance.currentStep !== expect.at)) {
    miss('at', `step ${stepOf(definition, expect.at).key}`, stands)
  }
  if (expect.waits !== undefined) {
    const round = currentRound(instance)
    const waits = (round === undefined ? [] : partStates(round)).flatMap(({ key, state }) =>
      state === 'waiting' ? [key] : []
    )
    if (!sameSet(expect.waits, waits)) miss('waits for', listOf(expect.waits), listOf(waits))
  }
  if (expect.done !== undefined && (instance.done === true) !== expect.done) {
    miss('done', expect.done ? 'done' : 'not done', stands)
  }
  return found
}

type Miss = (what: string, expected: string, got: string, why?: readonly string[]) => void

/**
 * Hold the refusal that a case expects, or none, against the one that came. It
 * answers whether the case got as far as its author meant it to.
 */
function compareRefusal(one: Case, { refusal }: Walked, miss: Miss): boolean {
  const { refused } = one.expect
  const last = one.actions?.length ?? 0
  const nameOf = (index: number): string => {
    const action = one.actions?.[index - 1]
    if (action === undefined) return 'submit'
    return `action ${index}, ${action.by}: ${action.outcome ?? 'submit'}`
  }
  if (refused === undefined || (refusal !== undefined && refusal.action < last)) {
    if (refusal === undefined) return true
    miss(nameOf(refusal.action), 'accepted', `refused: ${refusal.reason}`, hintOf(refusal.reason))
    return false
  }
  const expected =
    refused === true
      ? 'refused'
      : typeof refused === 'string'
        ? `refused: ${refused}`
        : `refused: ${fieldText(refused)}`
  if (refusal === undefined) {
    miss(nameOf(last), expected, 'accepted')
    return false
  }
  const holds =
    refused === true ||
    (typeof refused === 'string'
      ? refusal.reason.includes(refused)
      : same(entriesOf(refused), entriesOf(refusal.errors)))
  if (!holds) miss(nameOf(last), expected, `refused: ${refusal.reason}`)
  return true
}

/** Hold the state of each named field and section of a step against its rules (FM-2). */
function compareFields(
  step: FlowStep,
  expected: Readonly<Record<string, FieldState | readonly FieldState[]>>,
  values: Data,
  reader: string,
  miss: Miss
): void {
  let state: ReturnType<typeof evaluateRules>
  try {
    state = evaluateRules(step, values, reader)
  } catch (error) {
    const reason = messageOf(error)
    miss(`fields of ${step.key}`, 'an answer from every rule', reason, hintOf(reason))
    return
  }
  for (const [key, wanted] of Object.entries(expected)) {
    const section = key.startsWith('section:')
    const found = section ? state.sections[key.slice('section:'.length)] : state.fields[key]
    if (found === undefined) {
      const known = [
        ...Object.keys(state.fields),
        ...Object.keys(state.sections).map((name) => `section:${name}`),
      ]
      throw new Error(
        `step ${step.key} has no ${section ? '' : 'field '}${key}; it has ${listOf(known)}`
      )
    }
    const shown = found.visible && !found.skipped
    const is: Readonly<Record<FieldState, boolean>> = {
      shown,
      hidden: !shown,
      required: 'required' in found && found.required,
      optional: 'required' in found && shown && !found.required,
      locked: 'locked' in found && found.locked,
      skipped: found.skipped,
      collapsed: 'collapsed' in found && found.collapsed,
    }
    const all = typeof wanted === 'string' ? [wanted] : (wanted as readonly FieldState[])
    if (all.every((one) => is[one])) continue
    const words = FIELD_STATES.filter((one) => is[one] && (one !== 'shown' || section))
    miss(`${key} on ${step.key}`, listOf(all), listOf(words), ruleReasons(step, key, values))
  }
}

/** Why the route differs: the condition of each step that is on the wrong side, and its values. */
function routeReasons(
  definition: FlowDefinition,
  expected: ReadonlySet<string>,
  skipped: readonly string[],
  data: Data
): readonly string[] {
  return definition.steps.flatMap((step) => {
    const isSkipped = skipped.includes(step.key)
    return expected.has(step.key) === isSkipped ? [skipText(step, data, isSkipped)] : []
  })
}

function skipText(step: FlowStep, data: Data, isSkipped: boolean): string {
  const condition = skipConditionOf(step)
  if (condition === undefined) return `${step.key} has no skip condition, so it always runs`
  const values = valuesText(condition, data)
  const verb = isSkipped ? 'is skipped when' : 'runs; it is skipped when'
  return `${step.key} ${verb} ${conditionText(condition)}${values}`
}

/** Why a part of a step applies or does not (WF-6): its condition and the values that it reads. */
function partText(step: FlowStep, part: StepPart, data: Data, isOut: boolean): string {
  const name = `${step.key}/${part.key}`
  if (part.skipWhen === undefined) return `${name} has no condition, so it always applies`
  const verb = isOut ? 'does not apply when' : 'applies; it does not when'
  return `${name} ${verb} ${conditionText(part.skipWhen)}${valuesText(part.skipWhen, data)}`
}

/** The parts of a step that apply in a dry run (WF-6). */
function appliesTo(dry: DryRunResult, step: string): readonly string[] {
  const parts = dry.completions?.find((one) => one.step === step)?.parts ?? []
  return parts.flatMap(({ key, condition }) => (condition === undefined ? [key] : []))
}

/** The step that a key names, or one part of it as `step/part` (WF-6). */
function placeOf(
  definition: FlowDefinition,
  key: string
): { readonly step: FlowStep; readonly part?: StepPart } {
  const cut = key.lastIndexOf('/')
  if (cut === -1 || definition.steps.some((step) => step.key === key)) {
    return { step: stepOf(definition, key) }
  }
  const step = stepOf(definition, key.slice(0, cut))
  const part = partsOf(step).find((one) => one.key === key.slice(cut + 1))
  if (part === undefined) {
    const known = partsOf(step).map((one) => one.key)
    throw new Error(`step ${step.key} has no part ${key.slice(cut + 1)}; it has ${listOf(known)}`)
  }
  return { step, part }
}

/** Every rule of a step that names a field or a section, and the values that it read. */
function ruleReasons(step: FlowStep, target: string, data: Data): readonly string[] {
  const rules = (step.rules ?? []).filter((rule) => rule.targets.includes(target))
  if (rules.length === 0) return ['no rule of the step names it']
  return rules.map(
    (rule) => `rule: ${rule.effect} when ${conditionText(rule.when)}${valuesText(rule.when, data)}`
  )
}

function targetReason(world: World, target: Target, members: readonly string[]): string {
  const [[kind, name]] = Object.entries(target) as [string, string][]
  const label = kind === 'starter' ? 'starter' : `${kind}:${name}`
  if (members.length > 0) return `${label} gives ${listOf(members)}`
  if (kind === 'manager-of') return `${world.starter} has no manager in the case file`
  if (kind === 'field') return `the field ${name} names nobody in the case file`
  return `${label} is not in the case file`
}

/** The values that a condition reads, for a reader who asks why. */
function valuesText(condition: JsonValue, data: Data): string {
  const names = new Set<string>()
  const visit = (node: JsonValue): void => {
    if (typeof node !== 'object' || node === null) return
    if (!Array.isArray(node) && isTsNode(node)) {
      for (const [, name] of node.ts.matchAll(/\bdata\.([A-Za-z_$][\w$]*)/g)) names.add(name)
      return
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'var' && typeof value === 'string' && !value.startsWith('context.'))
        names.add(value)
      else visit(value as JsonValue)
    }
  }
  visit(condition)
  if (names.size === 0) return ''
  const values = [...names].map((name) =>
    Object.hasOwn(data, name) ? `${name} is ${JSON.stringify(data[name])}` : `${name} has no value`
  )
  return `; ${values.join(', ')}`
}

const INFIX: ReadonlySet<string> = new Set('== === != !== < <= > >= + - * / % in and or'.split(' '))

/** A condition on one line, as a person would say it. */
export function conditionText(condition: JsonValue): string {
  if (typeof condition !== 'object' || condition === null) return JSON.stringify(condition)
  if (Array.isArray(condition)) return `[${condition.map(conditionText).join(', ')}]`
  if (isTsNode(condition)) return tsNodeText(condition)
  const entries = Object.entries(condition) as [string, JsonValue][]
  if (entries.length !== 1) return JSON.stringify(condition)
  const [[operator, raw]] = entries
  if (operator === 'var') return String(raw)
  const parts = (Array.isArray(raw) ? raw : [raw]).map((part: JsonValue) => {
    const nested = operator === 'and' || operator === 'or' ? ['and', 'or'] : [...INFIX]
    const inner = typeof part === 'object' && part !== null ? Object.keys(part)[0] : ''
    return nested.includes(inner) ? `(${conditionText(part)})` : conditionText(part)
  })
  if (INFIX.has(operator)) return parts.join(` ${operator} `)
  return `${operator === '!' ? 'not' : operator} ${parts.join(', ')}`
}

/** What to do about a rule that reaches outside itself, which only happens to one from `defineFlow`. */
function hintOf(reason: string): readonly string[] {
  const name = /ReferenceError: '?([\w$]+)'? is not defined/.exec(reason)?.[1]
  if (name === undefined) return []
  return [
    `a rule runs on its own and reads only data and context; write ${name} inside it, or use a condition tree`,
  ]
}

/** Whether each expected email has one of its own that was sent, and none is left. */
function emailsMatch(expected: readonly ExpectedEmail[], sent: readonly OutboxEntry[]): boolean {
  if (expected.length !== sent.length) return false
  const fits = (email: ExpectedEmail, entry: OutboxEntry): boolean =>
    (email.to === undefined || email.to === entry.payload.to) &&
    (email.step === undefined || email.step === entry.payload.step) &&
    (email.part === undefined || partsIn(entry.payload)?.includes(email.part) === true) &&
    (email.kind === undefined || OPERATIONS[email.kind] === entry.operation)
  // Try every pairing: a loose expectation must not take the email of a strict one.
  const pair = (index: number, left: readonly OutboxEntry[]): boolean =>
    index === expected.length ||
    left.some(
      (entry, at) =>
        fits(expected[index], entry) &&
        pair(index + 1, [...left.slice(0, at), ...left.slice(at + 1)])
    )
  return pair(0, sent)
}

function sentText(entry: OutboxEntry): string {
  const kind = Object.entries(OPERATIONS).find(([, value]) => value === entry.operation)?.[0]
  return emailText(
    kind ?? entry.operation,
    text(entry.payload.to),
    text(entry.payload.step),
    partsIn(entry.payload)?.join(' and ')
  )
}

function emailText(kind?: string, to?: string, step?: string, part?: string): string {
  const place = [step, part].filter((one) => one !== undefined).join('/')
  return `${kind ?? 'any'} to ${to ?? 'anybody'}${place === '' ? '' : ` (${place})`}`
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function stepOf(definition: FlowDefinition, key: string): FlowStep {
  const step = definition.steps.find((candidate) => candidate.key === key)
  if (step === undefined) {
    throw new Error(
      `the flow has no step ${key}; it has ${listOf(definition.steps.map((s) => s.key))}`
    )
  }
  return step
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function listOf(items: readonly string[]): string {
  return items.length === 0 ? 'none' : items.join(', ')
}

function linesOf(items: readonly string[]): string {
  return items.length === 0 ? 'none' : items.join('\n')
}

function entriesOf(record: Readonly<Record<string, string>>): readonly string[] {
  return Object.entries(record)
    .map(([key, value]) => `${key} ${value}`)
    .sort()
}

function fieldText(record: Readonly<Record<string, string>>): string {
  return entriesOf(record).join('; ')
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return same([...new Set(a)].sort(), [...new Set(b)].sort())
}
