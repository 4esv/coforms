// Issue #293, AS-7, ID-5, I4, I6, I10, WF-5, ADR 0017: what an undo finds when it
// opens a step again.
//
// The people of a group step are fixed when the instance enters it. While the
// step was closed, or the request withdrawn, one of them can have left the
// organization, and nothing took them out of a step that was not open. The undo
// does it: its event names who left (`left`), so the step waits for nobody who
// is gone and the task of a holder who left is in the pool. When nobody can
// complete the step, the event puts it in the Unroutable queue and carries the
// alert to the owner, as the event that enters a step does. The log answers it
// all, so the function is pure (I6).

import { currentRound, isStuck, shortParts } from './group.js'
import { instanceOf } from './instances.js'
import type { ActorId, Log, Operation } from './operation.js'
import { readOutbox } from './outbox.js'
import { alertOwner, UNROUTABLE_QUEUE } from './routing.js'

/** Who left the organization, and who hears that nobody can act (ID-5, I10). */
export type ReopenContext = { readonly gone: ReadonlySet<ActorId>; readonly owner: ActorId }

/** The undo of an action or of a withdrawal, with what it found at the step that it opens. */
export function settleUndo(operation: Operation, log: Log, context: ReopenContext): Operation {
  const { instanceId } = operation.payload
  if (typeof instanceId !== 'string') return operation
  const before = instanceOf(log, instanceId)
  const seq = (log.at(-1)?.seq ?? 0) + 1
  const after = ({ id, ...undone }: Operation) =>
    instanceOf([...log, { ...undone, seq, operationId: id }], instanceId)
  const open = after(operation)
  if (open?.currentStep === undefined || open.submitted === false) return operation
  const people = currentRound(open)?.deciders ?? (open.holder === undefined ? [] : [open.holder])
  const left = people.filter((person) => context.gone.has(person))
  const { holder, ...rest } = operation.payload
  const payload = {
    ...rest,
    ...(holder === undefined || left.includes(String(holder)) ? {} : { holder }),
    ...(left.length === 0 ? {} : { left }),
  }
  const settled = { ...operation, payload }
  const round = left.length === 0 ? currentRound(open) : currentRound(after(settled) ?? open)
  if (round === undefined || !isStuck(round)) return settled
  // One alert for each time the task becomes unroutable.
  const alerts =
    before?.queue === undefined
      ? [alertOwner(open.currentStep, context.owner, shortParts(round))]
      : []
  const outbox = [...readOutbox(operation.payload.outbox), ...alerts]
  return {
    ...settled,
    payload: {
      ...payload,
      queue: UNROUTABLE_QUEUE,
      ...(outbox.length === 0 ? {} : { outbox }),
    },
  }
}
