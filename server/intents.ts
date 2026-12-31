// Issue #256, ADR 0010, A9, I1, I5, I8, I14: the client intents, resolved
// through the engine. A client writes an intent: the operation ID it chose,
// the event type, the actor and the values it honestly knows. This module
// turns the intent into the operation the engine decides, or into the refusal
// with its HTTP status, and it is pure: it reads no clock, no database and no
// directory of its own. The release server (server/http.ts) gives it the log,
// the session principal, the grants, the directory resolver and the server
// clock, and appends what it answers; the story harness
// (tools/harness/server.ts) gives it the same seams in memory, so api mode
// proves the release write path.
//
// Issue #222, #224, #236, #238, #242, #252: the resolvers below moved here from
// the release server unchanged in what they decide. Each one loads the
// instance from the log, passes the session principal as the actor, lets the
// engine decide the transition, the authorization and the side effects, and
// maps the engine's refusal to 400, 403 or 409.

import {
  ABSENCE_CHANGE_TYPE,
  type Absence,
  type AbsenceContext,
  type AbsenceResult,
  ALL_FLOWS,
  awayAt,
  changeAbsence,
  DEFAULT_ABSENCE_DAYS,
  endAbsence,
  managesAbsences,
  setAbsence,
} from '../engine/absence.js'
import { claim, STEP_CLAIMED, STEP_COMPLETED } from '../engine/action.js'
import {
  type ActingAgent,
  AGENT_INTENTS,
  type AgentPermission,
  agentRefusal,
  coversFlow,
  flowRefusal,
  narrowGrants,
  needRefusal,
} from '../engine/agents.js'
import { authorize, type Grant } from '../engine/authorize.js'
import {
  addComment,
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  correctComment,
  readAbout,
} from '../engine/comments.js'
import { CompletionRefused, resolveCompletion } from '../engine/completions.js'
import { CONNECTOR_CHANGE_TYPE, ConnectorRefused, changeConnector } from '../engine/connector.js'
import { decide, STEP_DECIDED } from '../engine/decide.js'
import { type FlowStep, type JsonValue, type Target, takeoverIdleMs } from '../engine/definition.js'
import { FILE_REDACTED, redactFile, type StoredFile, unknownFiles } from '../engine/files.js'
import { publishedByHash, publishedFlow } from '../engine/flow.js'
import {
  addGrant,
  flowOwner,
  GRANT_CHANGE_TYPE,
  grantsOf,
  hasAdministrator,
  revokeGrant,
} from '../engine/grants.js'
import { instanceOf, type ProjectedInstance, refreshLive } from '../engine/instances.js'
import { deprovisionedOf } from '../engine/membership.js'
import type { ActorId, Log, Operation } from '../engine/operation.js'
import {
  dismissPrepared,
  PREPARED_DISMISSED,
  prepareDecision,
  preparedUse,
  TASK_PREPARED,
} from '../engine/prepare.js'
import { reassign, release } from '../engine/reassign.js'
import { remind, TASK_REMINDED } from '../engine/remind.js'
import { type ReopenContext, settleUndo } from '../engine/reopen.js'
import type { TargetResolver } from '../engine/routing.js'
import { SEND_BACK_OUTCOME, STEP_SENT_BACK, sendBack } from '../engine/sendBack.js'
import { signatureFields } from '../engine/signature.js'
import type { Sources } from '../engine/sources.js'
import { type StandInRight, withStanding } from '../engine/standing.js'
import {
  DRAFT_EDITED,
  draftValues,
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
  resolveDraftEditIntent,
  resolveIntent,
  resolveSubmitIntent,
  SubmitRefused,
} from '../engine/submission.js'
import { STEP_TAKEN_OVER, takeover } from '../engine/takeover.js'
import {
  addTeamMember,
  createTeam,
  namesAnIdentity,
  removeTeamMember,
  TEAM_CHANGE_TYPE,
  teamsOf,
} from '../engine/teams.js'
import {
  EVENT_UNDONE,
  type SentMail,
  TASK_REASSIGNED,
  TASK_RELEASED,
  undoAction,
} from '../engine/undo.js'
import {
  cancel,
  INSTANCE_CANCELLED,
  INSTANCE_UNDONE,
  INSTANCE_WITHDRAWN,
  undoWithdrawOrCancel,
  withdraw,
} from '../engine/withdraw.js'
import { dayOf, readDay, startOfDay } from './days.js'

/**
 * The undo period of a flow that does not set one (WF-5, S13, S16): 24 hours,
 * the server default that `undoHours` overrides.
 */
const DEFAULT_UNDO_HOURS = 24

/** One hour in milliseconds, the unit that the engine's undo period takes. */
const HOUR_MS = 3_600_000

/** The signed-in principal that an intent acts as (ID-4, ADR 0012): its id and the groups it holds. */
export type ActingPrincipal = {
  readonly id: ActorId
  readonly groups: readonly string[]
  /** The agent that acts for them, when the request came in with its key (AG-1). */
  readonly agent?: ActingAgent
}

/**
 * The seams of one resolution (I6, ADR 0010): the log, the acting principal,
 * the grants that apply to it, the directory resolver of one instance, and the
 * server clock that stamps a close, measures an idle period and bounds an undo.
 */
export type IntentContext = {
  readonly log: Log
  readonly principal: ActingPrincipal
  /** The grants that apply to the principal, as `grantsFor` reads them (AC-1, I8). */
  readonly grants: readonly Grant[]
  /** The directory resolver for an instance with this starter and these values (AS-1, AS-4). */
  readonly resolver: (
    starter: ActorId | undefined,
    data: Readonly<Record<string, unknown>>
  ) => TargetResolver
  /** The server clock (I6). A client time is only the envelope's time. */
  readonly now: () => number
  /**
   * A person a comment names, with the groups they hold (VT-8), or undefined
   * when the directory does not hold them; absent knows every person and no group.
   */
  readonly person?: (id: ActorId) => ActingPrincipal | undefined
  /** Whether the actor has anything to do with a form that they name (I8); absent knows every form. */
  readonly knowsFlow?: (slug: string) => boolean
  /**
   * The grants that apply to another person (AC-1), for the actor who stands in
   * for them (AS-8); absent reads the ones that name the person on the log.
   */
  readonly grantsOf?: (person: ActorId) => readonly Grant[]
  /** The time zone of the installation, in which an absence has its days; absent means UTC. */
  readonly timeZone?: string
  /** The longest absence, in days; absent means 90. */
  readonly absenceDays?: number
  /** The undo period for a flow that sets none, in hours (WF-5); absent means 24. */
  readonly defaultUndoHours?: number
  /** Whether this is a demo server, which has no connectors (ID-7). */
  readonly demo?: boolean
  /** The files that were uploaded for the instance and still have a content (FM-4, ADR 0031). */
  readonly files?: ReadonlyMap<string, StoredFile>
  /** What the connector reads of the intent's form answered (FM-6). */
  readonly sources?: Sources
  /** The emails of the event that an undo names which went out (A2, SE-1). */
  readonly sentMail?: readonly SentMail[]
}

/** The operation the engine decided, or the refusal with the HTTP status the server answers. */
export type IntentResult =
  | { readonly operation: Operation }
  | {
      readonly status: 400 | 403 | 404 | 409
      readonly error: string
      /** A stable name of the refusal, for a client that reacts to it. */
      readonly code?: string
      /** What the key allows, when an agent was refused (AG-3). */
      readonly may?: readonly AgentPermission[]
      readonly errors?: readonly unknown[]
    }

