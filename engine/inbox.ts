// VT-1, VT-2, AS-2, AS-4, AS-7, AC-4, FM-2, I6, I8: what an open request wants of
// one person. The inbox lists the requests by it, and offers only what the
// engine would accept. Every function is pure (I6); the caller authorizes the
// read of the request first.

import { authorize, type Grant } from './authorize.js'
import type { BoardInstance } from './board.js'
import type { FlowDefinition, FlowStep, JsonValue } from './definition.js'
import { groupCompletionOf } from './group.js'
import type { ActorId } from './operation.js'
import { evaluateRules } from './rules.js'
import { actsFor, standingsOf } from './standing.js'

export const INBOX_TABS = ['assigned', 'available', 'returned', 'started'] as const
export type InboxPlace = (typeof INBOX_TABS)[number]

/** What one person may do with the open step of a request, from the list alone. */
export type InboxOffer = {
  /** The outcomes that the person may choose here (AC-4). */
  readonly allowedOutcomes: readonly string[]
  /** Whether a claim comes first and the person may make it (AS-2). */
  readonly canClaim: boolean
  /** Whether a required answer is missing, so that a decision needs the form (FM-2, FM-4). */
  readonly needsAnswers: boolean
  /**
   * The parts that wait for the person's decision (WF-6), in the order of the
   * step. With two, a decision names its part. Absent on a step without parts.
   */
  readonly myParts?: readonly string[]
}

/** The request as the inbox sees it, with the live targets already read (AS-4). */
export type InboxRequest = {
  readonly instance: BoardInstance
  readonly definition: FlowDefinition
  /** Whether a group step still waits for the decision of the person (AS-7). */
  readonly pending: boolean
}

function openStep({ instance, definition }: InboxRequest): FlowStep | undefined {
  if (instance.done === true || instance.withdrawal !== undefined) return undefined
  return definition.steps.find((step) => step.key === instance.currentStep)
}

function isAssignee(actor: ActorId, instance: BoardInstance): boolean {
  return instance.assignees.some(
    ({ step, members }) => step === instance.currentStep && members.includes(actor)
  )
}

/**
 * The tabs that hold a request for one person. `assigned` is everything that
 * waits for the person: a task they hold or may claim, their decision on a group
 * step, or their own request that came back. `available` is the part that nobody
 * has claimed, and `returned` the part that came back. `started` is every open
 * request of theirs with its drafts. It is the same set as the list answers for
 * `assignee=me`, so "assigned to me" is one number everywhere.
 */
export function inboxPlaces(actor: ActorId, request: InboxRequest): ReadonlySet<InboxPlace> {
  const places = new Set<InboxPlace>()
  const { instance, definition, pending } = request
  const step = openStep(request)
  if (step === undefined) return places
  if (instance.starter === actor) places.add('started')
  // A request that came back is a draft again (ADR 0014); its revision tells it from a new one.
  const returned = (instance.revisions?.[step.key] ?? 1) > 1 && step === definition.steps[0]
  if (returned && instance.starter === actor) places.add('returned')
  if (instance.submitted === false && !places.has('returned')) return places
  const group = groupCompletionOf(step) !== undefined
  // A task of a person who is away waits for whoever stands in for them too (AS-8).
  if (actsFor(instance, actor) !== undefined) {
    places.add('assigned')
    if (!group && instance.holder === undefined) places.add('available')
    return places
  }
  if (places.has('returned') || instance.holder === actor || (group && pending)) {
    places.add('assigned')
  } else if (!group && instance.holder === undefined && isAssignee(actor, instance)) {
    places.add('assigned')
    places.add('available')
  }
  return places
}

/** What the person may do with the request without opening it. */
export function inboxOffer(
  actor: ActorId,
  request: InboxRequest,
  context: {
    readonly grants: readonly Grant[]
    readonly values: Readonly<Record<string, JsonValue>>
  }
): InboxOffer {
  const step = openStep(request)
  const places = inboxPlaces(actor, request)
  if (step === undefined || !places.has('assigned')) {
    return { allowedOutcomes: [], canClaim: false, needsAnswers: false }
  }
  const resource = `flow:${request.instance.flow}/step:${step.key}`
  const standing = places.has('returned') ? undefined : actsFor(request.instance, actor)
  // With parts, a person can have a decision of their own beside one in the
  // place of somebody else (WF-6, AS-8). Without parts it is one or the other.
  const stood =
    standing !== undefined || step.parts !== undefined ? standingsOf(request.instance, actor) : []
  return {
    allowedOutcomes: (step.outcomes ?? []).filter(
      (outcome) =>
        stood.some((one) => one.outcomes.includes(outcome)) ||
        (standing === undefined && authorize(context.grants, `step.outcome:${outcome}`, resource))
    ),
    canClaim: places.has('available'),
    needsAnswers: lacksAnswers(standing?.person ?? actor, step, context.values, request),
    ...(step.parts === undefined ? {} : { myParts: partsFor(actor, request) }),
  }
}

/** The parts that wait for a person, for themselves or in the place of somebody else (WF-6, AS-8). */
function partsFor(actor: ActorId, { instance }: InboxRequest): readonly string[] {
  const stood = standingsOf(instance, actor).map(({ part }) => part)
  return (instance.openParts ?? []).flatMap(({ key, pending }) =>
    pending.includes(actor) || stood.includes(key) ? [key] : []
  )
}

/** Whether the step requires an answer that the request does not hold yet. A signature is always one. */
function lacksAnswers(
  actor: ActorId,
  step: FlowStep,
  values: Readonly<Record<string, JsonValue>>,
  { definition }: InboxRequest
): boolean {
  // The request form asks for its own answers; another step asks for what it makes editable.
  const editable = step.editable ?? (step === definition.steps[0] ? undefined : [])
  let fields: ReturnType<typeof evaluateRules>['fields']
  try {
    fields = evaluateRules(step, values, actor).fields
  } catch {
    // A rule that gives no answer refuses the decision, so the person has to look.
    return true
  }
  return Object.entries(fields).some(([key, field]) => {
    if (!field.required || field.skipped || (editable !== undefined && !editable.includes(key))) {
      return false
    }
    const value = values[key]
    return (
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0)
    )
  })
}
