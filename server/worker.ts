// Issue #240, SE-1, SE-2, I2, I3, ADR 0003, ADR 0011: the worker delivers the
// outbox. The engine records a state change and its side effects in one event
// (I2); `projectEvent` projects each side effect into one `outbox` row with a
// deterministic id (I4, I3). This process claims the due rows, sends them
// through the configured SMTP transport, and records delivery or a retry. It
// never decides correctness: PostgreSQL is the only queue (ADR 0003).
//
// Issue #248, S12, SE-3, SE-4, SE-5: a pass also fires the due timers before it
// claims the outbox. The engine decides the timer and its side effect; the
// worker only claims the row, appends the `timer.fired@1` event and delivers
// the reminder or the escalation that the same transaction put in the outbox.
//
// Issue #267, ID-5: a pass also synchronizes every known account with the
// directory every `directory.syncSeconds`: group membership, a disabled or
// deleted user deprovisioned with its tasks back in the pool, a re-enabled
// user provisioned again. The engine decides each change (server/sync.ts);
// the worker only keeps the schedule.
//
// A missing SMTP URL leaves the rows queued and logs once (SE-1): a small
// installation runs without a mail server. A row reaches `sent` at most once
// (I3): a claimed row is `sending`, a delivered row is `sent`, and a second
// pass finds no due row. A failed send records the attempt count, the last
// error and an exponential backoff, and stops after the maximum attempt count.
//
// Issue #84, SE-6: a connector call is an outbox row too. It needs no SMTP,
// its idempotency key is the row id, so every attempt sends the same one, and
// each attempt appends `connector.called@1` with its outcome (I13).

import { setTimeout as delay } from 'node:timers/promises'
import type { Pool } from 'pg'
import { absencesOf } from '../engine/absence.js'
import { callRecord, parseCallName } from '../engine/connector.js'
import type { FlowStep } from '../engine/definition.js'
import type { Event, Log } from '../engine/operation.js'
import { partsIn } from '../engine/parts.js'
import { STAND_IN_STARTED } from '../engine/period.js'
import { standsForOf } from '../engine/standing.js'
import { SENT_OUTCOME, standingEvents, UNDO_NOTIFICATION } from '../engine/undo.js'
import { humanize, outcomePast, partNames } from '../engine/wording.js'
import { type Config, demoResetTime } from './config.js'
import { callConnector, egressOf, readConnectors } from './connectors.js'
import {
  appendOperation,
  createPool,
  fireDueAbsences,
  fireDueTimers,
  type Principal,
  principalById,
  readLog,
  SAVE_QUIET_MS,
  settleDrafts,
} from './db.js'
import { resetDemo } from './demo/reset.js'
import { isDemo, listDirectoryGroups } from './directory.js'
import { DEMO_CALLS_NOTHING } from './egress.js'
import { sweepFiles } from './files.js'
import { createMailer, type MailEntry, type Mailer, type MailFacts } from './mail.js'
import { withoutWords } from './message.js'
import { unwantedMessages } from './notifications.js'
import { eventsFor, type Reader, readerOf } from './reader.js'
import { readRequests } from './requests.js'
import { rightsNow } from './standing.js'
import { syncDirectory } from './sync.js'

/** The idle poll interval of the worker, in milliseconds. */
const POLL_INTERVAL_MS = 1000

/** How many due rows one claim takes. */
const BATCH_SIZE = 20

/** How many times one side effect is attempted before it stops. */
const MAX_ATTEMPTS = 5

/** The first retry delay, doubled after each failed attempt. */
const BACKOFF_BASE_MS = 1000

/** The longest retry delay. */
const BACKOFF_MAX_MS = 60_000

/** One claimed outbox row, as the worker sends it. */
type OutboxRow = MailEntry & {
  readonly attempts: number
}

/** A running worker loop and the way to drain it. */
export type Worker = { readonly stop: () => Promise<void> }

/** How often the worker looks for files that nobody sent (ADR 0031). */
const SWEEP_MS = 3_600_000

/** How long the worker keeps one group snapshot between timer passes (SE-4, I6). */
const GROUP_CACHE_MS = 30_000