/** The event types that `resolveClientOperation` serves as intents (ADR 0010). */
export const INTENT_TYPES: readonly string[] = [
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
  DRAFT_EDITED,
  STEP_COMPLETED,
  STEP_CLAIMED,
  STEP_DECIDED,
  GRANT_CHANGE_TYPE,
  STEP_SENT_BACK,
  INSTANCE_WITHDRAWN,
  INSTANCE_CANCELLED,
  INSTANCE_UNDONE,
  STEP_TAKEN_OVER,
  EVENT_UNDONE,
  TASK_RELEASED,
  TASK_REASSIGNED,
  TASK_REMINDED,
  FILE_REDACTED,
  TEAM_CHANGE_TYPE,
  ABSENCE_CHANGE_TYPE,
  CONNECTOR_CHANGE_TYPE,
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  TASK_PREPARED,
  PREPARED_DISMISSED,
]

/**
 * Whether a posted body is a client intent that the resolver serves, rather
 * than an already resolved operation (ADR 0010). A start intent names a flow
 * and no definition version; a completion intent names no step; a claim names
 * the version it read; a grant is always an intent; the other served types
 * are intents when they carry none of the fields that only the engine writes.
 * The story harness uses this to keep the raw append path for the operations
 * a scenario declares resolved.
 */
export function isClientIntent(body: Record<string, unknown>): boolean {
  const type = body.type
  if (typeof type !== 'string' || !INTENT_TYPES.includes(type)) return false
  const payload = isRecord(body.payload) ? body.payload : {}
  if (type === INSTANCE_STARTED) return !('definitionVersion' in payload)
  if (type === INSTANCE_SUBMITTED) return !('step' in payload) && !('submitted' in payload)
  if (type === DRAFT_EDITED) return true
  if (type === STEP_COMPLETED || type === STEP_DECIDED) return !('step' in payload)
  if (type === STEP_CLAIMED) return 'expectedVersion' in payload
  if (type === GRANT_CHANGE_TYPE || type === TEAM_CHANGE_TYPE) return true
  if (type === CONNECTOR_CHANGE_TYPE || type === ABSENCE_CHANGE_TYPE) return true
  if (type === COMMENT_ADDED || type === COMMENT_CORRECTED) return true
  if (type === STEP_SENT_BACK) return !('from' in payload) && !('revision' in payload)
  if (type === INSTANCE_WITHDRAWN || type === INSTANCE_CANCELLED) {
    return !hasEngineCloseField(payload)
  }
  if (type === INSTANCE_UNDONE) return !hasEngineUndoField(payload)
  if (type === EVENT_UNDONE) return !('notified' in payload) && !('alreadySent' in payload)
  if (type === TASK_RELEASED) return !('holder' in payload)
  if (type === TASK_REASSIGNED) return !('assignees' in payload)
  if (type === TASK_REMINDED) return !('people' in payload)
  if (type === FILE_REDACTED) return !('file' in payload)
  if (type === TASK_PREPARED || type === PREPARED_DISMISSED) return !('step' in payload)
  return !hasEngineTakeoverField(payload)
}

/**
 * Resolve one client intent through the engine and answer the operation the
 * engine decided, or the refusal (ADR 0010, #222, #256, A9). The session
 * principal is the actor, so a client-supplied actor is ignored for
 * authorization (I8). A raw start or completion is refused: the client posts
 * the intent. A type that no resolver serves answers 400. The operation of an
 * agent names it beside its person (AG-2), and what its key does not allow is
 * refused before anything is decided (AG-3).
 */
export function resolveClientOperation(
  context: IntentContext,
  body: Record<string, unknown>
): IntentResult {
  const { agent } = context.principal
  if (agent === undefined) return withPrepared(context, body, decideIntent(context, body))
  const refusal = refusedToAgent(context, body, agent)
  if (refusal !== undefined) return refusal
  const narrowed = { ...context, grants: narrowGrants(context.grants, agent) }
  const result = decideIntent(narrowed, body)
  return 'operation' in result ? { operation: { ...result.operation, via: agent.id } } : result
}

/**
 * Why the key of an agent does not allow an intent (AG-1, AG-3); undefined when it
 * does. The server asks it before it reads anything for the intent.
 */
export function refusedToAgent(
  { log, principal }: Pick<IntentContext, 'log' | 'principal'>,
  body: Record<string, unknown>,
  agent: ActingAgent
): IntentResult | undefined {
  const type = String(body.type)
  const payload = isRecord(body.payload) ? body.payload : {}
  const known = Object.hasOwn(AGENT_INTENTS, type) ? AGENT_INTENTS[type] : undefined
  const need = needRefusal(agent, known)
  if (need !== undefined) return need
  if (type === INSTANCE_STARTED) {
    const slug = stringValue(payload.flow) ?? ''
    return (
      flowRefusal(agent, slug) ??
      signsFor(agent, publishedFlow(log, slug)?.definition.steps[0], payload.values)
    )
  }
  const instanceId = stringValue(payload.instanceId) ?? ''
  const instance = instanceOf(log, instanceId)
  // A request of another form is not there for this key, as one that does not exist (I8).
  if (instance === undefined || !coversFlow(agent, instance.flow)) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const form = publishedByHash(log, instance.definitionVersion)?.definition.steps[0]
  if (type === DRAFT_EDITED) return signsFor(agent, form, payload.values)
  if (type === INSTANCE_SUBMITTED && form !== undefined && signatureFields(form).length > 0) {
    return agentRefusal(agent, 'the form asks for a signature, so a person has to submit it')
  }
  if (type === COMMENT_ADDED) {
    const own = agent.may.includes('fill') && instance.starter === principal.id
    if (own || (agent.may.includes('prepare') && payload.audience === 'deciders')) return undefined
    return agentRefusal(
      agent,
      'a key that may fill can comment on the requests of its person; one that may prepare can comment for the people who decide (audience deciders)'
    )
  }
  return undefined
}

/** Why an agent may not send the values of a request form: one of them would sign it (AG-3). */
function signsFor(
  agent: ActingAgent,
  form: FlowStep | undefined,
  values: unknown
): IntentResult | undefined {
  const signed =
    form === undefined || !isRecord(values)
      ? undefined
      : signatureFields(form).find((field) => Object.hasOwn(values, field.key))
  return signed === undefined
    ? undefined
    : agentRefusal(agent, `${signed.key} is a signature, and a person signs`)
}

/** The intents by which a person decides, and the outcome that each one chooses. */
const DECIDES: Readonly<Record<string, (payload: Record<string, unknown>) => unknown>> = {
  [STEP_COMPLETED]: ({ outcome }) => outcome,
  [STEP_DECIDED]: ({ outcome }) => outcome,
  [STEP_SENT_BACK]: () => SEND_BACK_OUTCOME,
}

/**
 * The decision with the prepared one that the person had in front of them (AG-4).
 * The client names it, and the engine says whether the person changed it.
 */
function withPrepared(
  { log, principal }: IntentContext,
  body: Record<string, unknown>,
  result: IntentResult
): IntentResult {
  const payload = isRecord(body.payload) ? body.payload : {}
  const chosen = DECIDES[String(body.type)]
  if (!('operation' in result) || chosen === undefined || payload.prepared === undefined) {
    return result
  }
  const id = isRecord(payload.prepared) ? stringValue(payload.prepared.id) : undefined
  const instance = instanceOf(log, stringValue(payload.instanceId) ?? '')
  const published =
    instance === undefined ? undefined : publishedByHash(log, instance.definitionVersion)
  const use =
    id === undefined || instance === undefined || published === undefined
      ? undefined
      : preparedUse(
          instance,
          principal.id,
          id,
          {
            outcome: String(chosen(payload)),
            comment: stringValue(payload.comment),
            values: isRecord(payload.values)
              ? (payload.values as Readonly<Record<string, JsonValue>>)
              : {},
            part: stringValue(result.operation.payload.part),
            standsFor: stringValue(result.operation.payload.standsFor),
          },
          { definition: published.definition, log }
        )
  if (use === undefined) {
    return { status: 400, error: 'nothing with that id was prepared for you on this step' }
  }
  const { operation } = result
  return { operation: { ...operation, payload: { ...operation.payload, prepared: use } } }
}

