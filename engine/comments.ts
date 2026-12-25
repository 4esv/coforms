// VT-8, A5, A8, I1, I4, I5, I8, ADR 0019: the conversation on a submission.
//
// A comment is an event: attributed, in the one order of the log, and never
// deleted. A correction is a second event, so the first words stay readable. A
// comment is no action on a step: it changes no version, so it never makes
// another person's decision stale (I5), and it is allowed after the end.
//
// Every read passes the rules below (I8). A comment for "the people who
// decide" is absent for the starter in the conversation, the timeline, the log,
// the message list and the realtime channel, and so is a comment about a field
// for a person whom no step shows that field (ADR 0021). `readable.ts` applies
// it to the events. The functions are pure (I6).

import { authorize, type Grant } from './authorize.js'
import { fieldsOf } from './definition.js'
import type { Instance } from './instance.js'
import type { ProjectedInstance } from './instances.js'
import {
  type ActorId,
  createOperation,
  type Event,
  eventsOfInstance,
  type Log,
  type Operation,
  type OperationDeps,
} from './operation.js'
import { createOutboxOperation, type OutboxEntry } from './outbox.js'
import { hasStoodIn, standingOf } from './standing.js'
import { mayRead, type StatusContext } from './status.js'
import { EMAIL_CONNECTOR } from './submission.js'
import { fieldReader } from './visibility.js'

/** The event type of a comment (VT-8). */
export const COMMENT_ADDED = 'comment.added@1'

/** The event type of an author's correction of their comment (A2). */
export const COMMENT_CORRECTED = 'comment.corrected@1'

/** The side effect of a mention: one email for each person (SE-1, I3). */
export const MENTION_EMAIL = 'send-mention'

/** How long an author may correct a comment, on the server clock. */
export const CORRECTION_MS = 15 * 60_000

/** The longest comment, and the most people one comment may name. */
export const MAX_COMMENT_LENGTH = 4000
export const MAX_MENTIONS = 20

/** Who reads a comment: whoever may read the submission, or only the people who decide on it. */
export type Audience = 'everyone' | 'deciders'

/** What a comment points at: one answer or one step. */
export type About = { readonly field: string } | { readonly step: string }

/** One comment, with its correction when it has one. */
export type Comment = {
  /** The id of the operation that added it (I1). */
  readonly id: string
  readonly seq: number
  readonly at: number
  readonly actor: ActorId
  /** The id of the agent that wrote it for the actor (AG-2). */
  readonly via?: string
  readonly text: string
  readonly audience: Audience
  readonly about?: About
  /** The comment it answers: always the first one of its thread. */
  readonly replyTo?: string
  /** The people it names (ID-4). */
  readonly mentions: readonly ActorId[]
  readonly correctedAt?: number
  /** What it said before the first correction (I4). */
  readonly original?: string
}

/** What a client asks to add. */
export type CommentDraft = {
  readonly text: string
  readonly audience?: Audience
  readonly about?: About
  readonly replyTo?: string
  readonly mentions?: readonly ActorId[]
}

/** What a comment needs beside the actor: the read context, and the grants of a person it names. */
export type CommentContext = StatusContext & {
  /** The grants of a person, or undefined for one the directory does not hold (ID-4, ID-5). */
  readonly grantsOf: (person: ActorId) => readonly Grant[] | undefined
}

export type CommentResult =
  | { readonly accepted: true; readonly operation: Operation }
  | { readonly accepted: false; readonly status: 400 | 403 | 409; readonly reason: string }

/** The comments of one instance in log order, each with its newest text (I4). */
export function commentsOf(log: Log, instanceId: string): readonly Comment[] {
  const comments = new Map<string, Comment>()
  for (const event of eventsOfInstance(log, instanceId)) {
    if (event.actor === undefined) continue
    const { text } = event.payload
    if (typeof text !== 'string') continue
    if (event.type === COMMENT_ADDED) {
      comments.set(event.operationId, {
        id: event.operationId,
        seq: event.seq,
        at: event.at,
        actor: event.actor,
        ...optional('via', event.via),
        text,
        audience: audienceOf(event),
        ...optional('about', readAbout(event.payload.about)),
        ...optional('replyTo', stringOf(event.payload.replyTo)),
        mentions: Array.isArray(event.payload.mentions) ? event.payload.mentions : [],
      })
    } else if (event.type === COMMENT_CORRECTED) {
      const held = comments.get(String(event.payload.corrects))
      if (held === undefined || held.actor !== event.actor) continue
      comments.set(held.id, {
        ...held,
        text,
        correctedAt: event.at,
        original: held.original ?? held.text,
      })
    }
  }
  return [...comments.values()]
}