/** Start the outbox loop for one configuration (ADR 0011, SE-1). */
export function startWorker(config: Config): Worker {
  const pool = createPool(config.databaseUrl)
  const mailer = createMailer(config)
  let stopped = false
  let groups:
    | { readonly at: number; readonly members: ReadonlyMap<string, readonly string[]> }
    | undefined
  const groupMembers = async (): Promise<ReadonlyMap<string, readonly string[]>> => {
    if (groups !== undefined && groups.at + GROUP_CACHE_MS > Date.now()) return groups.members
    try {
      const listed = await listDirectoryGroups(config)
      const members = new Map(listed.map((group) => [group.id, group.members.map((m) => m.id)]))
      groups = { at: Date.now(), members }
      return members
    } catch {
      // A directory read failure records the labels without group members for
      // this pass; the next pass reads again. A reminder never depends on it.
      return groups?.members ?? new Map()
    }
  }
  const sync = scheduledSync(pool, config, () => stopped)
  const loop = run(pool, config, mailer, groupMembers, () => stopped)
  return {
    stop: async () => {
      stopped = true
      await Promise.all([loop, sync])
      mailer?.close()
      await pool.end()
    },
  }
}

/**
 * Synchronize the accounts with the directory on the configured schedule
 * (ID-5, #267), starting with one pass at once. A pass that fails is logged
 * and the next one runs on schedule; a zero interval disables the schedule.
 */
async function scheduledSync(pool: Pool, config: Config, stopped: () => boolean): Promise<void> {
  const interval = config.directory.syncSeconds * 1000
  const resetAt = isDemo(config) ? demoResetTime(config.demo.reset) : undefined
  if (interval <= 0 && resetAt === undefined) return
  let due = interval <= 0 ? Number.POSITIVE_INFINITY : Date.now()
  let reset = resetAt === undefined ? Number.POSITIVE_INFINITY : nextTime(resetAt, Date.now())
  while (!stopped()) {
    // In one loop with the synchronization, so no pass reads two directories.
    if (Date.now() >= reset && resetAt !== undefined) {
      try {
        const { events } = await resetDemo(config, pool)
        process.stderr.write(`coforms worker: the demo started again with ${events} event(s)\n`)
      } catch (error) {
        process.stderr.write(`coforms worker: the demo reset failed: ${messageOf(error)}\n`)
      }
      reset = nextTime(resetAt, Date.now())
    }
    if (Date.now() < due) {
      await delay(Math.min(POLL_INTERVAL_MS, due - Date.now()))
      continue
    }
    try {
      const report = await syncDirectory(pool, config, Date.now())
      if (report.deprovisioned.length > 0 || report.provisioned.length > 0) {
        process.stderr.write(
          `coforms worker: directory sync deprovisioned ${report.deprovisioned.length} and provisioned ${report.provisioned.length} account(s)\n`
        )
      }
    } catch (error) {
      process.stderr.write(`coforms worker: directory sync failed: ${messageOf(error)}\n`)
    }
    due = Date.now() + interval
  }
}

/** The next time that the UTC clock shows a minute of the day, after `now`. */
export function nextTime(minute: number, now: number): number {
  const day = 24 * 3_600_000
  const today = Math.floor(now / day) * day + minute * 60_000
  return today > now ? today : today + day
}