function decideIntent(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const actor = principal.id
  try {
    const unknown = refusedFiles(context, body)
    if (unknown.length > 0) {
      return {
        status: 409,
        error: 'a file field names a file that the server does not hold (FM-4)',
        errors: unknown,
      }
    }
    if (body.type === FILE_REDACTED) {
      return redactOperation(context, body)
    }
    if (body.type === INSTANCE_STARTED) {
      const payload = isRecord(body.payload) ? body.payload : {}
      const values = isRecord(payload.values) ? payload.values : {}
      const resolver = context.resolver(actor, values)
      const flowSlug = stringValue(payload.flow) ?? ''
      const operation = resolveIntent(
        log,
        { ...body, actor },
        resolver,
        grants,
        flowOwner(log, flowSlug) ?? actor,
        context.sources
      )
      if (operation === undefined) {
        return {
          status: 400,
          error: 'a raw instance.started@1 is refused; post the start intent (ADR 0010)',
        }
      }
      return { operation }
    }
    if (body.type === INSTANCE_SUBMITTED) {
      // The submit routes the draft (ADR 0014): the resolver reads the draft's
      // starter and values for the dynamic targets, and the flow owner gets
      // the alert of an unroutable step (I10).
      const payload = isRecord(body.payload) ? body.payload : {}
      const instanceId = stringValue(payload.instanceId)
      const instance = instanceId === undefined ? undefined : instanceOf(log, instanceId)
      // A target reads what the submit records, never a draft value it drops.
      const published =
        instance === undefined ? undefined : publishedByHash(log, instance.definitionVersion)
      const held = published === undefined ? undefined : draftValues(published.definition, instance)
      const values = {
        ...held?.data,
        ...held?.drafted,
        ...(isRecord(payload.values) ? payload.values : {}),
      }
      const resolver = context.resolver(instance?.starter, values)
      const owner = instance === undefined ? actor : (flowOwner(log, instance.flow) ?? actor)
      const operation = resolveSubmitIntent(
        log,
        { ...body, actor },
        resolver,
        grants,
        owner,
        context.sources,
        context.now(),
        awayAt(log, context.now())
      )
      if (operation === undefined) {
        return {
          status: 400,
          error: 'a raw instance.submitted@1 is refused; post the submit intent (ADR 0010)',
        }
      }
      return { operation }
    }
    if (body.type === DRAFT_EDITED) {
      const operation = resolveDraftEditIntent(log, { ...body, actor })
      if (operation === undefined) return { status: 400, error: 'a draft edit needs values' }
      return { operation }
    }
    if (body.type === STEP_COMPLETED) {
      const payload = isRecord(body.payload) ? body.payload : {}
      const instanceId = stringValue(payload.instanceId)
      const instance = instanceId === undefined ? undefined : instanceOf(log, instanceId)
      // The next step may target a person this completion names (AS-1, FM-7).
      const values = { ...instance?.values, ...(isRecord(payload.values) ? payload.values : {}) }
      const resolver = context.resolver(instance?.starter, values)
      const owner = instance === undefined ? actor : (flowOwner(log, instance.flow) ?? actor)
      const operation = resolveCompletion(
        log,
        { ...body, actor },
        resolver,
        grants,
        owner,
        context.sources,
        context.now(),
        { away: awayAt(log, context.now()), standing: standingFor(context) }
      )
      if (operation === undefined) {
        return {
          status: 400,
          error: 'a raw step.completed@1 is refused; post the completion intent (ADR 0010)',
        }
      }
      return { operation }
    }
    if (body.type === STEP_DECIDED) {
      return decisionOperation(context, body)
    }
    if (body.type === STEP_CLAIMED) {
      return claimOperation(context, body)
    }
    if (body.type === GRANT_CHANGE_TYPE) {
      return grantOperation(log, body, principal, grants)
    }
    if (body.type === TEAM_CHANGE_TYPE) {
      return teamOperation(context, body)
    }
    if (body.type === ABSENCE_CHANGE_TYPE) {
      return absenceOperation(context, body)
    }
    if (body.type === CONNECTOR_CHANGE_TYPE) {
      return connectorOperation(context, body)
    }
    if (body.type === STEP_SENT_BACK) {
      return sendBackOperation(context, body)
    }
    if (body.type === INSTANCE_WITHDRAWN) {
      return withdrawOperation(context, body)
    }
    if (body.type === INSTANCE_CANCELLED) {
      return cancelOperation(context, body)
    }
    if (body.type === INSTANCE_UNDONE) {
      return undoOperation(context, body)
    }
    if (body.type === STEP_TAKEN_OVER) {
      return takeoverOperation(context, body)
    }
    if (body.type === EVENT_UNDONE) {
      return undoActionOperation(context, body)
    }
    if (body.type === TASK_RELEASED || body.type === TASK_REASSIGNED) {
      return reassignOperation(context, body)
    }
    if (body.type === TASK_REMINDED) {
      return remindOperation(context, body)
    }
    if (body.type === COMMENT_ADDED || body.type === COMMENT_CORRECTED) {
      return commentOperation(context, body)
    }
    if (body.type === TASK_PREPARED || body.type === PREPARED_DISMISSED) {
      return preparationOperation(context, body)
    }
    return { status: 400, error: `the operation type ${String(body.type)} is not served` }
  } catch (error) {
    if (error instanceof ConnectorRefused) {
      return { status: error.status, error: error.message }
    }
    if (error instanceof CompletionRefused) {
      return { status: refusalStatus(error.message), error: error.message, errors: error.errors }
    }
    if (error instanceof SubmitRefused) {
      return { status: error.status, error: error.message, errors: error.errors }
    }
    const message = messageOf(error)
    // The start refuses a principal without instance.start by throwing (AC-1):
    // that is an authorization refusal, and answers 403 like the others.
    if (refusalStatus(message) === 403) return { status: 403, error: message }
    return { status: 400, error: message }
  }
}

/** Prepare a decision for the person of an agent, or set one aside, through the engine (AG-4). */
function preparationOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : {}
  const { part, outcome, comment, values, because, version, prepared } = payload
  const preparing = body.type === TASK_PREPARED
  // Without an agent there is nobody to name as the one who prepared it.
  if (preparing && principal.agent === undefined) {
    return { status: 403, error: 'only an agent prepares a decision; you can make it (AG-4)' }
  }
  const wrong =
    typeof body.id !== 'string' || typeof payload.instanceId !== 'string' || 'step' in payload
      ? 'it needs an id and an instance, and names no step'
      : !preparing
        ? typeof prepared === 'string'
          ? undefined
          : 'prepared is the id of a prepared decision'
        : typeof outcome !== 'string' || !Number.isInteger(version) || !Array.isArray(because)
          ? 'a prepared decision needs the version that was read, an outcome and because'
          : (comment !== undefined && typeof comment !== 'string') ||
              (part !== undefined && typeof part !== 'string') ||
              (values !== undefined && !isRecord(values))
            ? 'comment and part are texts, and values holds answers by the key of their field'
            : undefined
  if (wrong !== undefined) return { status: 400, error: wrong }
  const recorded = instanceOf(log, payload.instanceId as string)
  const definition =
    recorded === undefined
      ? undefined
      : publishedByHash(log, recorded.definitionVersion)?.definition
  if (recorded === undefined || definition === undefined) {
    return { status: 400, error: `the log holds no instance ${payload.instanceId} (DX-1)` }
  }
  const instance = actedOn(
    context,
    refreshLive(recorded, context.resolver(recorded.starter, recorded.values ?? {}), definition)
  )
  const at = context.now()
  const deps = { clock: () => at, ids: () => body.id as string }
  const result = preparing
    ? prepareDecision(
        instance,
        principal.id,
        {
          ...(part === undefined ? {} : { part: part as string }),
          outcome: outcome as string,
          ...(comment === undefined ? {} : { comment: comment as string }),
          ...(values === undefined
            ? {}
            : { values: values as Readonly<Record<string, JsonValue>> }),
          because: because as readonly unknown[],
        },
        version as number,
        { flow: instance.flow, definition, log, grants },
        deps
      )
    : dismissPrepared(instance, principal.id, prepared as string, log, deps)
  if (result.accepted) return { operation: result.operation }
  const { status, reason, errors } = result
  return { status, error: reason, ...(errors === undefined ? {} : { errors }) }
}

