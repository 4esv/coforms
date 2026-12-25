// Issue #315, S19, AG-1 to AG-5, AC-1, I4, I6, I8, I14, A9, ADR 0035: agents. An
// agent acts for one person with a key of its own. It has no grants: it may do
// what its person may do now, less what the key does not allow.
//
// The two tables below are the one place that says what a key can do. What they
// do not name is refused, and tools/agent-table.test.ts fails when a route or an
// intent is missing. The functions are pure (I6); the server keeps the hash of
// each key and never puts it on the log.

import type { Grant } from './authorize.js'
import { configOperation, configType } from './config.js'
import type { ActorId, Event, Log, Operation, OperationDeps } from './operation.js'
import { HIDDEN } from './signature.js'
import { and } from './wording.js'

export const AGENT_CHANGE_TYPE = configType('agent')

/** What a key can allow (AG-1), in the order that people read it. `read` is in every key. */
export const AGENT_PERMISSIONS = ['read', 'build', 'fill', 'submit', 'prepare'] as const
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number]

/** In the forms of a key: every form of the person, also one that they get later. */
export const EVERY_FLOW = '*'

const MAX_NAME = 60
const MAX_FLOWS = 50

/** The part of an agent that decides what a request with its key may do. */
export type ActingAgent = {
  readonly id: string
  readonly name: string
  readonly may: readonly AgentPermission[]
  /** The slugs of its forms, or only `*`. */
  readonly flows: readonly string[]
  readonly expiresAt: number
}

/** One agent, as the log has it (I4). */
export type Agent = ActingAgent & {
  /** The person that it acts for (ID-4). */
  readonly person: ActorId
  readonly createdAt: number
  readonly endedAt?: number
  /** Who ended it; absent while nobody did. */
  readonly endedBy?: ActorId
}

/* ---- The tables ------------------------------------------------------------ */

/** What a key needs for a thing: one of some permissions, or it takes a person. */
type Need = readonly AgentPermission[] | 'person'

/** Every client intent (ADR 0010) with what a key needs for it. */
export const AGENT_INTENTS: Readonly<Record<string, Need>> = {
  'instance.started@1': ['fill'],
  'draft.edited@1': ['fill'],
  'instance.submitted@1': ['submit'],
  // For a request of the person, or for the people who decide with them.
  'comment.added@1': ['fill', 'prepare'],
  'task.prepared@1': ['prepare'],
  // A decision and what undoes one (AG-3).
  'step.completed@1': 'person',
  'step.decided@1': 'person',
  'step.sent-back@1': 'person',
  'event.undone@1': 'person',
  'task.prepared-dismissed@1': 'person',
  // Who has a task.
  'step.claimed@1': 'person',
  'step.taken-over@1': 'person',
  'task.released@1': 'person',
  'task.reassigned@1': 'person',
  'task.reminded@1': 'person',
  // The end of a request.
  'instance.withdrawn@1': 'person',
  'instance.cancelled@1': 'person',
  'instance.undone@1': 'person',
  // Access and settings, and what cannot be taken back.
  'config.grant.changed@1': 'person',
  'config.team.changed@1': 'person',
  'config.connector.changed@1': 'person',
  'config.absence.changed@1': 'person',
  'file.redacted@1': 'person',
  'comment.corrected@1': 'person',
}

/**
 * How a route keeps to the forms of a key (I8): its path names the form or the
 * request, it answers a list that the server narrows, or it says nothing about a
 * form. `intent` leaves both answers to the table of the intents.
 */
type Within = 'flow' | 'instance' | 'narrowed' | 'nothing' | 'intent'

export type RouteRule = { readonly needs: Need; readonly within: Within }

const read = (within: Within): RouteRule => ({ needs: ['read'], within })
const BY_PERSON: RouteRule = { needs: 'person', within: 'nothing' }