/** Claim and deliver the due outbox rows until `stopped` (SE-1, I3). */
async function run(
  pool: Pool,
  config: Config,
  mailer: Mailer | undefined,
  groupMembers: () => Promise<ReadonlyMap<string, readonly string[]>>,
  stopped: () => boolean
): Promise<void> {
  // A worker that starts finds no live claim: a row left in `sending` by a
  // crashed worker is due again. No other process is delivering it (ADR 0003).
  await resetStaleClaims(pool)
  let reported = false
  let sweepAt = 0
  while (!stopped()) {
    if (Date.now() >= sweepAt) {
      sweepAt = Date.now() + SWEEP_MS
      try {
        const gone = await sweepFiles(pool, Date.now())
        if (gone > 0) process.stderr.write(`coforms worker: removed ${gone} file(s) nobody sent\n`)
      } catch (error) {
        process.stderr.write(`coforms worker: ${messageOf(error)}\n`)
      }
    }
    try {
      // A due timer fires into the outbox before the batch is claimed, so the
      // reminder or escalation of this pass goes out in the same pass (SE-3,
      // SE-4, I2, I3). An escalation resolves its group targets through the
      // directory and records the members on the event (I4, I13).
      await fireDueTimers(pool, Date.now(), 20, await groupMembers())
      // The two ends of an absence tell the stand-in and the person (AS-8, SE-5).
      await fireDueAbsences(pool, Date.now())
      // The builder's author paused: their saves go on the log as one change (ADR 0022).
      await settleDrafts(pool, Date.now() - SAVE_QUIET_MS)
    } catch (error) {
      process.stderr.write(`coforms worker: ${messageOf(error)}\n`)
      await delay(POLL_INTERVAL_MS)
      continue
    }
    try {
      // Without SMTP the mail rows stay queued and the connector calls still go out.
      if (mailer === undefined && !reported) {
        const queued = await queuedCount(pool)
        process.stderr.write(
          `coforms worker: SMTP is not configured; ${queued} side effect(s) stay queued\n`
        )
        reported = true
      }
      const batch = await claimDue(pool, Date.now(), mailer !== undefined)
      // A SIGTERM drains the batch that is already claimed and then stops.
      for (const row of batch) {
        if (parseCallName(row.effect) !== undefined) await deliverCall(pool, config, row)
        else if (mailer !== undefined) await deliver(pool, mailer, row)
      }
      if (batch.length === 0) await delay(POLL_INTERVAL_MS)
    } catch (error) {
      process.stderr.write(`coforms worker: ${messageOf(error)}\n`)
      await delay(POLL_INTERVAL_MS)
    }
  }
}

/** Mark a call that this server never makes: nobody tries it again (ID-7). */
async function markSuppressed(pool: Pool, id: string, reason: string): Promise<void> {
  await pool.query(
    `update outbox set status = 'suppressed', attempts = attempts + 1, last_error = $2
     where id = $1 and status = 'sending'`,
    [id, reason]
  )
}

/** Make one claimed connector call, record it on the log and settle the row (SE-6, I3, I13). */
async function deliverCall(pool: Pool, config: Config, row: OutboxRow): Promise<void> {
  const step = typeof row.payload.step === 'string' ? row.payload.step : undefined
  const params = row.payload.params
  const outcome = await callConnector(
    await readConnectors(pool),
    config.connectorSecrets,
    {
      name: row.effect,
      params: typeof params === 'object' && params !== null ? { ...params } : {},
      idempotencyKey: row.id,
      publicUrl: config.publicUrl,
    },
    undefined,
    egressOf(config)
  )
  const time = Date.now()
  await appendOperation(
    pool,
    // The time is part of the id: a call that a person sends again counts from one.
    callRecord(`call:${row.id}:${row.attempts + 1}:${time}`, {
      instanceId: row.instanceId,
      step,
      operation: row.effect,
      time,
      outcome,
    })
  )
  if (outcome === SENT_OUTCOME) await markSent(pool, row.id, time)
  // A demo never sends it, so trying again would only fill the log.
  else if (outcome === DEMO_CALLS_NOTHING) await markSuppressed(pool, row.id, outcome)
  else await markFailed(pool, row, outcome, time)
  process.stderr.write(`coforms worker: ${row.effect} ${row.id}: ${outcome}\n`)
}

/** Reset the claims of a crashed worker, so their rows are due again (SE-1). */
async function resetStaleClaims(pool: Pool): Promise<void> {
  await pool.query("update outbox set status = 'queued' where status = 'sending'")
}

/**
 * Claim up to `BATCH_SIZE` due rows with `for update skip locked` and mark them
 * `sending` in one transaction (SE-1, I3). A second worker skips a claimed row
 * instead of sending it twice.
 */
