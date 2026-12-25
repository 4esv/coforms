// AC-6, A8, I4, I6, I8, I14, ADR 0030: what each change on the log did, for an
// audit.
//
// An event says what it became. An audit asks what it was before as well, and
// the log answers that too: this fold keeps the last state of each piece of
// configuration and hands every change the one before it. The details of a
// change are worked out only when somebody reads them. The functions are pure
// (I6), and the caller authorizes the read (I8).

import { ABSENCE_CHANGE_TYPE, ABSENCE_ENDED, ABSENCE_STARTED } from './absence.js'
import { AGENT_CHANGE_TYPE } from './agents.js'
import { CONNECTOR_CHANGE_TYPE } from './connector.js'
import { DEFINITION_CHANGED, type FlowDefinition } from './definition.js'
import { classifyChange } from './edit.js'
import { DEFINITION_PUBLISHED, FLOW_TITLE } from './flow.js'
import { GRANT_CHANGE_TYPE } from './grants.js'
import { SETTING_CHANGE_TYPE } from './notifications.js'
import type { Event, Log } from './operation.js'
import { TEAM_CHANGE_TYPE } from './teams.js'
import { VIEW_CHANGE_TYPE } from './views.js'
import { outcomePast } from './wording.js'

export const AUDIT_KINDS = ['requests', 'forms', 'people', 'configuration'] as const
export type AuditKind = (typeof AUDIT_KINDS)[number]

/** What an event of one type is about. */
export function auditKind(type: string): AuditKind {
  if (/^(identity|user|absence|config\.(grant|team|agent|absence))\./.test(type)) return 'people'
  if (type === DEFINITION_PUBLISHED || /^(config\.(definition|flow)|dryrun)\./.test(type)) {
    return 'forms'
  }
  return type.startsWith('config.') || type.startsWith('seed.') ? 'configuration' : 'requests'
}

const ACTIONS: Readonly<Record<string, string>> = {
  'instance.started@1': 'Started a request',
  'instance.submitted@1': 'Submitted a request',
  'instance.withdrawn@1': 'Withdrew a request',
  'instance.cancelled@1': 'Cancelled a request',
  'instance.undone@1': 'Reopened a request',
  'draft.edited@1': 'Edited a draft',
  'draft.rebound@1': 'Moved a draft to the newest version',
  'step.claimed@1': 'Claimed a step',
  'step.completed@1': 'Completed a step',
  'step.decided@1': 'Recorded a decision',
  'step.sent-back@1': 'Returned a request for changes',
  'step.taken-over@1': 'Took over a step',
  'step.decider-removed@1': 'Removed a person from a decision',
  'task.released@1': 'Released a step',
  'task.reassigned@1': 'Reassigned a request',
  'task.reminded@1': 'Sent a reminder',
  'task.prepared@1': 'Prepared a decision',
  'task.prepared-dismissed@1': 'Set a prepared decision aside',
  'event.undone@1': 'Undid an action',
  'comment.added@1': 'Commented',
  'comment.corrected@1': 'Corrected a comment',
  'connector.called@1': 'Called a connector',
  'mail.resent@1': 'Sent an email again',
  'dryrun.ran@1': 'Ran a test as another person',
  [ABSENCE_STARTED]: 'Began to stand in',
  [ABSENCE_ENDED]: 'Stopped standing in',
  'user.deprovisioned@1': 'Deactivated a person',
  'user.provisioned@1': 'Reactivated a person',
  'identity.principal.updated@1': 'Updated a profile',
  'seed.cleared@1': 'Removed the demo data',
  [DEFINITION_CHANGED]: 'Changed a form',
  [DEFINITION_PUBLISHED]: 'Published a form',
  [FLOW_TITLE]: 'Renamed a form',
}

/** The outcomes that decide nothing: somebody finished their part. */
const FINISHES: ReadonlySet<string> = new Set(['submit', 'complete', 'done'])

/**
 * What an event did, in words. A decision is its outcome, as the form calls it
 * (`outcomeLabels`): an auditor looks for who approved, and not for who
 * completed a step.
 */