/** Every route of the API with what a key needs for it. The rest is refused. */
export const AGENT_ROUTES: Readonly<Record<string, RouteRule>> = {
  'POST /api/v1/operations': { needs: ['read'], within: 'intent' },
  'GET /api/v1/session': read('nothing'),
  'GET /api/v1/teams': read('nothing'),

  // The forms.
  'GET /api/v1/flows': read('narrowed'),
  'POST /api/v1/flows': { needs: ['build'], within: 'narrowed' },
  'GET /api/v1/flows/:slug': read('flow'),
  'GET /api/v1/flows/:slug/draft': read('flow'),
  'PUT /api/v1/flows/:slug/draft': { needs: ['build'], within: 'flow' },
  'POST /api/v1/flows/:slug/dry-run': { needs: ['build'], within: 'flow' },
  'POST /api/v1/flows/:slug/check': { needs: ['build'], within: 'flow' },
  'GET /api/v1/flows/:slug/diff': read('flow'),
  'GET /api/v1/flows/:slug/grants': read('flow'),
  'GET /api/v1/flows/:slug/board': read('flow'),
  'GET /api/v1/flows/:slug/performance': read('flow'),
  'GET /api/v1/flows/:slug/export.csv': read('flow'),
  // The names that a builder chooses from. Its person needs `flow.build` for them.
  'GET /api/v1/connectors': { needs: ['build'], within: 'nothing' },
  'PUT /api/v1/flows/:slug/title': BY_PERSON,
  'POST /api/v1/flows/:slug/publish': BY_PERSON,
  'POST /api/v1/connectors/:connector/operations/:operation/try': BY_PERSON,

  // The requests.
  'GET /api/v1/instances': read('narrowed'),
  'GET /api/v1/instances/export.csv': read('narrowed'),
  'GET /api/v1/inbox': read('narrowed'),
  'GET /api/v1/inbox/requests': read('narrowed'),
  'GET /api/v1/unroutable': read('narrowed'),
  'GET /api/v1/search': read('narrowed'),
  'GET /api/v1/notifications': read('narrowed'),
  'GET /api/v1/notifications/count': read('narrowed'),
  'GET /api/v1/reports/overview': read('narrowed'),
  'GET /api/v1/reports/overview.csv': read('narrowed'),
  'GET /api/v1/instances/:instanceId': read('instance'),
  'GET /api/v1/instances/:instanceId/pdf': read('instance'),
  'GET /api/v1/instances/:instanceId/timeline': read('instance'),
  'GET /api/v1/instances/:instanceId/comments': read('instance'),
  'GET /api/v1/instances/:instanceId/readers': read('instance'),
  'GET /api/v1/instances/:instanceId/mail': read('instance'),
  'GET /api/v1/instances/:instanceId/calls': read('instance'),
  'GET /api/v1/instances/:instanceId/files': read('instance'),
  'GET /api/v1/instances/:instanceId/files/:field': read('instance'),
  'POST /api/v1/instances/:instanceId/files/:field': { needs: ['fill'], within: 'instance' },
  'POST /api/v1/instances/:instanceId/mail/:mailId/resend': BY_PERSON,
  'POST /api/v1/instances/:instanceId/calls/:callId/retry': BY_PERSON,
  'POST /api/v1/bulk': BY_PERSON,

  // What a person has read and how they like to see it.
  'PUT /api/v1/instances/:instanceId/comments/seen': BY_PERSON,
  'POST /api/v1/notifications/read': BY_PERSON,
  'GET /api/v1/me/preferences': BY_PERSON,
  'PUT /api/v1/me/preferences': BY_PERSON,
  'GET /api/v1/views': BY_PERSON,
  'POST /api/v1/views': BY_PERSON,
  'PUT /api/v1/views/:id': BY_PERSON,
  'DELETE /api/v1/views/:id': BY_PERSON,

  // An agent reads who stands in, on its forms. To choose one is for a person (AS-8).
  'GET /api/v1/me/absences': read('narrowed'),
  'POST /api/v1/me/absences': BY_PERSON,
  'GET /api/v1/me/absences/people': BY_PERSON,
  'PATCH /api/v1/me/absences/:id': BY_PERSON,
  'DELETE /api/v1/me/absences/:id': BY_PERSON,

  // Agents, sessions and the open channel. An agent reads again instead.
  'GET /api/v1/me/agents': BY_PERSON,
  'POST /api/v1/me/agents': BY_PERSON,
  'DELETE /api/v1/me/agents/:id': BY_PERSON,
  'GET /api/v1/me/agents/:id/activity': BY_PERSON,
  'GET /api/v1/realtime/events': BY_PERSON,
  'POST /api/v1/auth/logout': BY_PERSON,
  'GET /api/v1/auth/cli': BY_PERSON,
  'GET /api/v1/auth/login': BY_PERSON,
  'GET /api/v1/auth/callback': BY_PERSON,
  'GET /api/v1/auth/options': BY_PERSON,
  'POST /api/v1/auth/demo': BY_PERSON,
  'POST /api/v1/auth/demo/key': BY_PERSON,

  // The log, and everything of an administrator.
  'GET /api/v1/log': BY_PERSON,
  'GET /api/v1/state': BY_PERSON,
  'GET /api/v1/timeline': BY_PERSON,
  'GET /api/v1/admin/absences': BY_PERSON,
  'POST /api/v1/admin/absences': BY_PERSON,
  'PATCH /api/v1/admin/absences/:id': BY_PERSON,
  'DELETE /api/v1/admin/absences/:id': BY_PERSON,
  'GET /api/v1/admin/access': BY_PERSON,
  'GET /api/v1/admin/agents': BY_PERSON,
  'DELETE /api/v1/admin/agents/:id': BY_PERSON,
  'GET /api/v1/admin/audit': BY_PERSON,
  'GET /api/v1/admin/audit.csv': BY_PERSON,
  'GET /api/v1/admin/groups': BY_PERSON,
  'GET /api/v1/admin/mail': BY_PERSON,
  'POST /api/v1/admin/mail/:mailId/resend': BY_PERSON,
  'GET /api/v1/admin/roles': BY_PERSON,
  'GET /api/v1/admin/templates': BY_PERSON,
  'GET /api/v1/admin/users': BY_PERSON,
  'POST /api/v1/admin/users': BY_PERSON,
  'GET /api/v1/admin/users/:id/deactivation': BY_PERSON,
  'POST /api/v1/admin/users/:id/deprovision': BY_PERSON,
}

