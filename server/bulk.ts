// VT-13, I1, I5, I8, ADR 0029: one action on many requests. Each request is an
// intent of its own on the path of `POST /api/v1/operations`: the engine
// authorizes it, decides it and appends it alone, and answers for it alone. A
// refusal of one says nothing about the others and undoes none of them.

import type { Hono } from 'hono'
import { STEP_CLAIMED, STEP_COMPLETED } from '../engine/action.js'
import { STEP_DECIDED } from '../engine/decide.js'
import { publishedByHash } from '../engine/flow.js'
import { currentRound } from '../engine/group.js'
import { instanceOf, type ProjectedInstance } from '../engine/instances.js'
import type { Log } from '../engine/operation.js'
import { PREPARED_DISMISSED, TASK_PREPARED } from '../engine/prepare.js'
import { TASK_REMINDED } from '../engine/remind.js'
import { actsFor, seatsWaiting } from '../engine/standing.js'
import { mayRead } from '../engine/status.js'
import { DRAFT_EDITED } from '../engine/submission.js'
import { TASK_REASSIGNED, TASK_RELEASED } from '../engine/undo.js'
import { partNames } from '../engine/wording.js'
import { isClearedSeedRecord, type Principal, readEventByOperation, readLog } from './db.js'
import { type Door, refusalOf } from './door.js'
import { asReadBy, readerOf } from './reader.js'
import { readNumbers, requestId } from './requests.js'
import { rightsNow } from './standing.js'

const MAX_REQUESTS = 100
const INTENTS = ['claim', 'release', 'approve', 'reassign', 'remind'] as const
type BulkIntent = {
  readonly type: (typeof INTENTS)[number]
  readonly reason?: string
  readonly comment?: string
  readonly to?: string
}
type Bulk = {
  readonly id: string
  readonly requests: readonly string[]
  readonly intent: BulkIntent
  readonly seq?: number
}

/** The event types that move nobody's decision: what was read before one is still what is there. */
const QUIET: ReadonlySet<string> = new Set([
  DRAFT_EDITED,
  TASK_REMINDED,
  TASK_PREPARED,
  PREPARED_DISMISSED,
])

type Result = {
  readonly request: string
  readonly instanceId?: string
  readonly number?: string
  readonly ok: boolean
  readonly status: number
  readonly error?: string
  readonly errors?: readonly unknown[]
}

export function mountBulk(app: Hono, door: Door): void {
  const { pool } = door
  app.post('/api/v1/bulk', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const bulk = readBulk(await door.body(c))
    if (typeof bulk === 'string') return c.json({ error: bulk }, 400)
    const results: Result[] = []
    // One after the other: the order of the answers is the order on the log.
    for (const request of bulk.requests) {
      results.push({ request, ...(await alone(request, bulk, principal)) })
    }
    const numbers = await readNumbers(
      pool,
      results.flatMap((result) => result.instanceId ?? [])
    )
    return c.json({
      results: results.map((result) => {
        const number = numbers.get(result.instanceId ?? '')
        return number === undefined ? result : { ...result, number }
      }),
      applied: results.filter((result) => result.ok).length,
      refused: results.filter((result) => !result.ok).length,
    })

    /** One that fails takes nothing from the others: some of them are on the log already. */
    async function alone(
      request: string,
      action: Bulk,
      caller: Principal
    ): Promise<Omit<Result, 'request'>> {
      try {
        return await one(await requestId(pool, caller, request), action, caller)
      } catch (failure) {
        const refusal = refusalOf(failure)
        if (refusal !== undefined) {
          return { ok: false, status: refusal.status, error: refusal.body.error }
        }
        console.error(failure)
        const error = 'the server could not do this one; try it again'
        return { ok: false, status: 500, error }
      }
    }

    async function one(
      instanceId: string,
      { id, intent, seq }: Bulk,
      caller: Principal
    ): Promise<Omit<Result, 'request'>> {
      const operationId = `${id}:${instanceId}`
      const log = await readLog(pool)
      const instance = (await isClearedSeedRecord(pool, 'instance', instanceId))
        ? undefined
        : instanceOf(log, instanceId)
      const definition = instance && publishedByHash(log, instance.definitionVersion)?.definition
      const standing = await rightsNow(pool, log, Date.now(), caller.id)
      const reader = readerOf(caller, log, standing)
      const read = instance && definition && asReadBy(reader, instance, definition)
      const readable =
        instance !== undefined &&
        definition !== undefined &&
        read !== undefined &&
        mayRead(caller.id, read, {
          flow: instance.flow,
          definition,
          log,
          grants: reader.grants,
        })
      // What the caller may not read is not there for them (I8).
      if (!readable) return { ok: false, status: 404, error: 'there is no such request' }
      // A retry of the same action finds what it did (I1), whatever happened since.
      const done = await readEventByOperation(pool, operationId)
      if (done?.actor === caller.id) return { instanceId, ok: true, status: 201 }
      if (seq !== undefined && movedSince(log, instanceId, seq)) {
        const error = 'the request changed after you read the list, read it again'
        return { instanceId, ok: false, status: 409, error }
      }
      const steps = operationsFor(intent, read, log, caller.id)
      if (typeof steps === 'string') return { instanceId, ok: false, status: 409, error: steps }
      const at = Date.now()
      const [last, before] = [steps[steps.length - 1], steps.length > 1 ? steps[0] : undefined]
      const response = await door.apply(
        c,
        caller,
        { ...last, id: operationId, at },
        before === undefined ? undefined : { ...before, id: `${operationId}:claim`, at }
      )
      if (response.ok) return { instanceId, ok: true, status: response.status }
      const { error, errors } = (await response.json()) as Pick<Result, 'error' | 'errors'>
      return {
        instanceId,
        ok: false,
        status: response.status,
        error: error ?? 'the request was refused',
        ...(errors === undefined ? {} : { errors }),
      }
    }
  })
}