async function claimDue(pool: Pool, now: number, mail: boolean): Promise<readonly OutboxRow[]> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const selected = await client.query<{
      id: string
      effect: string
      payload: Record<string, unknown>
      instance_id: string | null
      flow_slug: string | null
      recipient: string | null
      attempts: number
      form: string | null
      number: number | null
      starter: string | null
      actor: string | null
      agent: string | null
      closed: 'withdrawn' | 'cancelled' | null
      due_at: string | null
      own: boolean | null
      step: StepJson | null
      from_label: string | null
      event_type: string | null
      event_reason: string | null
      people: Readonly<Record<string, string>> | null
      away_until: string | null
    }>(
      `select o.id, o.effect, o.payload, o.instance_id, o.flow_slug, o.attempts,
              e.type as event_type, e.payload->>'reason' as event_reason,
              p.email as recipient, f.title as form, n.number, i.withdrawal as closed,
              nullif(s.display_name, '') as starter, nullif(a.display_name, '') as actor,
              case when e.actor = a.id then g.name end as agent,
              -- The people of an absence that the message names (AS-8).
              (select jsonb_object_agg(x.key, n.display_name)
               from jsonb_each_text(o.payload) x join principals n on n.id = x.value
               where x.key in ('standsFor', 'standIn', 'actorFor', 'person')
                 and n.display_name <> '') as people,
              (select max(w.ends_at) from absences w
               where w.person = coalesce(o.payload->>'standsFor', o.payload->>'to')
                 and w.stand_in = coalesce(o.payload->>'standIn', o.payload->>'to')
                 and w.starts_at <= $2 and w.ends_at > $2) as away_until,
              i.starter = o.payload->>'to' as own,
              -- The message about a part tells when that part is due (WF-6).
              coalesce(
                (select min((part->>'dueAt')::bigint)
                 from tasks k, jsonb_array_elements(k.completion->'parts') part
                 where k.instance_id = o.instance_id and k.step = o.payload->>'step'
                   and part->>'state' = 'waiting'
                   and (o.payload->'parts' ? (part->>'key') or o.payload->>'part' = part->>'key'
                     or not (o.payload ? 'parts' or o.payload ? 'part'))),
                (select max(t.fire_at) from timers t
                 where t.kind = 'escalation' and t.cancelled_at is null
                   and t.instance_id = o.instance_id and t.step = o.payload->>'step')) as due_at,
              jsonb_path_query_first(v.definition, '$.steps[*] ? (@.key == $key)',
                jsonb_build_object('key', o.payload->>'step')) as step,
              jsonb_path_query_first(v.definition, '$.steps[*] ? (@.key == $key)',
                jsonb_build_object('key', o.payload->>'from'))->>'label' as from_label
       from outbox o
       left join events e on e.seq = o.seq
       left join principals p on p.id = o.payload->>'to'
       left join instances i on i.id = o.instance_id
       left join flows f on f.slug = o.flow_slug
       left join flow_versions v on v.slug = i.flow_slug and v.content_hash = i.definition_version
       left join request_numbers n on n.instance_id = o.instance_id
       left join principals s on s.id = i.starter
       -- A message about a reassigned task names nobody; its event does (WF-5).
       left join principals a on a.id = coalesce(o.payload->>'actor',
         case when e.type = 'task.reassigned@1' then e.actor end)
       -- The agent that acted for the person (AG-2). Its first event holds its name.
       left join lateral (
         select m.payload->>'name' as name from events m
         where m.type = 'config.agent.changed@1' and m.payload->>'agent' = e.via
           and m.payload ? 'name'
         order by m.seq limit 1) g on true
       where o.status in ('queued', 'failed')
         and o.attempts < $1
         and o.next_attempt_at <= $2
         and ($4 or o.effect like 'connector:%')
         -- An undone event makes no call that has not run yet (A2, S16).
         and not (o.effect like 'connector:%' and exists (
           select 1 from events u
           where u.type = 'event.undone@1' and u.payload->>'eventId' = o.seq::text))
       order by o.created_at, o.seq, o.id
       limit $3
       for update of o skip locked`,
      [MAX_ATTEMPTS, now, BATCH_SIZE, mail]
    )
    if (selected.rows.length === 0) {
      await client.query('commit')
      return []
    }
    // A person who turned the email of a kind off gets none (VT-11). The row says
    // so, and the notification in the product stays.
    const unwanted = await unwantedMessages(
      client,
      selected.rows.map((row) => ({
        id: row.id,
        effect: row.effect,
        eventType: row.event_type ?? '',
        to: row.payload.to,
      }))
    )
    const wanted = selected.rows.filter((row) => !unwanted.has(row.id))
    const ids = wanted.map((row) => row.id)
    await client.query("update outbox set status = 'suppressed' where id = any($1::text[])", [
      [...unwanted],
    ])
    await client.query("update outbox set status = 'sending' where id = any($1::text[])", [ids])
    await client.query('commit')
    return wanted.map((row) => ({
      id: row.id,
      effect: row.effect,
      payload: row.payload,
      ...(row.recipient === null ? {} : { recipient: row.recipient }),
      attempts: row.attempts,
      ...(row.instance_id === null ? {} : { instanceId: row.instance_id }),
      ...(row.flow_slug === null ? {} : { flowSlug: row.flow_slug }),
      ...(row.event_type === null ? {} : { eventType: row.event_type }),
      facts: {
        ...(row.number === null ? {} : { number: `REQ-${row.number}` }),
        ...(row.form === null ? {} : { form: row.form }),
        ...(row.starter === null ? {} : { starter: row.starter }),
        ...(row.actor === null ? {} : { actor: row.actor }),
        ...(row.agent === null ? {} : { agent: row.agent }),
        ...(row.closed === null ? {} : { closed: row.closed }),
        ...(row.due_at === null ? {} : { dueAt: Number(row.due_at) }),
        ...(row.own === true ? { own: true } : {}),
        ...(row.event_reason === null ? {} : { reason: row.event_reason }),
        ...stepFacts(row.step, row.payload),
        ...(row.people ?? {}),
        ...periodFacts(row.payload, row.away_until),
        ...(typeof row.payload.from === 'string'
          ? { from: row.from_label ?? humanize(row.payload.from) }
          : {}),
      },
    }))
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