/**
 * Whether an actor is one of the people who decide (VT-8, I8): an assignee of a
 * step, a person who stands in for one (AS-8), a holder of an outcome scope on
 * one (AC-4), the flow owner, or an administrator. The starter never is, whatever they hold, and the request form
 * makes nobody one. The caller has checked `mayRead`.
 */
export function decides(actor: ActorId, instance: Instance, context: StatusContext): boolean {
  if (actor === instance.starter) return false
  const steps = context.definition.steps.slice(1)
  return (
    instance.assignees.some(
      (assignee) =>
        steps.some((step) => step.key === assignee.step) && assignee.members.includes(actor)
    ) ||
    standingOf(instance, actor) !== undefined ||
    hasStoodIn(instance, actor) ||
    steps.some((step) =>
      (step.outcomes ?? []).some((outcome) =>
        authorize(
          context.grants,
          `step.outcome:${outcome}`,
          `flow:${context.flow}/step:${step.key}`
        )
      )
    ) ||
    authorize(context.grants, 'task.reassign', `flow:${context.flow}`) ||
    authorize(context.grants, 'org.grants', 'org')
  )
}

/** The comments that one actor may read (VT-8, I8); none when the instance is not readable. */
export function visibleComments(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext
): readonly Comment[] {
  if (!mayRead(actor, instance, context)) return []
  return readableOf(actor, commentsOf(context.log, instance.instanceId), instance, context)
}

/**
 * The comments of one instance that a reader of it may read (I8): not the ones
 * for the people who decide, unless they are one, and not a thread about a
 * field that no step shows them (ADR 0021). An author reads their own.
 */
export function readableOf(
  actor: ActorId,
  comments: readonly Comment[],
  instance: Instance,
  context: StatusContext
): readonly Comment[] {
  const inside = decides(actor, instance, context)
  const reads = fieldReader(actor, instance, context)
  const threads = new Map(comments.map((comment) => [comment.id, comment]))
  const pointsAtHidden = (comment: Comment | undefined): boolean =>
    comment?.about !== undefined && 'field' in comment.about && !reads(comment.about.field)
  return comments.filter(
    (comment) =>
      comment.actor === actor ||
      ((comment.audience === 'everyone' || inside) &&
        !pointsAtHidden(comment) &&
        !pointsAtHidden(threads.get(comment.replyTo ?? '')))
  )
}

/** Whether an event is for the people who decide only (I8). */
export function isRestricted(event: Pick<Event, 'payload'>): boolean {
  return event.payload.audience === 'deciders'
}

/**
 * Add a comment (VT-8). The actor may read the submission; a person it names
 * may read the comment, or the engine refuses it and says why, so a mention
 * never leaks and never reaches nobody. A reply joins the first comment of its
 * thread and keeps a restricted thread restricted.
 */
export function addComment(
  instance: ProjectedInstance,
  actor: ActorId,
  draft: CommentDraft,
  context: CommentContext,
  deps: OperationDeps
): CommentResult {
  if (!mayRead(actor, instance, context)) {
    return refused(403, `${actor} may not read this submission, so they cannot comment on it`)
  }
  const text = draft.text.trim()
  const wrong = textError(text)
  if (wrong !== undefined) return refused(400, wrong)
  const shown = draft.replyTo === undefined ? [] : visibleComments(actor, instance, context)
  const answered = shown.find((entry) => entry.id === draft.replyTo)
  if (draft.replyTo !== undefined && answered === undefined) {
    return refused(400, 'the submission has no comment to answer with that id')
  }
  const audience = draft.audience ?? answered?.audience ?? 'everyone'
  if (answered?.audience === 'deciders' && audience === 'everyone') {
    return refused(400, 'an answer to a comment for the people who decide stays with them')
  }
  if (audience === 'deciders' && !decides(actor, instance, context)) {
    return refused(403, 'only a person who decides on this submission may write to the others')
  }
  const first = shown.find((entry) => entry.id === answered?.replyTo) ?? answered
  const about = [draft.about, first?.about].filter((entry) => entry !== undefined)
  if (draft.about !== undefined && !exists(actor, draft.about, instance, context)) {
    return refused(400, 'the form has no such field or step to comment on')
  }
  const mentions = [...new Set(draft.mentions ?? [])].filter((person) => person !== actor)
  if (mentions.length > MAX_MENTIONS) {
    return refused(400, `a comment may name at most ${MAX_MENTIONS} people`)
  }
  for (const person of mentions) {
    const reason = mentionRefusal(person, instance, audience, about, context)
    if (reason !== undefined) return refused(400, reason)
  }
  const id = deps.ids()
  const restricted = audience === 'deciders' ? { audience } : {}
  const change = {
    instanceId: instance.instanceId,
    text,
    ...restricted,
    ...optional('about', draft.about),
    ...optional('replyTo', answered === undefined ? undefined : (answered.replyTo ?? answered.id)),
    ...(mentions.length === 0 ? {} : { mentions }),
  }
  const outbox = mentions.map(
    (to): OutboxEntry => ({
      operation: MENTION_EMAIL,
      target: EMAIL_CONNECTOR,
      payload: {
        to,
        instance: instance.instanceId,
        ...optional('step', instance.currentStep),
        rule: `mention:${to}`,
        occurrence: id,
        actor,
        comment: text,
        ...restricted,
      },
    })
  )
  const once = { clock: deps.clock, ids: () => id }
  return {
    accepted: true,
    operation:
      outbox.length === 0
        ? createOperation(COMMENT_ADDED, change, once, actor)
        : createOutboxOperation(COMMENT_ADDED, change, outbox, once, actor),
  }
}