/** For whom the acting principal stands in at this moment, with the rights of each (AS-8). */
function standingFor(context: IntentContext): readonly StandInRight[] {
  const { log, principal } = context
  const grantsOf = context.grantsOf ?? ((id) => grantsFor(log, { id, groups: [] }))
  return standInRights(awayAt(log, context.now()), grantsOf, principal.id)
}

/** The rights of the stand-ins among some absences that run (AS-8), or those of one of them. */
export function standInRights(
  away: readonly Absence[],
  grantsOf: (person: ActorId) => readonly Grant[],
  standIn?: ActorId
): readonly StandInRight[] {
  return away
    .filter((absence) => standIn === undefined || absence.standIn === standIn)
    .map(({ standIn, person, flows }) => ({ standIn, person, flows, grants: grantsOf(person) }))
}

/**
 * The instance that an action is on, with what the actor may do there for a
 * person who is away (AS-8): read at the clock of the server, so a right that
 * ended a second ago is gone from a page that is still open.
 */
function actedOn(context: IntentContext, instance: ProjectedInstance): ProjectedInstance {
  const published = publishedByHash(context.log, instance.definitionVersion)
  return published === undefined
    ? instance
    : withStanding(instance, instance.flow, published.definition, standingFor(context))
}

/** A day of the calendar, or the word that the API and the CLI take for the present one. */
const DAY = /^(\d{4}-\d{2}-\d{2}|today)$/

/**
 * Set, change or end an absence through the engine (S21, AS-8, I14). The client
 * names days, which begin and end in the time zone of the installation. The
 * server clock says what today is.
 */
function absenceOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : {}
  const { change, flows, note } = payload
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined
  const zone = context.timeZone ?? 'UTC'
  const now = context.now()
  const today = dayOf(now, zone)
  if (
    typeof body.id !== 'string' ||
    (change !== 'set' && change !== 'changed' && change !== 'ended')
  ) {
    return { status: 400, error: "an absence is 'set', 'changed' or 'ended', with an id" }
  }
  const days = { from: payload.from, until: payload.until }
  for (const [name, value] of Object.entries(days)) {
    const day = typeof value === 'string' && DAY.test(value) ? readDay(value, now, zone) : undefined
    if (value !== undefined && day === undefined) {
      return { status: 400, error: `${name} is a day, as 2026-07-14, or today` }
    }
  }
  const first = typeof days.from === 'string' ? readDay(days.from, now, zone) : undefined
  const last = typeof days.until === 'string' ? readDay(days.until, now, zone) : undefined
  if (flows !== undefined && !isStrings(flows)) {
    return { status: 400, error: 'flows is a list of forms, or * for every one' }
  }
  if (note !== undefined && note !== null && typeof note !== 'string') {
    return { status: 400, error: 'a note is a text' }
  }
  const from = first === undefined ? undefined : startOfDay(first, zone)
  // The last day belongs to the period, so it ends when the next one begins.
  const until = last === undefined ? undefined : startOfDay(last + 1, zone)
  const person = text(payload.person) ?? principal.id
  const reason = typeof payload.reason === 'string' ? payload.reason : undefined
  const deps = { clock: () => now, ids: () => body.id as string }
  const engine: AbsenceContext = {
    log,
    grants,
    now,
    today: startOfDay(today, zone),
    longestDays: context.absenceDays ?? DEFAULT_ABSENCE_DAYS,
    knows: (id) =>
      !deprovisionedOf(log).has(id) &&
      (context.person === undefined || context.person(id) !== undefined),
    // Whoever sets it for others gives access to every form, and sees which there are.
    ...(context.knowsFlow === undefined || managesAbsences(grants)
      ? {}
      : { knowsFlow: context.knowsFlow }),
  }
  const standIn = text(payload.standIn)
  let result: AbsenceResult
  if (change === 'set') {
    if (standIn === undefined || from === undefined || until === undefined) {
      return { status: 400, error: 'an absence needs a stand-in, a first day and a last day' }
    }
    const draft = {
      standIn,
      from,
      until,
      flows: flows ?? [ALL_FLOWS],
      ...(typeof note === 'string' ? { note } : {}),
    }
    const id = text(payload.absence) ?? body.id
    result = setAbsence(id, person, draft, reason, principal.id, engine, deps)
  } else {
    const id = text(payload.absence)
    if (id === undefined) return { status: 400, error: 'name the absence' }
    const changes = {
      ...(standIn === undefined ? {} : { standIn }),
      ...(from === undefined ? {} : { from }),
      ...(until === undefined ? {} : { until }),
      ...(flows === undefined ? {} : { flows }),
      ...(note === undefined ? {} : { note: note as string | null }),
    }
    result =
      change === 'ended'
        ? endAbsence(id, reason, principal.id, engine, deps)
        : changeAbsence(id, changes, reason, principal.id, engine, deps)
  }
  return result.accepted
    ? { operation: result.operation }
    : { status: result.status, error: result.reason }
}

/** The file values of an intent that nobody uploaded (FM-4, ADR 0031). A start has no upload yet. */
function refusedFiles(context: IntentContext, body: Record<string, unknown>) {
  const payload = isRecord(body.payload) ? body.payload : {}
  const instanceId = stringValue(payload.instanceId)
  if (instanceId === undefined || !isRecord(payload.values)) return []
  const { log } = context
  const instance = instanceOf(log, instanceId)
  const definition =
    body.type === INSTANCE_STARTED
      ? publishedFlow(log, stringValue(payload.flow) ?? '')?.definition
      : instance === undefined
        ? undefined
        : publishedByHash(log, instance.definitionVersion)?.definition
  if (definition === undefined) return []
  return unknownFiles(
    definition,
    { instanceId, ...(instance?.values === undefined ? {} : { values: instance.values }) },
    payload.values,
    context.files ?? new Map()
  )
}

/** Take the content of a file away through the engine (D5, ADR 0031). */
function redactOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const payload = isRecord(body.payload) ? body.payload : {}
  const instance = instanceOf(context.log, stringValue(payload.instanceId) ?? '')
  const field = stringValue(payload.field)
  if (instance === undefined || field === undefined) {
    return { status: 400, error: 'a redaction names an instance, a field and a reason (D5)' }
  }
  const result = redactFile(
    instance,
    field,
    stringValue(payload.reason) ?? '',
    context.principal.id,
    context,
    { clock: context.now, ids: () => String(body.id) }
  )
  return result.accepted
    ? { operation: result.operation }
    : { status: result.status, error: result.reason }
}

/**
 * Add or correct a comment through the engine (VT-8, ADR 0019). The server
 * clock stamps it, so a client time neither moves a comment in the
 * conversation nor extends the time to correct it. It names no version: a
 * comment is no action on a step (I5).
 */
function commentOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : {}
  const { text, audience, about, replyTo, mentions, corrects } = payload
  const instanceId = stringValue(payload.instanceId)
  const correction = body.type === COMMENT_CORRECTED
  const wrong =
    instanceId === undefined || typeof text !== 'string' || typeof body.id !== 'string'
      ? 'a comment needs an id, an instance and a text'
      : 'outbox' in payload
        ? 'a raw comment is refused; post the comment intent'
        : correction && typeof corrects !== 'string'
          ? 'a correction names the comment it corrects'
          : audience !== undefined && audience !== 'everyone' && audience !== 'deciders'
            ? 'the audience is everyone or deciders'
            : about !== undefined && readAbout(about) === undefined
              ? 'a comment is about one field or one step'
              : replyTo !== undefined && typeof replyTo !== 'string'
                ? 'replyTo is the id of a comment'
                : mentions !== undefined && !isStrings(mentions)
                  ? 'mentions is a list of person ids'
                  : undefined
  if (wrong !== undefined) return { status: 400, error: wrong }
  const recorded = instanceOf(log, instanceId as string)
  const published =
    recorded === undefined ? undefined : publishedByHash(log, recorded.definitionVersion)
  if (recorded === undefined || published === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const at = context.now()
  const live = refreshLive(
    recorded,
    context.resolver(recorded.starter, recorded.values ?? {}),
    published.definition
  )
  // Whoever stands in on the open task reads it, writes there and can be named (AS-8).
  const grantsOf =
    context.grantsOf ??
    ((id: ActorId) => grantsFor(log, context.person?.(id) ?? { id, groups: [] }))
  const rights = standInRights(awayAt(log, at), grantsOf)
  const instance = withStanding(live, live.flow, published.definition, rights)
  const deps = { clock: () => at, ids: () => body.id as string }
  const read = { flow: instance.flow, definition: published.definition, log, grants }
  const result = correction
    ? correctComment(instance, principal.id, corrects as string, text as string, read, deps)
    : addComment(
        instance,
        principal.id,
        {
          text: text as string,
          audience: audience as 'everyone' | 'deciders' | undefined,
          about: readAbout(about),
          replyTo: replyTo as string | undefined,
          mentions: mentions as readonly string[] | undefined,
        },
        {
          ...read,
          grantsOf: (id) => {
            const person = context.person === undefined ? { id, groups: [] } : context.person(id)
            return person === undefined ? undefined : grantsFor(log, person)
          },
        },
        deps
      )
  return result.accepted
    ? { operation: result.operation }
    : { status: result.status, error: result.reason }
}

/** Whether a value is a list of strings. */
function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/**
 * Apply a claim through the engine (S09, AS-2, AS-4, I5, #222, #267). The
 * request carries the instance version it read as `expectedVersion`; the
 * engine checks it and records the claim, so the field never reaches the log.
 * The session principal is the actor, the team and group targets resolve live
 * through the request's directory, and a refusal answers 409 with the reason.
 */
function claimOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  const instanceId = stringValue(payload?.instanceId)
  const expectedVersion = payload?.expectedVersion
  if (
    instanceId === undefined ||
    typeof expectedVersion !== 'number' ||
    !Number.isInteger(expectedVersion) ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return { status: 400, error: 'a claim needs an id, a time, an instance and expectedVersion' }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  // The team and the group targets resolve live at the claim (AS-4, #267):
  // the directory of the request answers who the team holds now.
  const result = claim(
    actedOn(context, instance),
    principal.id,
    expectedVersion,
    { clock: () => body.at as number, ids: () => body.id as string },
    context.resolver(instance.starter, instance.values ?? {})
  )
  if (!result.accepted || result.operation === undefined) {
    return { status: refusalStatus(result.reason), error: result.reason ?? 'the claim was refused' }
  }
  return { operation: result.operation }
}

/**
 * Record a decision on a group step through the engine (S17, AS-7, I5). The
 * client posts the instance, the version it read, the outcome and a comment;
 * the engine answers a `step.decided@1`, or the `step.completed@1` that closes
 * the step.
 */
function decisionOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : {}
  const instanceId = stringValue(payload.instanceId)
  const outcome = stringValue(payload.outcome)
  const { version, comment, part } = payload
  if ('step' in payload) {
    return { status: 400, error: 'a raw step.decided@1 is refused; post the decision intent' }
  }
  if (
    instanceId === undefined ||
    outcome === undefined ||
    outcome === '' ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    (comment !== undefined && typeof comment !== 'string') ||
    !isPart(part) ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error: 'a decision needs an id, a time, an instance, a version and an outcome',
    }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const result = decide(
    actedOn(context, instance),
    principal.id,
    outcome,
    comment,
    version,
    {
      flow: instance.flow,
      definition: published.definition,
      grants,
      resolve: context.resolver(instance.starter, instance.values ?? {}),
      owner: flowOwner(log, instance.flow) ?? principal.id,
      away: awayAt(log, context.now()),
      log,
    },
    { clock: () => body.at as number, ids: () => body.id as string },
    part
  )
  if (!result.accepted || result.operation === undefined) {
    return {
      status: refusalStatus(result.reason),
      error: result.reason ?? 'the decision was refused',
    }
  }
  return { operation: result.operation }
}

/**
 * Apply a send back through the engine (S11, WF-3, AC-4, I5, #236). The
 * client posts the intent: the instance, the earlier step it names, the
 * required comment and the version it read. The server loads the instance,
 * passes the session principal as the actor, and lets the engine decide the
 * holder, the target step, the comment, the version and the authorization.
 * A refusal answers 409 with the engine's reason, except a blank comment,
 * which is a 400 because the engine refused the request itself (WF-3). A raw
 * resolved `step.sent-back@1` carries `from` or `revision` and is refused.
 */
function sendBackOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  if (
    payload !== undefined &&
    (payload.from !== undefined || payload.revision !== undefined || payload.outbox !== undefined)
  ) {
    return { status: 400, error: 'a raw step.sent-back@1 is refused; post the send-back intent' }
  }
  const instanceId = stringValue(payload?.instanceId)
  const to = stringValue(payload?.to)
  const comment = typeof payload?.comment === 'string' ? payload.comment : undefined
  const version = payload?.version
  const part = payload?.part
  if (
    instanceId === undefined ||
    to === undefined ||
    to === '' ||
    comment === undefined ||
    !isPart(part) ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error: 'a send back needs an id, a time, an instance, a target step, a comment and a version',
    }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const result = sendBack(
    actedOn(context, instance),
    principal.id,
    to,
    comment,
    version,
    {
      flow: instance.flow,
      definition: published.definition,
      grants,
      resolve: context.resolver(instance.starter, instance.values ?? {}),
      owner: flowOwner(log, instance.flow) ?? principal.id,
      away: awayAt(log, context.now()),
    },
    { clock: () => body.at as number, ids: () => body.id as string },
    part
  )
  if (!result.accepted || result.operation === undefined) {
    return {
      status: result.refusal === 'comment' ? 400 : 409,
      error: result.reason ?? 'the send back was refused',
    }
  }
  return { operation: result.operation }
}

/** One close intent (S13, WF-4): the instance, the reason and the version the client read. */
type CloseIntent = {
  readonly instanceId: string
  readonly reason: string
  readonly version: number
  readonly id: string
}

/**
 * Read a withdraw or cancel intent (S13, WF-4). The client posts the intent,
 * not the resolved event: a raw close carries the engine's `step`, `holder`,
 * `previousStep` or `outbox` field and is refused (A9, ADR 0010).
 */