/** The first and the last day of the absence that a message is about (AS-8). */
function periodFacts(
  { from, until }: Readonly<Record<string, unknown>>,
  running: string | null
): Pick<MailFacts, 'awayFrom' | 'awayUntil'> {
  const end = typeof until === 'number' ? until : running === null ? undefined : Number(running)
  return {
    ...(typeof from === 'number' ? { awayFrom: from } : {}),
    // The period ends when the day after the last one begins.
    ...(end === undefined ? {} : { awayUntil: end - 1 }),
  }
}

type StepJson = {
  label?: unknown
  outcomes?: unknown
  outcomeLabels?: unknown
  parts?: FlowStep['parts']
}

/** What the definition calls the step of a message, and what the step may answer (WF-2). */
function stepFacts(
  step: StepJson | null,
  payload: OutboxRow['payload']
): Pick<MailFacts, 'step' | 'outcomes' | 'outcomeLabels'> {
  const { label, outcomes, outcomeLabels, parts } = step ?? {}
  const named = partsIn(payload)
  // With parts it says for which of them the reader has it: "Reviews, Finance" (WF-6).
  const words = [
    ...(typeof label === 'string' ? [label] : []),
    ...(named === undefined || parts === undefined ? [] : [partNames({ parts }, named)]),
  ]
  return {
    ...(words.length === 0 ? {} : { step: words.join(', ') }),
    ...(Array.isArray(outcomes) ? { outcomes } : {}),
    ...(typeof outcomeLabels === 'object' && outcomeLabels !== null
      ? { outcomeLabels: { ...outcomeLabels } }
      : {}),
  }
}

/**
 * The facts of a message that depend on who reads it (SE-2, I8, ADR 0021): the
 * subject, the answers that the form sends along and the action that was undone.
 * The engine decides them at the time of the send, so a person who may not read
 * the request any more gets its number and its form only.
 */
