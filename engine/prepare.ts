// Issue #315, S19, AG-3, AG-4, AC-4, WF-2, I4, I5, I6, I8, I16, A4, A9, ADR 0035:
// a prepared decision. An agent proposes an outcome, the words and the answers
// for it, and why. It is an event that changes nothing: no version, holder, step
// or timer moves, so nobody's view gets stale. A person decides, and the event
// of the decision says what was prepared and whether they changed it. Every
// function is pure (I6).

import { isDeepStrictEqual } from 'node:util'
import { commentRefusal, stepResource, validateStep } from './action.js'
import { agentsOf } from './agents.js'
import { authorize, type Grant } from './authorize.js'
import { type FlowDefinition, fieldsOf, type JsonValue } from './definition.js'
import { editableKeys } from './editable.js'
import type { FieldError } from './fields.js'
import { currentRound, roundOfPart, waitingParts } from './group.js'
import type { Instance } from './instance.js'
import {
  type ActorId,
  createOperation,
  type Event,
  eventsOfInstance,
  type Log,
  type Operation,
  type OperationDeps,
} from './operation.js'
import { evaluateRules } from './rules.js'
import { type NoSeat, outcomesOf, type Seat, seatOf } from './seat.js'
import { digestOf, signatureKeys } from './signature.js'
import { actsFor, standingsOf } from './standing.js'
import { destinationOf } from './transitions.js'
import { standingEvents } from './undo.js'
import { fieldReader } from './visibility.js'

export const TASK_PREPARED = 'task.prepared@1'
export const PREPARED_DISMISSED = 'task.prepared-dismissed@1'

/** Whether an event is about a prepared decision, which only the people who can take the task read. */
export function isPreparation(type: string): boolean {
  return type === TASK_PREPARED || type === PREPARED_DISMISSED
}

const MAX_COMMENT = 4000
const MAX_REASON = 500
const MAX_REASONS = 20

type Values = Readonly<Record<string, JsonValue>>

/** Why an agent proposes an outcome: an answer of the request, or a sentence. */
export type PreparedReason = { readonly field: string } | { readonly text: string }

/** What an agent proposes. */
export type PreparedDraft = {
  readonly part?: string
  readonly outcome: string
  readonly comment?: string
  readonly values?: Values
  readonly because: readonly unknown[]
}

/** A prepared decision as one reader sees it (AG-4). */
export type PreparedDecision = {
  readonly id: string
  readonly agent: { readonly id: string; readonly name: string }
  readonly forPerson: ActorId
  /** The person who is away and in whose place `forPerson` would decide (AS-8). */
  readonly standsFor?: ActorId
  readonly part?: string
  readonly outcome: string
  readonly comment?: string
  readonly values?: Values
  readonly because: readonly PreparedReason[]
  readonly at: number
  /** Whether an answer changed after it was prepared. */
  readonly outdated: boolean
  /** The answers that changed, as far as the reader sees them. */
  readonly changedFields?: readonly string[]
}

/** On the event of a decision: what was prepared for it, and whether the person changed it. */
export type PreparedUse = { readonly id: string; readonly changed: boolean }

export type PrepareResult =
  | { readonly accepted: true; readonly operation: Operation }
  | {
      readonly accepted: false
      readonly status: 400 | 403 | 409
      readonly reason: string
      readonly errors?: readonly FieldError[]
    }

export type PrepareContext = {
  readonly flow: string
  readonly definition: FlowDefinition
  readonly log: Log
  /** The grants that apply to the person now (AC-1). */
  readonly grants: readonly Grant[]
}

/**
 * Record what an agent proposes to its person (AG-4). The person must be able
 * to take the task and to choose the outcome now, and the words and the answers
 * must be ones that the engine would take, so that the person can use it as it
 * is. The instance carries the live targets (AS-4), and for whom somebody stands
 * in now: an agent prepares for such a task too, with the outcomes of the person
 * who is away, and the event names all three (AS-8).
 */