function movedSince(log: Log, instanceId: string, seq: number): boolean {
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const event = log[index]
    if (event === undefined || event.seq <= seq) return false
    if (event.payload.instanceId !== instanceId || QUIET.has(event.type)) continue
    if (!event.type.startsWith('comment.')) return true
  }
  return false
}

type Step = { readonly type: string; readonly payload: Readonly<Record<string, unknown>> }

/**
 * The operations that one intent means for a request as it is now, or why it
 * means none. An approval of a task that nobody holds claims it first; both go
 * on the log together or not at all.
 */
function operationsFor(
  intent: BulkIntent,
  instance: ProjectedInstance,
  log: Log,
  actor: string
): readonly Step[] | string {
  const { instanceId } = instance
  const version = instance.version ?? 0
  const { reason, to } = intent
  const comment = intent.comment === undefined ? {} : { comment: intent.comment }
  const claim: Step = { type: STEP_CLAIMED, payload: { instanceId, expectedVersion: version } }
  switch (intent.type) {
    case 'claim':
      return [claim]
    case 'release':
      return [
        { type: TASK_RELEASED, payload: { instanceId, version, ...(reason ? { reason } : {}) } },
      ]
    case 'reassign':
      return [{ type: TASK_REASSIGNED, payload: { instanceId, version, to, reason } }]
    case 'remind':
      return [{ type: TASK_REMINDED, payload: { instanceId, ...comment } }]
    case 'approve': {
      const step = publishedByHash(log, instance.definitionVersion)?.definition.steps.find(
        ({ key }) => key === instance.currentStep
      )
      if (step === undefined || instance.submitted === false) return 'the request waits for nobody'
      if (!(step.outcomes ?? []).includes('approve')) {
        return `step ${step.key} has no answer approve; open the request`
      }
      const answer = { instanceId, outcome: 'approve', ...comment }
      const round = currentRound(instance)
      if (round !== undefined) {
        // One action is one decision (WF-6): two parts of one person are two of them.
        const parts = seatsWaiting(instance, actor).map(({ part }) => part)
        if (parts.length > 1) {
          return `you decide for ${partNames(step, parts)}; open the request and answer for each`
        }
        const part = parts.length === 0 ? {} : { part: parts[0] }
        return [{ type: STEP_DECIDED, payload: { ...answer, ...part, version } }]
      }
      const complete = (at: number): Step => ({
        type: STEP_COMPLETED,
        payload: { ...answer, version: at, values: {} },
      })
      // A task that the person holds for whom the actor stands in needs no claim (AS-8).
      const holds =
        instance.holder !== undefined &&
        instance.holder === (actsFor(instance, actor)?.person ?? actor)
      return holds ? [complete(version)] : [claim, complete(version + 1)]
    }
  }
}

function readBulk(body: Record<string, unknown> | undefined): Bulk | string {
  const { id, requests, intent, seq } = body ?? {}
  if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(id)) {
    return 'id is an id that you make for this action, with at most 80 letters, digits and hyphens (I1)'
  }
  if (
    !Array.isArray(requests) ||
    requests.length === 0 ||
    requests.length > MAX_REQUESTS ||
    !requests.every((one) => typeof one === 'string' && one !== '' && one.length <= 100)
  ) {
    return `requests is a list of 1 to ${MAX_REQUESTS} ids or numbers`
  }
  if (seq !== undefined && (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0)) {
    return 'seq is the position that the list answered'
  }
  const { type, reason, comment, to } = (
    typeof intent === 'object' && intent !== null ? intent : {}
  ) as Record<string, unknown>
  const known = INTENTS.find((name) => name === type)
  if (known === undefined) return `the type of an intent is one of ${INTENTS.join(', ')}`
  for (const [name, value] of Object.entries({ reason, comment, to })) {
    if (value !== undefined && typeof value !== 'string') return `${name} is a text`
  }
  if (known === 'reassign' && (!to || !reason)) return 'a reassign needs to and a reason'
  return {
    id,
    requests: [...new Set(requests as string[])],
    intent: {
      type: known,
      ...(typeof reason === 'string' ? { reason } : {}),
      ...(typeof comment === 'string' ? { comment } : {}),
      ...(typeof to === 'string' ? { to } : {}),
    },
    ...(seq === undefined ? {} : { seq: seq as number }),
  }
}