/** The routes with the fewest parameters first, so `export.csv` is never the id of a request. */
const ROUTES = Object.entries(AGENT_ROUTES)
  .map(([route, rule]) => {
    const [method = '', path = ''] = route.split(' ')
    const names = [...path.matchAll(/:(\w+)/g)].map(([, name = '']) => name)
    const pattern = path.replaceAll('.', '\\.').replaceAll(/:\w+/g, '([^/]+)')
    return { method, names, pattern: new RegExp(`^${pattern}$`), rule }
  })
  .sort((a, b) => a.names.length - b.names.length)

/** The rule of one request, with the parts of its path; undefined for a route that no table names. */
export function agentRoute(
  method: string,
  path: string
): (RouteRule & { readonly params: Readonly<Record<string, string>> }) | undefined {
  for (const route of ROUTES) {
    if (route.method !== (method === 'HEAD' ? 'GET' : method)) continue
    const found = route.pattern.exec(path)
    if (found === null) continue
    const params = Object.fromEntries(route.names.map((name, at) => [name, found[at + 1] ?? '']))
    return { ...route.rule, params }
  }
  return undefined
}

/* ---- What a key may do ------------------------------------------------------- */

/** Why an agent may not do something (AG-3), as every answer says it. */
export type AgentRefusal = {
  readonly status: 403
  readonly code: 'agent-refused'
  readonly error: string
  readonly may: readonly AgentPermission[]
}

export function agentRefusal(agent: ActingAgent, why: string): AgentRefusal {
  return { status: 403, code: 'agent-refused', error: why, may: agent.may }
}

/** Why a key does not allow a thing with this need; undefined when it does. */
export function needRefusal(agent: ActingAgent, need: Need | undefined): AgentRefusal | undefined {
  const allowed = `the key of ${agent.name} may ${and(agent.may)}`
  if (need === undefined || need === 'person') {
    return agentRefusal(agent, `a person has to do this; ${allowed}`)
  }
  if (need.some((permission) => agent.may.includes(permission))) return undefined
  return agentRefusal(agent, `this needs a key that may ${need.join(' or ')}; ${allowed}`)
}

/** Why a key is not for a form; undefined when it is. It says nothing about whether the form exists (I8). */
export function flowRefusal(agent: ActingAgent, slug: string): AgentRefusal | undefined {
  return coversFlow(agent, slug)
    ? undefined
    : agentRefusal(agent, `the key of ${agent.name} is only for ${and(agent.flows)}`)
}