export function prepareDecision(
  instance: Instance,
  person: ActorId,
  draft: PreparedDraft,
  version: number,
  context: PrepareContext,
  deps: OperationDeps
): PrepareResult {
  const step = instance.currentStep
  const definitionStep = context.definition.steps.find((one) => one.key === step)
  if (step === undefined || definitionStep === undefined || instance.submitted === false) {
    return refused(409, 'the request waits for no decision')
  }
  const round = currentRound(instance)
  const read = instance.version ?? 0
  if (round === undefined ? version !== read : version < round.since) {
    return refused(409, `step ${step}: the view is stale, refresh and retry`)
  }
  const seat = seatFor(instance, person, draft.part)
  if ('refusal' in seat) {
    const status = seat.about === 'made' ? 409 : seat.about === 'part' ? 400 : 403
    return refused(status, `step ${step}: ${seat.refusal}`)
  }
  // Whose task it is: the step asks them, whoever decides in their place.
  const as = seat.standsFor ?? person
  if (instance.holder !== undefined && instance.holder !== as) {
    return refused(409, `step ${step}: ${instance.holder} has the task now`)
  }
  const { outcome } = draft
  if (definitionStep.outcomes !== undefined && !definitionStep.outcomes.includes(outcome)) {
    return refused(400, `step ${step}: ${outcome} is not an outcome of the step (WF-2)`)
  }
  const chooses =
    outcomesOf(seat, standingsOf(instance, person))?.includes(outcome) ??
    authorize(context.grants, `step.outcome:${outcome}`, stepResource(context.flow, step))
  if (!chooses) {
    return refused(403, `step ${step}: ${as} lacks step.outcome:${outcome} (AC-4)`)
  }
  const comment = draft.comment?.trim() ?? ''
  if (comment.length > MAX_COMMENT) {
    return refused(400, `the comment has at most ${MAX_COMMENT} characters`)
  }
  const unexplained = commentRefusal(context.definition, step, outcome, comment)
  if (unexplained !== undefined) return refused(400, unexplained)
  const values = draft.values ?? {}
  if (Object.keys(values).length > 0) {
    const signs = signatureKeys(context.definition)
    const signed = Object.keys(values).find((key) => signs.has(key))
    if (signed !== undefined) return refused(403, `${signed} is a signature, and a person signs`)
    const back = destinationOf(context.definition, step, outcome).kind === 'back'
    if (round !== undefined || back) {
      return refused(400, `step ${step}: ${outcome} takes no answers here`)
    }
    // Only the proposed answers count: the person fills in what is missing.
    const editable = editableKeys(as, instance, definitionStep)
    const checked = validateStep(definitionStep, as, instance, values, editable, true)
    if (checked.reason !== undefined) {
      const { reason, errors } = checked
      return { ...refused(409, `step ${step}: ${reason}`), ...(errors ? { errors } : {}) }
    }
    // The form of the person does not show what a rule hides, so they would accept it unseen.
    const { fields } = evaluateRules(definitionStep, { ...instance.values, ...values }, person)
    const hidden = Object.keys(values).find((key) => !fields[key]?.visible || fields[key].skipped)
    if (hidden !== undefined) {
      return refused(409, `step ${step}: ${hidden} is not asked with these answers (FM-2)`)
    }
  }
  const reads = fieldReader(person, instance, context)
  const because = readReasons(draft.because, reads)
  if (typeof because === 'string') return refused(400, because)
  const seen = new Set(
    context.definition.steps
      .flatMap(fieldsOf)
      .filter((field) => field.control !== 'static' && reads(field.key))
      .map((field) => field.key)
  )
  const payload = {
    instanceId: instance.instanceId,
    step,
    ...seat,
    forPerson: person,
    outcome,
    ...(comment === '' ? {} : { comment }),
    ...(Object.keys(values).length === 0 ? {} : { values }),
    because,
    basis: Object.fromEntries([...seen].map((key) => [key, digestOf(instance, key)])),
  }
  return { accepted: true, operation: createOperation(TASK_PREPARED, payload, deps, person) }
}

/** The person that a prepared decision is for sets it aside (AG-4). */
export function dismissPrepared(
  instance: Instance,
  person: ActorId,
  id: string,
  log: Log,
  deps: OperationDeps
): PrepareResult {
  const found = openPreparations(instance, log).find((event) => event.operationId === id)
  // Somebody else's looks like none: they never learn of it from here (I8).
  const part = partOf(found)
  if (found === undefined || (found.actor !== person && !takes(instance, person, part))) {
    return refused(409, 'there is no such prepared decision on this task')
  }
  if (found.payload.forPerson !== person) {
    return refused(403, 'only the person that it was prepared for can set it aside')
  }
  const payload = {
    instanceId: instance.instanceId,
    step: String(found.payload.step),
    ...(part === undefined ? {} : { part }),
    ...(found.payload.standsFor === undefined
      ? {}
      : { standsFor: String(found.payload.standsFor) }),
    prepared: id,
  }
  return { accepted: true, operation: createOperation(PREPARED_DISMISSED, payload, deps, person) }
}

/**
 * What a decision says about the prepared one that the person had in front of
 * them (AG-4). The engine compares them, so no client can say that a person
 * changed nothing. `values` are the ones that the person sent. A proposal for a
 * decision in the place of somebody is for no other decision (AS-8), and one for
 * a part of the step for no other part (WF-6).
 */