function readCloseIntent(body: Record<string, unknown>): CloseIntent | undefined {
  const payload = isRecord(body.payload) ? body.payload : undefined
  if (payload !== undefined && hasEngineCloseField(payload)) return undefined
  const instanceId = stringValue(payload?.instanceId)
  const reason = typeof payload?.reason === 'string' ? payload.reason : undefined
  const version = payload?.version
  if (
    instanceId === undefined ||
    reason === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return undefined
  }
  return { instanceId, reason, version, id: body.id }
}

/**
 * Apply a withdrawal through the engine (S13, WF-4, AC-5, I5, #238). The
 * client posts the intent; the server loads the instance, passes the session
 * principal as the actor, and lets the engine decide the state, the previous
 * step and holder and the notification. The engine decides the close; the
 * server decides whether the view the client acted on is still current. A
 * withdrawn instance closes a task that is open now, so a stale `version` is
 * refused here before the engine runs (I5). Only the starter may withdraw
 * (AC-5), so any other actor answers 403 with the engine's reason.
 */
function withdrawOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal } = context
  const intent = readCloseIntent(body)
  if (intent === undefined) {
    return {
      status: 400,
      error: 'a withdraw needs an id, a time, an instance, a reason and a version',
    }
  }
  const instance = instanceOf(log, intent.instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${intent.instanceId} (DX-1)` }
  }
  if (intent.version !== (instance.version ?? 0)) {
    return { status: 409, error: 'the view is stale, refresh and retry' }
  }
  // The server clock stamps the close, not the client's `at`: the undo period
  // is measured from this time, so a client clock cannot extend or shorten it.
  const at = context.now()
  const result = withdraw(instance, principal.id, intent.reason, {
    clock: () => at,
    ids: () => intent.id,
  })
  if (!result.accepted || result.operation === undefined) {
    return {
      status: closeStatus(result.reason),
      error: result.reason ?? 'the withdraw was refused',
    }
  }
  return { operation: result.operation }
}

/**
 * Apply a cancellation through the engine (S13, WF-4, AC-5, AC-1, I5, #238).
 * The engine authorizes `instance.cancel` on the flow, refuses an empty reason
 * (MVP.md 5.6), closes the open task and returns the notification in the same
 * operation (I2). The server refuses a stale view before the engine runs, and
 * maps the engine's refusals to 400, 403 and 409.
 */
function cancelOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const intent = readCloseIntent(body)
  if (intent === undefined) {
    return {
      status: 400,
      error: 'a cancel needs an id, a time, an instance, a reason and a version',
    }
  }
  const instance = instanceOf(log, intent.instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${intent.instanceId} (DX-1)` }
  }
  if (intent.version !== (instance.version ?? 0)) {
    return { status: 409, error: 'the view is stale, refresh and retry' }
  }
  // The server clock stamps the close (S13, WF-5): the undo period is measured
  // from the server's time, never from a client time that could be backdated.
  const at = context.now()
  const result = cancel(
    instance,
    principal.id,
    intent.reason,
    { flow: instance.flow, grants },
    { clock: () => at, ids: () => intent.id }
  )
  if (!result.accepted || result.operation === undefined) {
    const reason = result.reason ?? 'the cancel was refused'
    return { status: cancelStatus(reason), error: reason }
  }
  return { operation: result.operation }
}

/**
 * Apply the undo of a withdrawal or a cancellation through the engine (S13,
 * WF-5, I4, #238). The client posts the instance and the version it read. The
 * flow's `undoHours` sets the period; an absent setting uses the server
 * default. The engine accepts only the closer and only within the period, and
 * appends a compensating event that restores the previous step and holder; a
 * wrong actor, a stale view or a late undo answers 409 (WF-5).
 */
function undoOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  const instanceId = stringValue(payload?.instanceId)
  const version = payload?.version
  if (
    payload === undefined ||
    hasEngineUndoField(payload) ||
    instanceId === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return { status: 400, error: 'an undo needs an id, a time, an instance and a version' }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const undoPeriod =
    (published.definition.undoHours ?? context.defaultUndoHours ?? DEFAULT_UNDO_HOURS) * HOUR_MS
  // The period is checked against the server clock, and the undo carries that
  // clock too, so a client cannot backdate `at` to undo after the flow's
  // period (S13, WF-5, I6). The client's `at` is only the envelope's time and
  // is not trusted for this decision.
  const at = context.now()
  const result = undoWithdrawOrCancel(instance, principal.id, version, undoPeriod, at, {
    clock: () => at,
    ids: () => body.id as string,
  })
  if (!result.accepted || result.operation === undefined) {
    return { status: 409, error: result.reason ?? 'the undo was refused' }
  }
  return { operation: settleUndo(result.operation, log, reopenContext(context, instance.flow)) }
}

/** Who left, and who hears that a step which an undo opens has nobody (ID-5, I10). */
function reopenContext({ log, principal }: IntentContext, flow: string): ReopenContext {
  return { gone: deprovisionedOf(log), owner: flowOwner(log, flow) ?? principal.id }
}

/**
 * Apply a takeover through the engine (S10, AS-3, WF-5, I5, I14, #242). The
 * client posts the intent: the instance, the reason and the version it read.
 * The server loads the instance and the log, reads the step's takeover setting
 * from the pinned definition, and passes the session principal as the actor,
 * the computed idle period and the server clock as `now`. The engine decides
 * the assignee, the reassign, the attribution and the notification; the
 * client's id and time are only the operation's id and time. A step that never
 * allows a takeover, a raw resolved takeover, a missing reason and a stale
 * view are refused; every engine refusal except authorization answers 409 with
 * the reason, the remaining idle time included.
 */
function takeoverOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  if (payload !== undefined && hasEngineTakeoverField(payload)) {
    return { status: 400, error: 'a raw step.taken-over@1 is refused; post the takeover intent' }
  }
  const instanceId = stringValue(payload?.instanceId)
  const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : undefined
  const version = payload?.version
  if (
    instanceId === undefined ||
    reason === undefined ||
    reason === '' ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error: 'a takeover needs an id, a time, an instance, a reason and a version',
    }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const step = published.definition.steps.find((entry) => entry.key === instance.currentStep)
  if (step === undefined) {
    return { status: 409, error: 'the instance has no current step to take over' }
  }
  const idleTimeout = takeoverIdleMs(step)
  if (idleTimeout === undefined) {
    return { status: 409, error: `step ${step.key}: the step does not allow a takeover` }
  }
  // The idle period is measured on the server clock (AS-3): the client's `at`
  // only stamps the operation, so a client time cannot shorten the wait.
  const now = context.now()
  const result = takeover(instance, principal.id, reason, now, idleTimeout, version, log, {
    clock: () => body.at as number,
    ids: () => body.id as string,
  })
  if (!result.accepted || result.operation === undefined) {
    return {
      status: takeoverStatus(result.reason),
      error: result.reason ?? 'the takeover was refused',
    }
  }
  return { operation: result.operation }
}

/**
 * Apply the undo of an action through the engine (S16, S10, WF-5, D6, I4,
 * I5, I8, #256). The client posts the instance, the seq of the event it
 * undoes, the reason and the version it read; the engine decides whether the
 * event is the latest action, whether the actor made it or owns the flow,
 * whether the flow's undo period and final step allow it, and which side
 * effects already occurred. The period is measured on the server clock, so a
 * client time cannot extend it.
 */
function undoActionOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  const instanceId = stringValue(payload?.instanceId)
  const eventId = payload?.eventId
  const reason = typeof payload?.reason === 'string' ? payload.reason : undefined
  const version = payload?.version
  if (
    instanceId === undefined ||
    typeof eventId !== 'number' ||
    !Number.isInteger(eventId) ||
    reason === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error: 'an undo needs an id, a time, an instance, an eventId, a reason and a version',
    }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const undoPeriod =
    (published.definition.undoHours ?? context.defaultUndoHours ?? DEFAULT_UNDO_HOURS) * HOUR_MS
  const result = undoAction(
    instance,
    principal.id,
    eventId,
    reason,
    version,
    {
      flow: instance.flow,
      definition: published.definition,
      log,
      grants,
      now: context.now(),
      undoPeriod,
      sent: context.sentMail,
    },
    { clock: () => body.at as number, ids: () => body.id as string }
  )
  if (!result.accepted || result.operation === undefined) {
    return { status: result.status ?? 409, error: result.reason ?? 'the undo was refused' }
  }
  return { operation: settleUndo(result.operation, log, reopenContext(context, instance.flow)) }
}

/**
 * Apply a release or a reassign through the engine (WF-5, AS-2, I5, I8,
 * #256). The client posts the instance and the version it read, a reason, and
 * for a reassign the principal that takes the task; the engine decides who
 * may release or reassign (the holder, or a flow owner with `task.reassign`),
 * refuses a stale view, and records the assignee and the task-assigned email.
 */
function reassignOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  const instanceId = stringValue(payload?.instanceId)
  const version = payload?.version
  const reason = typeof payload?.reason === 'string' ? payload.reason : undefined
  const to = stringValue(payload?.to)
  const from = stringValue(payload?.from)
  const part = payload?.part
  const reassigning = body.type === TASK_REASSIGNED
  if (
    instanceId === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0 ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number' ||
    !isPart(part) ||
    (reassigning && (to === undefined || to === '' || reason === undefined || reason.trim() === ''))
  ) {
    return {
      status: 400,
      error: reassigning
        ? 'a reassign needs an id, a time, an instance, a version, a principal and a reason'
        : 'a release needs an id, a time, an instance and a version',
    }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const deps = { clock: () => body.at as number, ids: () => body.id as string }
  const result = reassigning
    ? reassign(
        instance,
        principal.id,
        to ?? '',
        reason ?? '',
        version,
        { flow: instance.flow, grants, gone: deprovisionedOf(log) },
        deps,
        from,
        part
      )
    : release(instance, principal.id, reason, version, { flow: instance.flow, grants }, deps)
  if (!result.accepted || result.operation === undefined) {
    const why = result.reason ?? 'the request was refused'
    return { status: why.includes('task.reassign') ? 403 : 409, error: why }
  }
  return { operation: result.operation }
}

/** Whether a payload names no part of a step or one (WF-6). The engine says whether the step has it. */
function isPart(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === 'string' && value !== '')
}

/** Remind the people that a request waits for (VT-13). The server clock keeps the pause between two. */
function remindOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : {}
  const instanceId = stringValue(payload.instanceId)
  const { comment } = payload
  if (
    instanceId === undefined ||
    'people' in payload ||
    (comment !== undefined && typeof comment !== 'string') ||
    typeof body.id !== 'string'
  ) {
    return { status: 400, error: 'a reminder needs an id, a time and an instance' }
  }
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) {
    return { status: 400, error: `the log holds no instance ${instanceId} (DX-1)` }
  }
  const published = publishedByHash(log, instance.definitionVersion)
  if (published === undefined) {
    return { status: 400, error: `the log holds no published definition for ${instanceId}` }
  }
  const now = context.now()
  const resolver = context.resolver(instance.starter, instance.values ?? {})
  const live = refreshLive(instance, resolver, published.definition)
  const result = remind(
    live,
    principal.id,
    comment,
    { grants, log, now, away: awayAt(log, now) },
    { clock: () => now, ids: () => body.id as string }
  )
  return result.accepted
    ? { operation: result.operation }
    : { status: result.status, error: result.reason }
}

/** The engine fields that only a resolved takeover carries (S10, ADR 0010). */
function hasEngineTakeoverField(payload: Record<string, unknown>): boolean {
  return ['step', 'from', 'to', 'when', 'why', 'outbox'].some((key) => payload[key] !== undefined)
}

/**
 * The HTTP status of an engine refusal (MVP.md 5.6, I8, #256): 403 when the
 * engine refused the principal for what it may do (a scope it lacks, a task
 * it is not assigned to or does not hold, an instance it did not start), and
 * 409 when it refused the state the principal acted on (a stale view, a task
 * already held, a draft, a closed instance).
 */
function refusalStatus(reason: string | undefined): 403 | 409 {
  if (reason === undefined) return 409
  const authorization = [
    'requires the scope',
    'lacks ',
    'is not an assignee',
    'does not hold the step',
    'is not the starter',
    'neither holds the task nor holds',
    'did not withdraw or cancel',
    '(AC-1)',
    '(AC-4)',
    '(AC-5)',
  ]
  return authorization.some((phrase) => reason.includes(phrase)) ? 403 : 409
}

/** The HTTP status of a takeover refusal: authorization is 403, every other refusal is 409. */
function takeoverStatus(reason: string | undefined): 403 | 409 {
  return reason?.includes('is not an assignee') ? 403 : 409
}

/** The engine fields that only a resolved close carries (S13, WF-4, ADR 0010). */
function hasEngineCloseField(payload: Record<string, unknown>): boolean {
  return ['step', 'holder', 'previousStep', 'outbox'].some((key) => payload[key] !== undefined)
}

/** The engine fields that only a resolved undo carries (WF-5, ADR 0010). */
function hasEngineUndoField(payload: Record<string, unknown>): boolean {
  return ['undoOf', 'step', 'holder', 'previousStep'].some((key) => payload[key] !== undefined)
}

/** The HTTP status of a close refusal: authorization is 403, everything else 409. */
function closeStatus(reason: string | undefined): 403 | 409 {
  if (reason === undefined) return 409
  if (reason.includes('is not the starter') || reason.includes('lacks instance.cancel')) {
    return 403
  }
  return 409
}

/** The HTTP status of a cancel refusal: a missing reason is the request, not the state (MVP.md 5.6). */
function cancelStatus(reason: string): 400 | 403 | 409 {
  if (reason.includes('needs a reason')) return 400
  return closeStatus(reason)
}

/**
 * Resolve one grant change (#224, AC-2, AC-4, I14). The client names the
 * principal, the scopes and the resource; the server authorizes `org.grants`
 * on `org` or `flow.grant` on the resource, then records the grant with the
 * client's ID and time, so a retry with the same ID appends nothing (I1). A
 * member of a team or a group reaches this through the grants that apply to
 * it, because the caller already merged them. Any other configuration event is
 * refused, so the write path serves only this one kind.
 */
function grantOperation(
  log: Log,
  body: Record<string, unknown>,
  principal: ActingPrincipal,
  grants: readonly Grant[]
): IntentResult {
  const payload = isRecord(body.payload) ? body.payload : undefined
  const grantPrincipal = stringValue(payload?.principal)
  const resource = stringValue(payload?.resource)
  const scopes = payload?.scopes
  if (
    grantPrincipal === undefined ||
    resource === undefined ||
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    !scopes.every((scope) => typeof scope === 'string' && scope !== '') ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error: 'a grant needs an id, a time, a principal, scopes and a resource',
    }
  }
  const allowed =
    authorize(grants, 'org.grants', 'org') || authorize(grants, 'flow.grant', resource)
  if (!allowed) {
    return {
      status: 403,
      error: `a grant requires the scope org.grants on org or flow.grant on ${resource}`,
    }
  }
  const change = payload?.change
  if (change !== undefined && change !== 'added' && change !== 'revoked') {
    return { status: 400, error: "a grant change is 'added' or 'revoked'" }
  }
  const deps = { clock: () => body.at as number, ids: () => body.id as string }
  const grant = { principal: grantPrincipal, scopes, resource }
  // A revoke is the same attributed change in the other direction (AC-2,
  // #256): it needs the same scope, and the projection removes the named
  // scopes and nothing else.
  const reason = stringValue(payload?.reason)?.trim() || undefined
  if (change !== 'revoked') return { operation: addGrant(grant, principal.id, deps, reason) }
  const operation = revokeGrant(grant, principal.id, deps, reason)
  const gone = deprovisionedOf(log)
  const after = grantsOf([...log, { ...operation, operationId: operation.id, seq: log.length + 1 }])
  if (hasAdministrator(grantsOf(log), gone) && !hasAdministrator(after, gone)) {
    return { status: 409, error: 'at least one administrator must remain' }
  }
  return { operation }
}