/** Whether a list of forms, of a key or of an absence, holds a form. */
export function coversFlow({ flows }: Pick<ActingAgent, 'flows'>, slug: string): boolean {
  return flows.includes(EVERY_FLOW) || flows.includes(slug)
}

/**
 * Some things that each name their forms, as an agent may read them (I8): only
 * the ones about a form of its key, and of those no other form.
 */
export function narrowFlows<T extends { readonly flows: readonly string[] }>(
  things: readonly T[],
  agent: Pick<ActingAgent, 'flows'> | undefined
): readonly T[] {
  if (agent === undefined || agent.flows.includes(EVERY_FLOW)) return things
  return things.flatMap((thing) => {
    if (thing.flows.includes(EVERY_FLOW)) return [thing]
    const flows = thing.flows.filter((slug) => coversFlow(agent, slug))
    return flows.length === 0 ? [] : [{ ...thing, flows }]
  })
}

/**
 * The grants of a person as an agent of theirs has them (AG-1, AC-1): only on
 * the forms of the key, and never on the organization, whose scopes no key can
 * use. A read or an intent that asks `authorize` with them cannot reach another
 * form, whatever the person holds. Narrowing them again changes nothing.
 */
export function narrowGrants(
  grants: readonly Grant[],
  agent: Pick<ActingAgent, 'flows'>
): readonly Grant[] {
  return grants.flatMap((grant) => {
    const scopes = grant.scopes.filter((scope) => !scope.startsWith('org.'))
    if (scopes.length === 0 || grant.resource === 'org') return []
    if (agent.flows.includes(EVERY_FLOW)) return [{ ...grant, scopes }]
    const [flow = '', ...step] = grant.resource.split('/')
    if (flow !== '*' && flow !== 'flow:*') {
      return coversFlow(agent, flow.replace(/^flow:/, '')) ? [{ ...grant, scopes }] : []
    }
    return agent.flows.map((slug) => ({
      ...grant,
      scopes,
      resource: [`flow:${slug}`, ...step].join('/'),
    }))
  })
}

/* ---- The agents on the log ----------------------------------------------------- */

const folds = new WeakMap<Log, ReadonlyMap<string, Agent>>()

/** Every agent of the log by its id (I4), with the ones that ended. */
export function agentsOf(log: Log): ReadonlyMap<string, Agent> {
  const known = folds.get(log)
  if (known !== undefined) return known
  const agents = new Map<string, Agent>()
  const end = (agent: Agent, { at, actor }: Event): void => {
    if (agent.endedAt !== undefined) return
    agents.set(agent.id, {
      ...agent,
      endedAt: at,
      ...(actor === undefined ? {} : { endedBy: actor }),
    })
  }
  for (const event of log) {
    const { type, payload } = event
    if (type === 'user.deprovisioned@1') {
      // The agents of a person end with the person (AG-5), whoever wrote the event.
      for (const agent of agents.values()) if (agent.person === payload.principal) end(agent, event)
    }
    if (type !== AGENT_CHANGE_TYPE || typeof payload.agent !== 'string') continue
    const id = payload.agent
    const held = agents.get(id)
    if (payload.change === 'ended') {
      if (held !== undefined) end(held, event)
      continue
    }
    agents.set(id, {
      id,
      name: String(payload.name),
      person: String(payload.person),
      may: payload.may as readonly AgentPermission[],
      flows: payload.flows as readonly string[],
      expiresAt: Number(payload.expiresAt),
      createdAt: event.at,
    })
  }
  folds.set(log, agents)
  return agents
}

export type AgentState = 'active' | 'expired' | 'ended'

export function agentState(agent: Agent, now: number): AgentState {
  if (agent.endedAt !== undefined) return 'ended'
  return agent.expiresAt <= now ? 'expired' : 'active'
}

/** The agent of a key that works now, for the person that it acts for. */
export function activeAgent(log: Log, id: string, now: number): Agent | undefined {
  const agent = agentsOf(log).get(id)
  return agent !== undefined && agentState(agent, now) === 'active' ? agent : undefined
}