export function auditAction(
  { type, payload }: Pick<Event, 'type' | 'payload'>,
  outcomeLabels?: Readonly<Record<string, string>>
): string {
  const { change, outcome } = payload
  if (type === 'step.completed@1' || type === 'step.decided@1') {
    const signed = Object.keys(Object(payload.signatures ?? {})).length > 0
    if (typeof outcome !== 'string' || (FINISHES.has(outcome) && outcomeLabels === undefined)) {
      return signed ? 'Signed' : (ACTIONS[type] ?? type)
    }
    const past = outcomePast(outcome, outcomeLabels)
    return signed ? `Signed and ${past.charAt(0).toLowerCase()}${past.slice(1)}` : past
  }
  switch (type) {
    case GRANT_CHANGE_TYPE:
      return change === 'revoked' ? 'Revoked access' : 'Granted access'
    case TEAM_CHANGE_TYPE:
      if (change === 'member-added') return 'Added a team member'
      return change === 'member-removed' ? 'Removed a team member' : 'Created a team'
    case AGENT_CHANGE_TYPE:
      return change === 'ended' ? 'Ended an agent' : 'Made a key for an agent'
    case CONNECTOR_CHANGE_TYPE:
      return change === 'removed' ? 'Removed a connector' : 'Changed a connector'
    case VIEW_CHANGE_TYPE:
      return change === 'deleted' ? 'Deleted a view' : 'Saved a view'
    case ABSENCE_CHANGE_TYPE:
      if (change === 'ended') return 'Ended an absence'
      return change === 'changed' ? 'Changed an absence' : 'Named a stand-in'
    case SETTING_CHANGE_TYPE:
      return 'Changed their notifications'
    case 'timer.fired@1':
      return payload.kind === 'escalation' ? 'Escalated an overdue step' : 'Sent a timed reminder'
  }
  if (Object.hasOwn(ACTIONS, type)) return ACTIONS[type] ?? type
  const words = type.replace(/@\d+$/, '').replace(/[.-]/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What a change of configuration did: the state on both sides, or each field that changed in a form. */
export type AuditDetail = {
  readonly before?: unknown
  readonly after?: unknown
  readonly changes?: readonly {
    readonly path: string
    readonly message: string
    readonly before?: unknown
    readonly after?: unknown
  }[]
}

/**
 * The details of every configuration change, by the position of its event (I4).
 * Each one is a function, because a page shows a few of many.
 */
export function auditDetails(log: Log): ReadonlyMap<number, () => AuditDetail> {
  const details = new Map<number, () => AuditDetail>()
  const states = new Map<string, unknown>()
  const move = (event: Event, key: string, next: unknown): void => {
    const before = states.get(key)
    if (next === undefined) states.delete(key)
    else states.set(key, next)
    details.set(event.seq, () => ({
      ...(before === undefined ? {} : { before }),
      ...(next === undefined ? {} : { after: next }),
    }))
  }
  for (const event of log) {
    const { type, payload, seq } = event
    if (type === DEFINITION_CHANGED || type === DEFINITION_PUBLISHED) {
      // A push is held against the draft before it, a publication against the last one.
      const key = `${type} ${String(payload.flow ?? payload.slug)}`
      const before = (states.get(key) as FlowDefinition | undefined) ?? EMPTY
      const after = payload.definition as FlowDefinition
      states.set(key, after)
      details.set(seq, () => ({
        changes: classifyChange(before, after).map(({ class: _, ...change }) => change),
      }))
    } else if (type === FLOW_TITLE) {
      move(event, `title ${String(payload.flow)}`, payload.title)
    } else if (type === GRANT_CHANGE_TYPE) {
      const key = `grant ${String(payload.principal)} ${String(payload.resource)}`
      const held = (states.get(key) as readonly string[] | undefined) ?? []
      const scopes = payload.scopes as readonly string[]
      const next =
        payload.change === 'revoked'
          ? held.filter((scope) => !scopes.includes(scope))
          : [...new Set([...held, ...scopes])]
      move(event, key, next)
    } else if (type === TEAM_CHANGE_TYPE) {
      const key = `team ${String(payload.team)}`
      const members = (states.get(key) as readonly string[] | undefined) ?? []
      const others = members.filter((member) => member !== payload.member)
      move(event, key, payload.change === 'member-added' ? [...others, payload.member] : others)
    } else if (type === AGENT_CHANGE_TYPE) {
      const { agent, change, reason, ...rest } = payload
      move(event, `agent ${String(agent)}`, change === 'ended' ? undefined : rest)
    } else if (type === CONNECTOR_CHANGE_TYPE) {
      // A definition names its secret and never holds it (ADR 0015).
      move(event, `connector ${String(payload.connector)}`, payload.definition)
    } else if (type === VIEW_CHANGE_TYPE) {
      const { view, change, ...rest } = payload
      move(event, `view ${String(view)}`, change === 'deleted' ? undefined : rest)
    } else if (type === ABSENCE_CHANGE_TYPE) {
      const key = `absence ${String(payload.absence)}`
      const { absence: _, change, reason: __, ...rest } = payload
      const held = states.get(key) as object | undefined
      move(event, key, change === 'ended' ? { ...held, until: payload.until } : rest)
    } else if (type === SETTING_CHANGE_TYPE) {
      const key = `setting ${event.actor} ${String(payload.setting)}`
      move(event, key, {
        ...(states.get(key) as object | undefined),
        ...(payload.choices as object),
      })
    }
  }
  return details
}

const EMPTY: FlowDefinition = { schemaVersion: 2, steps: [] }