async function forReader(pool: Pool, row: OutboxRow): Promise<MailEntry> {
  const { instanceId, payload } = row
  const person = typeof payload.to === 'string' ? await principalById(pool, payload.to) : undefined
  if (person !== undefined && typeof payload.absence === 'string') {
    return { ...row, facts: { ...row.facts, ...(await absenceFacts(pool, row, person)) } }
  }
  if (instanceId === undefined || person === undefined) return row
  const [log, requests] = await Promise.all([readLog(pool), readRequests(pool)])
  const reader = readerOf(person, log, await rightsNow(pool, log, Date.now(), person.id))
  if (!requests.mayRead(reader, instanceId)) return withoutWords(row)
  const undone =
    row.effect === UNDO_NOTIFICATION
      ? undoneWords(
          log.find(({ seq }) => seq === payload.eventId),
          (...place) => requests.labelsOf(instanceId, ...place)
        )
      : undefined
  const facts: MailFacts = {
    ...row.facts,
    subject: requests.subjectFor(reader, instanceId),
    answers: requests.emailAnswersFor(reader, instanceId),
    ...(undone === undefined ? {} : { undone }),
    conditions: conditionsFor(reader, log, instanceId, requests.nameOf),
  }
  return { ...row, facts }
}

/** How many requests one message about an absence lists. */
const MOST_LISTED = 20

/**
 * The requests that a message about an absence lists (AS-8, SE-2, I8), as its
 * reader sees them now: what waits when the period starts, and what was decided
 * when it is over. The note of the person comes with the first one.
 */
async function absenceFacts(
  pool: Pool,
  { effect, payload }: OutboxRow,
  person: Principal
): Promise<Partial<MailFacts>> {
  const [log, requests] = await Promise.all([readLog(pool), readRequests(pool)])
  const reader = readerOf(person, log, await rightsNow(pool, log, Date.now(), person.id))
  const listed = [payload.tasks, payload.decided].find(Array.isArray) ?? []
  const lines = listed.flatMap((one: Record<string, unknown>) => {
    const id = String(one.request)
    const step = typeof one.step === 'string' ? one.step : undefined
    const outcome = typeof one.outcome === 'string' ? one.outcome : undefined
    if (!requests.mayRead(reader, id)) return []
    const { stepLabel, outcomeLabel, partLabel } = requests.labelsOf(
      id,
      step,
      outcome,
      partsIn(one)
    )
    const at = placeWords(step ?? '', stepLabel, partLabel)
    const done =
      outcome === undefined
        ? at
        : `${outcomePast(outcome, outcomeLabel === undefined ? {} : { [outcome]: outcomeLabel })} at ${at}`
    return [
      [
        requests.get(id)?.number ?? 'Request',
        `${requests.subjectFor(reader, id)}, ${done}`,
      ] as const,
    ]
  })
  const note =
    effect === STAND_IN_STARTED
      ? absencesOf(log).find((absence) => absence.id === payload.absence)?.note
      : undefined
  return {
    requests: lines.slice(0, MOST_LISTED),
    more: Math.max(0, lines.length - MOST_LISTED),
    ...(note === undefined ? {} : { reason: note }),
  }
}

/**
 * The conditions under which people approved a request, as this reader may read
 * them (VT-3, I8, ADR 0021): the next person decides on them, and the requester
 * has to keep them.
 */
function conditionsFor(
  reader: Reader,
  log: Log,
  instanceId: string,
  nameOf: (id: string) => string | undefined
): readonly string[] {
  const own = standingEvents(log.filter((event) => event.payload.instanceId === instanceId))
  // Each part of a step has a last word of its own (WF-6).
  const last = new Map(
    own.map((event) => [JSON.stringify([event.payload.step, event.payload.part]), event] as const)
  )
  const set = [...last.values()].filter(
    ({ payload }) =>
      typeof payload.comment === 'string' && /condition/.test(String(payload.outcome))
  )
  const read = eventsFor(reader, log)
  const named = (id: string): string => nameOf(id) ?? 'Somebody'
  const byWhom = (actor: string, standsFor?: string): string =>
    standsFor === undefined ? named(actor) : `${named(actor)} for ${named(standsFor)}`
  return set.flatMap((event) => {
    const comment = read(event)?.payload.comment
    const { actor } = event
    return typeof comment === 'string'
      ? [`${comment}${actor === undefined ? '' : ` (${byWhom(actor, standsForOf(event))})`}`]
      : []
  })
}

