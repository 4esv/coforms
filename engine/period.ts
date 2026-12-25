// Issue #318, S21, AS-8, SE-2, SE-5, ID-5, I2, I3, I4, I6, I10, ADR 0038: the
// two ends of an absence, and a stand-in who leaves.
//
// The worker records each end when its time comes, once, with the messages in
// the same operation (I2). The right of the stand-in does not wait for it: the
// clock gives it and takes it (standing.ts).

import { ABSENCE_ENDED, ABSENCE_STARTED, type Absence } from './absence.js'
import { coversFlow } from './agents.js'
import type { FlowDefinition } from './definition.js'
import { currentRound, partsWaitingFor } from './group.js'
import type { ProjectedInstance } from './instances.js'
import type { ActorId, Event, Log, Operation, OperationDeps } from './operation.js'
import { createOutboxOperation, type OutboxEntry } from './outbox.js'
import { mayStandIn, standsForOf, stuckAlert, waitsByName } from './standing.js'
import { EMAIL_CONNECTOR } from './submission.js'
import { standingEvents } from './undo.js'

/** The connector operations of the messages about an absence (SE-2). */
export const STAND_IN_STARTED = 'send-stand-in-started'
export const ABSENCE_OVER = 'send-absence-ended'
export const STAND_IN_GONE = 'send-stand-in-gone'

/** One open request with what an alert about it needs. */
export type OpenRequest = {
  readonly instance: ProjectedInstance
  readonly definition: FlowDefinition
  readonly owner: ActorId
}

/**
 * The start of a period (SE-5): the stand-in gets one message with the open
 * tasks of the person, and the owner of a form hears of each request on which
 * the stand-in may not act and nobody else can (I10).
 */
export function periodStarted(
  absence: Absence,
  open: readonly OpenRequest[],
  away: readonly Absence[],
  deps: OperationDeps
): Operation {
  const { id, person, standIn, until } = absence
  const waiting = open.filter(
    ({ instance }) =>
      coversFlow(absence, instance.flow) &&
      instance.submitted !== false &&
      instance.withdrawal === undefined &&
      instance.done !== true &&
      waitsByName(instance, person)
  )
  const theirs = waiting.filter(({ instance }) => mayStandIn(instance, standIn, person))
  const alerts = waiting.flatMap(({ instance, definition, owner }): readonly OutboxEntry[] => {
    const step = definition.steps.find((one) => one.key === instance.currentStep)
    if (step === undefined) return []
    // Each part of a step stands for itself: one may have nobody while another goes on (WF-6).
    if (step.parts === undefined && mayStandIn(instance, standIn, person)) return []
    const { flow, starter, instanceId } = instance
    const parts = openPartsOf(instance, person)
    // Somebody who holds the task is the only one who can act on it.
    const assignees =
      instance.holder === undefined
        ? instance.assignees.filter(({ part }) => part === undefined || parts.includes(part))
        : [{ step: step.key, target: { user: instance.holder }, members: [instance.holder] }]
    const on = { away, flow, ...(starter === undefined ? {} : { starter }) }
    const alert = stuckAlert(step, assignees, owner, on)
    // The event names no request, so the message does.
    return alert === undefined
      ? []
      : [{ ...alert, payload: { ...alert.payload, instance: instanceId } }]
  })
  const message: OutboxEntry = {
    operation: STAND_IN_STARTED,
    target: EMAIL_CONNECTOR,
    payload: {
      to: standIn,
      absence: id,
      person,
      until,
      tasks: theirs.map(({ instance }) => {
        const parts = openPartsOf(instance, person)
        return {
          request: instance.instanceId,
          step: instance.currentStep ?? '',
          ...(parts.length === 0 ? {} : { parts }),
        }
      }),
    },
  }
  return createOutboxOperation(
    ABSENCE_STARTED,
    { absence: id, person, standIn, until },
    [message, ...alerts],
    deps
  )
}

/** The parts of the open step that wait for a person; none on a step without parts (WF-6). */
function openPartsOf(instance: ProjectedInstance, person: ActorId): readonly string[] {
  const round = currentRound(instance)
  return round?.parts === undefined ? [] : partsWaitingFor(round, person)
}

/** The decisions that other people made for one person in a period and that still stand (AS-8). */
export function decidedFor(
  log: Log,
  person: ActorId,
  from: number,
  until: number
): readonly Event[] {
  return standingEvents(log).filter(
    (event) =>
      event.at >= from &&
      event.at < until &&
      DECISIONS.has(event.type) &&
      standsForOf(event) === person
  )
}

/** The literals, because the modules that define them import this folder's standing.ts (an ESM cycle). */
const DECISIONS: ReadonlySet<string> = new Set([
  'step.completed@1',
  'step.decided@1',
  'step.sent-back@1',
])

/** The end of a period (SE-5): the person reads in one message what was decided for them. */
export function periodEnded(absence: Absence, log: Log, deps: OperationDeps): Operation {
  const { id, person, standIn, from, until } = absence
  const decided = decidedFor(log, person, from, until + 1).map(({ type, payload }) => ({
    request: String(payload.instanceId),
    step: String(payload.step ?? payload.from),
    ...(typeof payload.part === 'string' ? { parts: [payload.part] } : {}),
    outcome: String(payload.outcome ?? (type === 'step.sent-back@1' ? 'send_back' : '')),
  }))
  return createOutboxOperation(
    ABSENCE_ENDED,
    { absence: id, person, standIn, until },
    [
      {
        operation: ABSENCE_OVER,
        target: EMAIL_CONNECTOR,
        payload: { to: person, absence: id, standIn, from, until, decided },
      },
    ],
    deps
  )
}

/**
 * The messages when somebody who stands in for others now or later leaves (ID-5,
 * AS-8): the period stays, nobody stands in, and each person and the
 * administrators hear it, so that a task does not wait in silence (A4).
 */
export function standInGone(
  leaving: ActorId,
  absences: readonly Absence[],
  administrators: readonly ActorId[],
  now: number
): readonly OutboxEntry[] {
  return absences
    .filter((absence) => absence.standIn === leaving && absence.until > now)
    .flatMap(({ id, person, standIn, from, until }) =>
      [...new Set([person, ...administrators])]
        .filter((to) => to !== leaving)
        .map((to) => ({
          operation: STAND_IN_GONE,
          target: EMAIL_CONNECTOR,
          payload: { to, absence: id, person, standIn, from, until },
        }))
    )
}