/** The part that a request carries with it, without its history. */
export function actingAgent({ id, name, may, flows, expiresAt }: Agent): ActingAgent {
  return { id, name, may, flows, expiresAt }
}

/** What a person asks for when they make a key. Nothing of it is checked yet. */
export type AgentDraft = {
  readonly name: unknown
  readonly may: unknown
  readonly flows: unknown
  readonly expiresAt: unknown
}

export type AgentResult =
  | { readonly accepted: true; readonly operation: Operation }
  | {
      readonly accepted: false
      readonly status: 400 | 404 | 409
      readonly reason: string
      readonly code?: string
    }

/**
 * Make an agent for a person (AG-1, I14). `hasFlow` answers whether the person
 * has anything to do with a form, so a typing error does not become a key for
 * nothing, and the answer about a form of others is the one about no form (I8).
 */
export function makeAgent(
  log: Log,
  id: string,
  person: ActorId,
  draft: AgentDraft,
  context: {
    readonly now: number
    readonly longestMs: number
    readonly hasFlow: (slug: string) => boolean
  },
  deps: OperationDeps
): AgentResult {
  const name = typeof draft.name === 'string' ? draft.name.trim() : ''
  if (name === '' || name.length > MAX_NAME) {
    return refused(400, `an agent needs a name of 1 to ${MAX_NAME} characters`)
  }
  // It stands beside the person in every history, so it may not begin a line of its own there.
  if (HIDDEN.test(name)) return refused(400, 'the name of an agent is one line of plain characters')
  const asked = texts(draft.may)
  if (asked === undefined || !asked.every(isPermission)) {
    return refused(400, `may is a list of ${AGENT_PERMISSIONS.join(', ')}`)
  }
  const flows = [...new Set(texts(draft.flows))]
  if (flows.length === 0 || flows.length > MAX_FLOWS) {
    return refused(400, `flows names 1 to ${MAX_FLOWS} forms, or ${EVERY_FLOW} for every form`)
  }
  if (flows.includes(EVERY_FLOW) && flows.length > 1) {
    return refused(400, `${EVERY_FLOW} stands alone, because it is every form`)
  }
  const strange = flows.find((slug) => slug !== EVERY_FLOW && !context.hasFlow(slug))
  if (strange !== undefined) return refused(400, `you have no form with the slug ${strange}`)
  const { expiresAt } = draft
  if (typeof expiresAt !== 'number' || !Number.isInteger(expiresAt) || expiresAt <= context.now) {
    return refused(400, 'an agent needs an end date that is still to come')
  }
  if (expiresAt > context.now + context.longestMs) {
    const days = Math.floor(context.longestMs / DAY_MS)
    return refused(400, `an agent lasts ${days} days at most`)
  }
  const taken = [...agentsOf(log).values()].some(
    (agent) =>
      agent.person === person &&
      agent.name.toLowerCase() === name.toLowerCase() &&
      agentState(agent, context.now) === 'active'
  )
  if (taken) return refused(409, `you have an agent with the name ${name} already`, 'name-taken')
  const may = AGENT_PERMISSIONS.filter(
    (permission) => permission === 'read' || asked.includes(permission)
  )
  const payload = { agent: id, change: 'added', person, name, may, flows, expiresAt }
  return {
    accepted: true,
    operation: configOperation({ kind: 'agent', actor: person, payload }, deps),
  }
}

const DAY_MS = 24 * 3_600_000

/**
 * End an agent (AG-5, I14). The caller has checked that the actor is its person,
 * an administrator or the directory. One that ended already has nothing to end.
 */
export function endAgent(
  agent: Agent,
  actor: ActorId,
  deps: OperationDeps,
  reason?: string
): Operation {
  const { id, person, name } = agent
  const payload = {
    agent: id,
    change: 'ended',
    person,
    name,
    ...(reason === undefined ? {} : { reason }),
  }
  return configOperation({ kind: 'agent', actor, payload }, deps)
}

function isPermission(value: string): value is AgentPermission {
  return AGENT_PERMISSIONS.includes(value as AgentPermission)
}

function texts(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? (value as readonly string[])
    : undefined
}

function refused(status: 400 | 404 | 409, reason: string, code?: string): AgentResult {
  return { accepted: false, status, reason, ...(code === undefined ? {} : { code }) }
}