/** The undone action as history says it: "Approved at Finance approval". */
function undoneWords(
  event: Event | undefined,
  labelsOf: (
    step?: string,
    outcome?: string,
    parts?: readonly string[]
  ) => { stepLabel?: string; outcomeLabel?: string; partLabel?: string }
): string | undefined {
  if (event === undefined) return undefined
  const outcome = typeof event.payload.outcome === 'string' ? event.payload.outcome : undefined
  const step = typeof event.payload.step === 'string' ? event.payload.step : undefined
  const { outcomeLabel, partLabel, stepLabel } = labelsOf(step, outcome, partsIn(event.payload))
  const done =
    outcome === undefined
      ? UNDONE[event.type]
      : outcomePast(outcome, outcomeLabel === undefined ? {} : { [outcome]: outcomeLabel })
  if (done === undefined || step === undefined) return done
  return `${done} at ${placeWords(step, stepLabel, partLabel)}`
}

/** Where something waits or was decided: "Reviews, Legal and Finance" (WF-6). */
function placeWords(step: string, stepLabel?: string, partLabel?: string): string {
  return [stepLabel ?? humanize(step), ...(partLabel === undefined ? [] : [partLabel])].join(', ')
}

const UNDONE: Readonly<Record<string, string>> = {
  'step.sent-back@1': 'Returned for changes',
  'step.taken-over@1': 'Taken over',
  'task.reassigned@1': 'Assigned to another person',
  'instance.submitted@1': 'Submitted',
}

/** Send one claimed row and record the result (SE-1, I3). */
async function deliver(pool: Pool, mailer: Mailer, row: OutboxRow): Promise<void> {
  if (row.recipient === undefined) {
    await markFailed(pool, row, 'the recipient has no email address in the directory', Date.now())
    process.stderr.write(
      `coforms worker: ${row.effect} ${row.id} failed: the recipient has no email address\n`
    )
    return
  }
  try {
    await mailer.send(await forReader(pool, row))
    await markSent(pool, row.id, Date.now())
    process.stderr.write(`coforms worker: sent ${row.effect} ${row.id}\n`)
  } catch (error) {
    const message = messageOf(error)
    await markFailed(pool, row, message, Date.now())
    process.stderr.write(`coforms worker: ${row.effect} ${row.id} failed: ${message}\n`)
  }
}

/** Mark one row delivered. A retry of an already-sent row changes nothing (I3). */
async function markSent(pool: Pool, id: string, at: number): Promise<void> {
  await pool.query(
    `update outbox
     set status = 'sent', sent_at = $2, delivered_at = $2, attempts = attempts + 1, last_error = null
     where id = $1 and status = 'sending'`,
    [id, at]
  )
}

/**
 * Record one failed attempt (SE-1): the attempt count, the last error and the
 * next time the row is due. The fifth failed attempt stops the row with the
 * last error; the row keeps the status `failed`.
 */
async function markFailed(pool: Pool, row: OutboxRow, error: string, at: number): Promise<void> {
  const attempts = row.attempts + 1
  await pool.query(
    `update outbox
     set status = 'failed', attempts = $2, next_attempt_at = $3, last_error = $4
     where id = $1 and status = 'sending'`,
    [row.id, attempts, at + backoff(attempts), error]
  )
}

/** The exponential backoff after one failed attempt (SE-1). */
function backoff(attempts: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** (attempts - 1), BACKOFF_MAX_MS)
}

/** The rows that a worker with no SMTP configuration leaves queued (SE-1). */
async function queuedCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ count: number }>(
    `select count(*)::int as count from outbox
     where status in ('queued', 'failed') and attempts < $1 and effect not like 'connector:%'`,
    [MAX_ATTEMPTS]
  )
  return result.rows[0]?.count ?? 0
}

/** The message of an unknown error. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
