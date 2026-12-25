// VT-13, SE-2, SE-3, AS-2, AS-7, I2, I3, I6, I8, I14, ADR 0029: a person asks
// the ones that a request waits for to look at it.
//
// It sends the reminder that a timer sends, now and in the name of a person. It
// changes no version and no timer, so nobody's view gets stale (I5). The
// starter and the owner of the form may ask, once in a while for each step, so
// that the button is no way to flood somebody's mail.

import type { Absence } from './absence.js'
import { authorize, type Grant } from './authorize.js'
import { currentRound, partsWaitingFor, pendingOf } from './group.js'
import type { ProjectedInstance } from './instances.js'
import type { ActorId, Log, Operation, OperationDeps } from './operation.js'
import { createOutboxOperation } from './outbox.js'
import { REMINDER_EMAIL } from './reminders.js'
import { copiedToStandIns, waitsByName } from './standing.js'
import { EMAIL_CONNECTOR } from './submission.js'

/** The event type of a reminder that a person sent. */
export const TASK_REMINDED = 'task.reminded@1'

/** How long the next reminder for the same step waits. */
export const REMIND_AGAIN_MS = 4 * 3_600_000
const MAX_COMMENT = 1000

export type RemindResult =
  | { readonly accepted: true; readonly operation: Operation }
  | { readonly accepted: false; readonly status: 400 | 403 | 409; readonly reason: string }

export function remind(
  instance: ProjectedInstance,
  actor: ActorId,
  comment: string | undefined,
  context: {
    readonly grants: readonly Grant[]
    readonly log: Log
    readonly now: number
    /** The absences that run now, so that a stand-in is reminded too (AS-8). */
    readonly away?: readonly Absence[]
  },
  deps: OperationDeps
): RemindResult {
  const flow = `flow:${instance.flow}`
  const allowed =
    instance.starter === actor ||
    authorize(context.grants, 'task.reassign', flow) ||
    authorize(context.grants, 'org.grants', 'org')
  if (!allowed) {
    return refused(
      403,
      `a reminder requires the scope task.reassign on ${flow}, or your own request`
    )
  }
  const step = instance.currentStep
  if (step === undefined || instance.submitted === false) {
    return refused(409, 'the request waits for nobody')
  }
  const said = comment?.trim() ?? ''
  if (said.length > MAX_COMMENT) {
    return refused(400, `a reminder has at most ${MAX_COMMENT} characters`)
  }
  const last = context.log.findLast(
    (event) =>
      event.type === TASK_REMINDED &&
      event.payload.instanceId === instance.instanceId &&
      event.payload.step === step
  )
  if (last !== undefined && last.at + REMIND_AGAIN_MS > context.now) {
    return refused(409, `step ${step}: a reminder went out less than four hours ago`)
  }
  const people = waitingFor(instance, step).filter((person) => person !== actor)
  if (people.length === 0) return refused(409, `step ${step}: there is nobody else to remind`)
  const words = said === '' ? {} : { comment: said }
  return {
    accepted: true,
    operation: createOutboxOperation(
      TASK_REMINDED,
      { instanceId: instance.instanceId, step, people, ...words },
      copiedToStandIns(
        people.map((to) => ({
          operation: REMINDER_EMAIL,
          target: EMAIL_CONNECTOR,
          payload: { to, step, ...partsOfPerson(instance, to), actor, ...words },
        })),
        (person) => waitsByName(instance, person),
        {
          away: context.away ?? [],
          flow: instance.flow,
          ...(instance.starter === undefined ? {} : { starter: instance.starter }),
        }
      ),
      deps,
      actor
    ),
  }
}

/** The parts of the step that the person has not decided on (WF-6), so the message names them. */
function partsOfPerson(
  instance: ProjectedInstance,
  person: ActorId
): { readonly parts?: readonly string[] } {
  const round = currentRound(instance)
  const parts = round === undefined ? [] : partsWaitingFor(round, person)
  return parts.length === 0 ? {} : { parts }
}

/** Who a step waits for: the ones who have not decided, the holder, or everyone who may claim it. */
function waitingFor(instance: ProjectedInstance, step: string): readonly ActorId[] {
  const round = currentRound(instance)
  if (round !== undefined) return pendingOf(round)
  if (instance.holder !== undefined) return [instance.holder]
  return [
    ...new Set(
      instance.assignees
        .filter((assignee) => assignee.step === step)
        .flatMap((assignee) => assignee.members)
    ),
  ]
}

function refused(status: 400 | 403 | 409, reason: string): RemindResult {
  return { accepted: false, status, reason }
}
