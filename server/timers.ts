// Issue #248, S12, SE-3, SE-4, SE-5, I2, I3, I4, DE-4, ADR 0003: the durable
// timers of a task. The engine decides the reminder occurrences, the escalation
// and the I3 keys (reminders.ts); this module writes the rows that the worker
// later claims, in the same transaction as the event that entered or closed the
// step (I2). The row id is the side effect's I3 key, so a rebuild re-creates the
// same row from the same event and a replay inserts nothing (I3, I4).
//
// Scheduling is not a decision of its own: the caller passes the step of the
// instance's pinned definition and the time the task entered it, and
// `timersOfStep` answers the entries. Cancelling marks the pending rows of one
// task; a fired row keeps its `fired_at` and is never cancelled (SE-5).

import type { PoolClient } from 'pg'
import type { FlowStep } from '../engine/definition.js'
import type { Assignee } from '../engine/instance.js'
import type { Operation } from '../engine/operation.js'
import type { OutboxEntry } from '../engine/outbox.js'
import {
  ESCALATION_EMAIL,
  inNewRound,
  nextReminderTimer,
  REMINDER_EMAIL,
  type ScheduledTimer,
  stepOfPart,
  TIMER_FIRED,
  timersOfParts,
} from '../engine/reminders.js'
import { sideEffectKey } from '../engine/sideEffects.js'
import { EMAIL_CONNECTOR } from '../engine/submission.js'

/** The time the task entered the step, with the step and the instance it belongs to (SE-3, SE-4). */
export type StepTimerSchedule = {
  readonly instanceId: string
  readonly step: FlowStep
  /** The time the task entered the step, from the server clock (I6). */
  readonly since: number
  /** The event that entered the step, for the projection's order (I4). */
  readonly seq: number
  /** The person a timer notifies; absent when the step resolved to nobody. */
  readonly to?: string
  /**
   * The parts that wait, on a step with parts (WF-6). Without them such a step
   * schedules nothing: the round says which parts apply.
   */
  readonly parts?: readonly string[]
}

/** One due timer, as its row holds it (SE-3, SE-4). */
export type DueTimer = {
  /** The I3 key of the timer's side effect. */
  readonly id: string
  readonly kind: 'reminder' | 'escalation'
  readonly fireAt: number
  readonly instanceId: string
  readonly step: string
  readonly payload: Readonly<Record<string, unknown>>
}

/** The outbox entry that one timer stands for (SE-3, SE-4). */
export function timerEntry(timer: DueTimer): OutboxEntry {
  return {
    operation: timer.kind === 'reminder' ? REMINDER_EMAIL : ESCALATION_EMAIL,
    target: EMAIL_CONNECTOR,
    payload: timer.payload,
  }
}

/**
 * The operation that records one timer firing with its email (SE-3, SE-4, I2).
 * `added` are the assignees an escalation resolved at the firing (I13). The
 * worker and the demo history share it (DE-4).
 */
export function timerFiredOperation(
  timer: DueTimer,
  at: number,
  added: readonly Assignee[] = [],
  outbox: readonly OutboxEntry[] = [timerEntry(timer)]
): Operation {
  return {
    id: `timer:${timer.id}`,
    type: TIMER_FIRED,
    at,
    payload: {
      timerId: timer.id,
      instanceId: timer.instanceId,
      step: timer.step,
      ...(typeof timer.payload.part === 'string' ? { part: timer.payload.part } : {}),
      kind: timer.kind,
      fireAt: timer.fireAt,
      outbox,
      ...(added.length === 0 ? {} : { assignees: added }),
    },
  }
}

/**
 * The principal that a task's timer notifies (S12): the first member of the
 * step's resolved assignees, or undefined when the step resolved to nobody.
 */
export function timerRecipient(assignees: readonly Assignee[], step: string): string | undefined {
  return assignees.find((assignee) => assignee.step === step)?.members[0]
}

/**
 * Schedule the timers that one step sets, in the event that entered the step
 * (SE-3, SE-4, I2). A step with no timer settings inserts nothing. A duplicate
 * insert of the same I3 key is a no-op, so a replay or a rebuild is idempotent
 * (I3).
 */
export async function scheduleStepTimers(
  client: PoolClient,
  schedule: StepTimerSchedule
): Promise<number> {
  const settings = {
    instance: schedule.instanceId,
    since: schedule.since,
    ...(schedule.to === undefined ? {} : { to: schedule.to }),
  }
  const timers = timersOfParts(schedule.step, settings, schedule.parts ?? [])
  for (const timer of timers) {
    await insertTimer(client, schedule.instanceId, schedule.step.key, timer, schedule)
  }
  return timers.length
}

/**
 * Schedule the next reminder of a step that has no deadline (SE-3, S12). The
 * worker calls it in the same transaction that records the previous reminder
 * firing, so a task that waits keeps reminding until it completes or is closed.
 * A step with a deadline or no interval schedules nothing (SE-4).
 */