export function preparedUse(
  instance: Instance,
  person: ActorId,
  id: string,
  decided: {
    readonly outcome: string
    readonly comment?: string
    readonly values?: Values
    readonly part?: string
    /** The person in whose place they decided. */
    readonly standsFor?: ActorId
  },
  context: { readonly definition: FlowDefinition; readonly log: Log }
): PreparedUse | undefined {
  const events = ownEvents(instance, context.log)
  const at = events.findIndex(
    (event) =>
      event.type === TASK_PREPARED &&
      event.operationId === id &&
      event.payload.forPerson === person &&
      event.payload.standsFor === decided.standsFor &&
      event.payload.part === decided.part &&
      event.payload.step === instance.currentStep
  )
  const found = events[at]
  // A newer one of the agent takes nothing from the person who has this one in front
  // of them, but one that was answered before is no preparation of this decision.
  if (found === undefined || events.slice(at + 1).some((event) => ends(event, found))) {
    return undefined
  }
  const {
    outcome,
    comment = '',
    values = {},
  } = found.payload as {
    outcome: string
    comment?: string
    values?: Values
  }
  // An agent cannot sign, so a signature is no change of what it proposed.
  const signs = signatureKeys(context.definition)
  const before = instance.values ?? {}
  const answers = [...new Set([...Object.keys(values), ...Object.keys(decided.values ?? {})])]
  // A null empties an answer, and a key that is left out keeps it.
  const after = (given: Values, key: string) =>
    answer((Object.hasOwn(given, key) ? given : before)[key])
  const sameAnswers = answers
    .filter((key) => !signs.has(key))
    .every((key) => isDeepStrictEqual(after(decided.values ?? {}, key), after(values, key)))
  const same =
    decided.outcome === outcome && (decided.comment?.trim() ?? '') === comment && sameAnswers
  return { id, changed: !same }
}

/** No answer and an empty one are the same to a person. */
function answer(value: JsonValue | undefined): JsonValue | undefined {
  return value === null || value === '' ? undefined : value
}

/**
 * What agents prepared for the open step, the newest first, for one reader
 * (AG-4). Only the people who can take the task get any (I8), and what is for a
 * stand-in only the stand-in, because the right of nobody else says whether it
 * still counts (AS-8). On a step with parts each one is for a part and for the
 * people of that part (WF-6). `reads` is the reader's right to each field.
 */
export function preparedFor(
  actor: ActorId,
  instance: Instance,
  context: { readonly definition: FlowDefinition; readonly log: Log },
  reads: (field: string) => boolean
): readonly PreparedDecision[] {
  if (instance.submitted === false) return []
  const agents = agentsOf(context.log)
  return openPreparations(instance, context.log)
    .filter((event) => takes(instance, actor, partOf(event)))
    .filter(({ payload }) => payload.standsFor === undefined || payload.forPerson === actor)
    .map((event): PreparedDecision => {
      const { payload } = event
      const { basis, because, values, comment, part, standsFor } = payload as {
        basis: Readonly<Record<string, string>>
        because: readonly PreparedReason[]
        values?: Values
        comment?: string
        part?: string
        standsFor?: ActorId
      }
      const changed = Object.keys(basis).filter((key) => digestOf(instance, key) !== basis[key])
      const shown = Object.entries(values ?? {}).filter(([key]) => reads(key))
      const via = event.via ?? ''
      return {
        id: event.operationId,
        agent: { id: via, name: agents.get(via)?.name ?? via },
        forPerson: String(payload.forPerson),
        ...(standsFor === undefined ? {} : { standsFor }),
        ...(part === undefined ? {} : { part }),
        outcome: String(payload.outcome),
        ...(comment === undefined ? {} : { comment }),
        ...(shown.length === 0 ? {} : { values: Object.fromEntries(shown) }),
        because: because.filter((reason) => !('field' in reason) || reads(reason.field)),
        at: event.at,
        outdated: changed.length > 0,
        ...(changed.length === 0 ? {} : { changedFields: changed.filter(reads) }),
      }
    })
    .reverse()
}

/**
 * The seat that the person would decide from (AS-7, AS-8, WF-6), or why there is
 * none. A person whose colleague holds the task gets their words from the caller.
 */