/**
 * Resolve one team change (AS-6, I14, #256): a creation, a member added or a
 * member removed. The engine authorizes `org.teams` on `org` and refuses an
 * unknown team or a membership change without a member before anything is
 * appended; the operation keeps the client's id and time (I1, I6).
 */
function teamOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { log, principal, grants } = context
  const payload = isRecord(body.payload) ? body.payload : undefined
  const team = stringValue(payload?.team)
  const change = payload?.change
  const member = stringValue(payload?.member)
  if (
    team === undefined ||
    team === '' ||
    (change !== 'created' && change !== 'member-added' && change !== 'member-removed') ||
    typeof body.id !== 'string' ||
    typeof body.at !== 'number'
  ) {
    return {
      status: 400,
      error:
        "a team change needs an id, a time, a team and a change of 'created', 'member-added' or 'member-removed'",
    }
  }
  const deps = { clock: () => body.at as number, ids: () => body.id as string }
  const existing = teamsOf(log).find((candidate) => candidate.name === team)
  try {
    if (change === 'created') {
      if (existing !== undefined) return { status: 409, error: `the team ${team} already exists` }
      return { operation: createTeam(team, principal.id, deps, grants).operation }
    }
    if (existing === undefined) return { status: 409, error: `there is no team ${team}` }
    if (member === undefined || member === '') {
      return { status: 400, error: 'a membership change needs a member' }
    }
    const changed =
      change === 'member-added'
        ? addTeamMember(existing, member, principal.id, deps, grants)
        : removeTeamMember(existing, member, principal.id, deps, grants)
    return { operation: changed.operation }
  } catch (error) {
    return { status: 403, error: messageOf(error) }
  }
}

/**
 * Resolve one connector change (SE-6, I14, #84). The engine authorizes
 * `org.connectors` on `org`, refuses a definition it does not accept, and
 * records the parsed one, so a client cannot put anything else on the log.
 */
function connectorOperation(context: IntentContext, body: Record<string, unknown>): IntentResult {
  const { principal, grants } = context
  // Every visitor of a demo can be its administrator, so none of them may make
  // the server call an address (ID-7, ADR 0024).
  if (context.demo === true) {
    return {
      status: 403,
      code: 'demo-connectors',
      error: 'a demo server calls no other system, so its connectors cannot be changed',
    }
  }
  const payload = isRecord(body.payload) ? body.payload : undefined
  if (payload === undefined || typeof body.id !== 'string' || typeof body.at !== 'number') {
    return { status: 400, error: 'a connector change needs an id, a time and a connector' }
  }
  const deps = { clock: () => body.at as number, ids: () => body.id as string }
  const operation = changeConnector(
    {
      connector: payload.connector,
      change: payload.change,
      definition: payload.definition,
    },
    principal.id,
    grants,
    deps
  )
  return { operation }
}

/**
 * The grants that apply to one principal (AC-1, I8, #222): its own grants, the
 * grants of the groups the session lists, and the grants of the teams that hold
 * it. The log is the source of truth, so a rebuild reproduces the set. An agent
 * has those of its person on the forms of its key (AG-1).
 */
export function grantsFor(log: Log, principal: ActingPrincipal): readonly Grant[] {
  const held = new Set<string>([principal.id])
  for (const group of principal.groups) {
    held.add(group)
    held.add(`group:${group}`)
  }
  for (const team of teamsOf(log)) {
    if (!teamHolds(team.members, principal)) continue
    if (!namesAnIdentity(team.name)) held.add(team.name)
    held.add(`team:${team.name}`)
  }
  const own = grantsOf(log).filter((grant) => held.has(grant.principal))
  return principal.agent === undefined ? own : narrowGrants(own, principal.agent)
}

/** The teams that a principal belongs to, directly or through one of its groups (AS-6). */
export function teamsHeldBy(log: Log, principal: ActingPrincipal): readonly string[] {
  return teamsOf(log).flatMap((team) => (teamHolds(team.members, principal) ? [team.name] : []))
}

/** Whether a team's members name the principal, directly or through one of its groups (AS-6). */
function teamHolds(members: readonly string[], principal: ActingPrincipal): boolean {
  for (const member of members) {
    if (member === principal.id) return true
    const group = member.startsWith('group:') ? member.slice('group:'.length) : member
    if (principal.groups.includes(group)) return true
  }
  return false
}

/**
 * The team membership that a target resolves through (AS-4, #222): the
 * `team_members` projection, with the engine's own team projection as the
 * fallback that a store without the rows still answers. A team that neither
 * holds resolves to nobody, so the engine routes to the Unroutable queue (I10).

/**
 * What the directory answers beside the teams and the groups (ID-5, AS-1,
 * #267): whether a principal is provisioned, and the manager of a person.
 */
export type ResolverDirectory = {
  /** Whether the directory holds the principal (ID-5); absent means every principal is provisioned. */
  readonly provisioned?: (principal: string) => boolean
  /** The manager of a person, for `manager-of:starter` (AS-1); absent means nobody has one. */
  readonly managerOf?: (principal: string) => string | undefined
}

/**
 * Build the target resolver of one request (AS-1, AS-4, I10, #222, #252,
 * #267). `starter` resolves to the principal that started the instance,
 * `user` to itself, `field` to the principal in the data or the instance
 * values, `team` to the team membership, `group` to the members that the
 * Keycloak group holds now, and `manager-of:starter` to the starter's manager
 * through the directory. A missing or unknown group, a missing manager, and
 * every principal the directory no longer holds (a deprovisioned user, ID-5)
 * resolve to nobody, and the engine routes the task to the Unroutable queue
 * (I10).
 */
export function resolverFor(
  starter: string | undefined,
  data: Readonly<Record<string, unknown>>,
  teamMembers: ReadonlyMap<string, readonly string[]>,
  groupMembers: ReadonlyMap<string, readonly string[]>,
  directory: ResolverDirectory = {}
): TargetResolver {
  const provisioned = directory.provisioned ?? (() => true)
  const named = (target: Target): readonly string[] => {
    if ('user' in target) return [target.user]
    if ('starter' in target) return starter === undefined ? [] : [starter]
    if ('field' in target) {
      const value = data[target.field]
      return typeof value === 'string' && value !== '' ? [value] : []
    }
    if ('team' in target) return teamMembers.get(target.team) ?? []
    if ('group' in target) return groupMembers.get(target.group) ?? []
    if (starter === undefined || target['manager-of'] !== 'starter') return []
    const manager = directory.managerOf?.(starter)
    return manager === undefined || manager === '' ? [] : [manager]
  }
  return (target) => named(target).filter(provisioned)
}

/**
 * The group directory of one request (AS-1, I10, #252): the Keycloak groups
 * that the Admin API lists, mapped from the group id that a target names to
 * the ids of the members it holds now. The map is built once per request, like
 * `teamMembersFor`, so a re-resolution in the same request reads one snapshot.

/** A string payload value, or undefined when it is another type. */
function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** Whether a value is a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The message of an unknown error. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