export async function scheduleNextReminder(
  client: PoolClient,
  input: {
    readonly instanceId: string
    readonly step: FlowStep
    readonly since: number
    readonly occurrence: number
    readonly seq: number
    readonly to?: string
    readonly part?: string
  }
): Promise<boolean> {
  const { part } = input
  const timer = nextReminderTimer(
    stepOfPart(
      input.step,
      input.step.parts?.find(({ key }) => key === part)
    ),
    {
      instance: input.instanceId,
      since: input.since,
      ...(input.to === undefined ? {} : { to: input.to }),
      ...(part === undefined ? {} : { part }),
    },
    input.occurrence
  )
  if (timer === undefined) return false
  await insertTimer(client, input.instanceId, input.step.key, timer, input)
  return true
}

/**
 * Cancel the pending timers of one task in the event that closed it (SE-5,
 * I2). The reminder and escalation rows of the instance and step that have not
 * fired carry `cancelled_at`; a fired row keeps its `fired_at`, so a
 * cancellation never rewrites what already happened (I3, I4).
 */
export async function cancelStepTimers(
  client: PoolClient,
  input: {
    readonly instanceId: string
    readonly step: string
    readonly at: number
    readonly seq: number
  }
): Promise<number> {
  const result = await client.query(
    `update timers
     set cancelled_at = $3, seq = $4
     where instance_id = $1 and step = $2 and cancelled_at is null and fired_at is null`,
    [input.instanceId, input.step, input.at, input.seq]
  )
  return result.rowCount ?? 0
}

/**
 * Keep the timers of the parts in step with its round (WF-6, SE-5, I2). A part
 * that has approved waits for nobody, so its timers are cancelled in the event
 * that approved it. An undone decision opens its part again (`reopened`), and
 * then the timers go on that were cancelled since the step was entered, at the
 * position `since` of the log. A reminder that fell due in between stays out,
 * unless the part has no deadline, because then each one schedules the next.
 */
export async function settlePartTimers(
  client: PoolClient,
  input: {
    readonly instanceId: string
    readonly step: FlowStep
    readonly waiting: readonly string[]
    readonly reopened?: string
    readonly since: number
    readonly at: number
    readonly seq: number
  }
): Promise<void> {
  const { instanceId, step, waiting, reopened, since, at, seq } = input
  await client.query(
    `update timers set cancelled_at = $4, seq = $5
     where instance_id = $1 and step = $2 and cancelled_at is null and fired_at is null
       and not (payload->>'part' = any($3::text[]))`,
    [instanceId, step.key, waiting, at, seq]
  )
  const part = step.parts?.find(({ key }) => key === reopened)
  if (part === undefined || !waiting.includes(part.key)) return
  const endless = stepOfPart(step, part).deadlineMinutes === undefined
  await client.query(
    `with stopped as (
       select id, kind, fire_at, max(fire_at) filter (where kind = 'escalation') over () as last
       from timers
       where instance_id = $1 and step = $2 and payload->>'part' = $3 and seq > $6
         and cancelled_at is not null and fired_at is null
     )
     update timers set cancelled_at = null, seq = $5
     where id in (select id from stopped
       where (kind = 'escalation' and fire_at = last)
          or (kind = 'reminder' and (fire_at > $4 or $7)))`,
    [instanceId, step.key, part.key, at, seq, since, endless]
  )
}

/**
 * Insert one timer, keyed by its side effect's I3 key (I3). A duplicate insert
 * of a pending or fired timer is a no-op; a cancelled timer is re-armed from
 * the new schedule, so an undo or a send back that re-enters a step lets its
 * reminder and escalation fire again without adding a second row (SE-4, SE-5,
 * WF-5, I3, I4). A timer that fired in an earlier round of the step was about
 * another time, so the one of this round has a row of its own.
 */
async function insertTimer(
  client: PoolClient,
  instanceId: string,
  step: string,
  scheduled: ScheduledTimer,
  { since, seq }: { readonly since: number; readonly seq: number }
): Promise<void> {
  const before = await client.query<{ fire_at: string }>(
    'select fire_at from timers where id = $1 and fired_at is not null',
    [sideEffectKey(scheduled.entry)]
  )
  const [fired] = before.rows
  const timer =
    fired === undefined || Number(fired.fire_at) === scheduled.fireAt
      ? scheduled
      : inNewRound(scheduled, since)
  const to = timer.entry.payload.to
  await client.query(
    `insert into timers
       (id, kind, fire_at, cancelled_at, fired_at, instance_id, step, recipient, payload, seq)
     values ($1, $2, $3, null, null, $4, $5, $6, $7::jsonb, $8)
     on conflict (id) do update
       set fire_at = excluded.fire_at,
           recipient = excluded.recipient,
           payload = excluded.payload,
           cancelled_at = null,
           seq = excluded.seq
       where timers.cancelled_at is not null and timers.fired_at is null`,
    [
      sideEffectKey(timer.entry),
      timer.kind,
      timer.fireAt,
      instanceId,
      step,
      typeof to === 'string' ? to : null,
      JSON.stringify(timer.entry.payload),
      seq,
    ]
  )
}