/** Correct the text of the actor's own comment, for a while (A2, I4). It names nobody new. */
export function correctComment(
  instance: ProjectedInstance,
  actor: ActorId,
  commentId: string,
  words: string,
  context: StatusContext,
  deps: OperationDeps
): CommentResult {
  const comment = visibleComments(actor, instance, context).find((entry) => entry.id === commentId)
  if (comment === undefined) return refused(400, 'the submission has no comment with that id')
  if (comment.actor !== actor) return refused(403, 'only its author may correct a comment')
  const text = words.trim()
  const wrong = textError(text)
  if (wrong !== undefined) return refused(400, wrong)
  if (text === comment.text) return refused(400, 'the comment says that already')
  if (deps.clock() > comment.at + CORRECTION_MS) {
    return refused(409, 'the time to correct this comment has passed; write a new one')
  }
  return {
    accepted: true,
    operation: createOperation(
      COMMENT_CORRECTED,
      {
        instanceId: instance.instanceId,
        corrects: commentId,
        text,
        ...(comment.audience === 'deciders' ? { audience: comment.audience } : {}),
      },
      deps,
      actor
    ),
  }
}

/**
 * How many comments are new to a reader (VT-8, A4): the ones of others after
 * the last one they saw and after their own last comment. Only a person who
 * takes part has any: the starter, an assignee, an author, or one that a
 * comment names. A reader of the whole flow is not told of every conversation.
 */
export function unseenComments(
  actor: ActorId,
  instance: Instance,
  visible: readonly Comment[],
  seen: number
): number {
  const own = visible.findLast((comment) => comment.actor === actor)?.seq
  const takesPart =
    actor === instance.starter ||
    own !== undefined ||
    instance.assignees.some((assignee) => assignee.members.includes(actor)) ||
    visible.some((comment) => comment.mentions.includes(actor))
  if (!takesPart) return 0
  const since = Math.max(seen, own ?? 0)
  return visible.filter((comment) => comment.actor !== actor && comment.seq > since).length
}

/** Why a comment may not name a person (I8), or undefined when it may. */
function mentionRefusal(
  person: ActorId,
  instance: ProjectedInstance,
  audience: Audience,
  about: readonly About[],
  context: CommentContext
): string | undefined {
  const grants = context.grantsOf(person)
  const reader = { ...context, grants: grants ?? [] }
  if (grants === undefined || !mayRead(person, instance, reader)) {
    return `${person} may not read this submission, so a comment cannot name them`
  }
  if (audience === 'deciders' && !decides(person, instance, reader)) {
    return `${person} does not decide on this submission, so a comment for the people who decide cannot name them`
  }
  if (!about.every((place) => exists(person, place, instance, reader))) {
    return `${person} does not see that field, so a comment about it cannot name them`
  }
  return undefined
}

function textError(text: string): string | undefined {
  if (text === '') return 'a comment needs some text'
  if (text.length > MAX_COMMENT_LENGTH) {
    return `a comment has at most ${MAX_COMMENT_LENGTH} characters`
  }
  return undefined
}

/** Whether the form, as an actor has it, holds the field or the step that a comment points at (I8). */
function exists(actor: ActorId, about: About, instance: Instance, context: StatusContext): boolean {
  const { steps } = context.definition
  return 'step' in about
    ? steps.some((step) => step.key === about.step)
    : steps.some((step) => fieldsOf(step).some((field) => field.key === about.field)) &&
        fieldReader(actor, instance, context)(about.field)
}

function audienceOf(event: Event): Audience {
  return isRestricted(event) ? 'deciders' : 'everyone'
}

/** Read an `about` of a payload or an intent; undefined when it names neither one. */
export function readAbout(value: unknown): About | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { field, step } = value as Record<string, unknown>
  if (typeof field === 'string' && step === undefined) return { field }
  if (typeof step === 'string' && field === undefined) return { step }
  return undefined
}

function refused(status: 400 | 403 | 409, reason: string): CommentResult {
  return { accepted: false, status, reason }
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** One optional property: absent, never undefined. */
function optional<K extends string, V>(key: K, value: V | undefined): { readonly [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { readonly [P in K]?: V }
}