function seatFor(instance: Instance, person: ActorId, part: string | undefined): Seat | NoSeat {
  const round = currentRound(instance)
  if (round !== undefined) return seatOf(round, person, part, standingsOf(instance, person))
  if (part !== undefined) {
    return { about: 'part', refusal: `the step has no parts, so it has no part ${part}` }
  }
  const standing = actsFor(instance, person)
  if (standing !== undefined) return { standsFor: standing.person }
  return takers(instance).includes(person)
    ? {}
    : {
        about: 'person',
        refusal: `${person} cannot take this task, so there is nothing to prepare`,
      }
}

const partOf = (event: Event | undefined): string | undefined => {
  const part = event?.payload.part
  return typeof part === 'string' ? part : undefined
}

/** Whoever can take the open task: its assignees and holder, or the people that a group step asks. */
function takers(instance: Instance, part?: string): readonly ActorId[] {
  const round = currentRound(instance)
  if (round !== undefined)
    return part === undefined ? round.deciders : roundOfPart(round, part).deciders
  return [
    ...(instance.holder === undefined ? [] : [instance.holder]),
    ...instance.assignees
      .filter((assignee) => assignee.step === instance.currentStep)
      .flatMap((assignee) => assignee.members),
  ]
}

/** The same for one person, who may also stand in for one of them now (AS-8). */
function takes(instance: Instance, person: ActorId, part: string | undefined): boolean {
  return (
    takers(instance, part).includes(person) ||
    standingsOf(instance, person).some((one) => one.part === part)
  )
}

/**
 * The preparations of the open step that still count, in log order: the newest
 * of each agent, until its person decides, sends back or sets it aside, or the
 * step is completed. One that waits while somebody else sends the request back
 * stays, and says then which answers changed. One for a decision in the place of
 * somebody counts while its person stands in for them, so it ends with the
 * period and with the decision of either of them (AS-8). One for a part of the
 * step ends with the part (WF-6), whoever approved it.
 */
function openPreparations(instance: Instance, log: Log): readonly Event[] {
  const step = instance.currentStep
  let open: readonly Event[] = []
  for (const event of ownEvents(instance, log)) {
    const { type, payload } = event
    if (type === TASK_PREPARED && payload.step === step) {
      const same = (one: Event) => one.via === event.via && one.payload.part === payload.part
      open = [...open.filter((one) => !same(one)), event]
    } else if (type === PREPARED_DISMISSED) {
      open = open.filter((one) => one.operationId !== payload.prepared)
    } else {
      open = open.filter((one) => !ends(event, one))
    }
  }
  const round = currentRound(instance)
  const parts = round?.parts === undefined ? undefined : waitingParts(round)
  return open.filter(({ payload: { forPerson, standsFor, part } }) => {
    if (parts !== undefined && !parts.includes(String(part))) return false
    return (
      standsFor === undefined ||
      standingsOf(instance, String(forPerson)).some(
        (one) => one.person === standsFor && one.part === part
      )
    )
  })
}

/** Whether an event answers a preparation: its step or its part closed, or its person decided there. */
function ends({ type, payload, actor }: Event, one: Event): boolean {
  const { step, part } = one.payload
  if (type === 'step.completed@1') return payload.step === step
  const decidedOn =
    type === 'step.decided@1'
      ? payload.step
      : type === 'step.sent-back@1'
        ? payload.from
        : undefined
  if (decidedOn !== step) return false
  const approved = Array.isArray(payload.approvedParts) ? payload.approvedParts : []
  return (
    approved.includes(part) ||
    (payload.part === part && (one.actor === actor || one.actor === payload.standsFor))
  )
}

function ownEvents(instance: Instance, log: Log): readonly Event[] {
  return standingEvents(eventsOfInstance(log, instance.instanceId ?? ''))
}

/** The reasons of a draft, or why they are refused. */
function readReasons(
  because: readonly unknown[],
  reads: (field: string) => boolean
): readonly PreparedReason[] | string {
  if (because.length === 0 || because.length > MAX_REASONS) {
    return `because gives 1 to ${MAX_REASONS} reasons`
  }
  const reasons: PreparedReason[] = []
  for (const entry of because) {
    const { field, text } = (typeof entry === 'object' && entry !== null ? entry : {}) as {
      field?: unknown
      text?: unknown
    }
    if (typeof field === 'string' && text === undefined) {
      if (!reads(field)) return `the request shows no answer with the key ${field}`
      reasons.push({ field })
    } else if (typeof text === 'string' && field === undefined && text.trim() !== '') {
      if (text.trim().length > MAX_REASON) {
        return `a reason has at most ${MAX_REASON} characters`
      }
      reasons.push({ text: text.trim() })
    } else {
      return 'a reason is an answer, as { field }, or a sentence, as { text }'
    }
  }
  return reasons
}

function refused(status: 400 | 403 | 409, reason: string) {
  return { accepted: false as const, status, reason }
}
