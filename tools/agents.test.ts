import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import {
  AGENT_INTENTS,
  type Agent,
  type AgentPermission,
  activeAgent,
  agentState,
  agentsOf,
  endAgent,
  makeAgent,
  narrowGrants,
} from '../engine/agents.js'
import { apply, type State } from '../engine/apply.js'
import { authorize, type Grant } from '../engine/authorize.js'
import { type FlowDefinition, parse, serialize } from '../engine/definition.js'
import { contentHash } from '../engine/instance.js'
import { instanceOf, readInstance } from '../engine/instances.js'
import { readableEvents } from '../engine/readable.js'
import { timeline } from '../engine/timeline.js'
import { INTENT_TYPES, type IntentResult, resolveClientOperation } from '../server/intents.js'
import {
  ANA,
  DANA,
  definitionV1,
  directory,
  exampleTeamState,
  FLOW,
  grantsOfPerson,
  INSTANCE_ID,
  JORDAN,
  LEE,
  OKAFOR,
  REGISTRAR_STEP,
  SAM,
  SLUG,
  samValues,
  seedApproved,
  seedClaimed,
  seedSubmitted,
  stepResource,
} from '../stories/example-flow.js'

// Issue #315, S19, AG-1 to AG-4, ADR 0035: what an agent may do, on Sam's
// request that waits at the registrar step. The step shows what he asked for,
// and it has an answer of its own.

const definition: FlowDefinition = parse(
  serialize({
    ...definitionV1,
    steps: definitionV1.steps.map((step) =>
      step.key === REGISTRAR_STEP
        ? {
            ...step,
            fields: [
              { key: 'summary', control: 'text' as const },
              { key: 'overload_credits', control: 'number' as const },
              { key: 'term', control: 'text' as const },
            ],
            editable: ['term'],
          }
        : step
    ),
  })
)
const flow = {
  slug: SLUG,
  versions: [{ version: 1, contentHash: contentHash(definition), definition }],
}
const values = samValues(2)
const on = { flow, definition }
const waiting = seedApproved(seedSubmitted(exampleTeamState(definition), values, on), values, on)

const ALL: readonly AgentPermission[] = ['read', 'build', 'fill', 'submit', 'prepare']
const helper: Agent = {
  id: 'agent-1',
  name: 'Desk helper',
  person: LEE,
  may: ALL,
  flows: ['*'],
  expiresAt: 1000,
  createdAt: 0,
}

let operations = 0
/** Post one intent as a person, through an agent when there is one. */
function post(
  state: State,
  type: string,
  payload: Record<string, unknown>,
  { as = LEE, agent, more = [] }: { as?: string; agent?: Partial<Agent>; more?: Grant[] } = {}
): IntentResult {
  operations += 1
  return resolveClientOperation(
    {
      log: state.log,
      principal: {
        id: as,
        groups: as === SAM ? ['All-Students'] : [],
        ...(agent === undefined ? {} : { agent: { ...helper, ...agent } }),
      },
      grants: [...grantsOfPerson(as), ...more],
      resolver: () => directory(values),
      now: () => 10,
    },
    { id: `op-${operations}`, at: 10, type, payload: { instanceId: INSTANCE_ID, ...payload } }
  )
}

function landed(state: State, result: IntentResult): State {
  if (!('operation' in result)) throw new Error(result.error)
  return apply(result.operation, state)
}

/** The agents of a state: Lee's helper stands on the log as a person made it. */
const made = (state: State, agent: Partial<Agent> = {}): State => {
  const { id, person, name, may, flows, expiresAt } = { ...helper, ...agent }
  const payload = { agent: id, change: 'added', person, name, may, flows, expiresAt }
  return apply(
    { id: `make-${id}`, type: 'config.agent.changed@1', at: 1, actor: person, payload },
    state
  )
}

const because = [{ field: 'overload_credits' }, { text: 'Two credits are within the limit.' }]
const proposal = {
  version: 3,
  outcome: 'approve',
  comment: 'Within the limit of the program',
  values: { term: 'Spring' },
  because,
}
const prepared = landed(
  made(waiting),
  post(made(waiting), 'task.prepared@1', proposal, { agent: {} })
)
const preparedId = prepared.log.at(-1)?.operationId ?? ''

function view(state: State, actor = LEE) {
  const instance = instanceOf(state.log, INSTANCE_ID)
  if (instance === undefined) throw new Error('the log holds no instance')
  const context = { flow: SLUG, definition, log: state.log, grants: grantsOfPerson(actor) }
  return readInstance(actor, instance, context)
}

const refusedToKey = { status: 403, code: 'agent-refused' }

/* ---- What a key can do ------------------------------------------------------ */

test('#315 AG-2 an event keeps the agent through which its actor did it', () => {
  expect(prepared.log.at(-1)).toMatchObject({ actor: LEE, via: 'agent-1' })
  expect(timeline(prepared.log).at(-1)).toMatchObject({ actor: LEE, via: 'agent-1' })
})

test('#315 AG-3 no key decides, whatever it allows', () => {
  const held = seedClaimed(waiting, LEE)
  const decision = { version: 4, outcome: 'approve', values: { term: 'Spring' } }
  expect(post(held, 'step.completed@1', decision)).toHaveProperty('operation')
  const refused = post(held, 'step.completed@1', decision, { agent: {} })
  expect(refused).toMatchObject({ ...refusedToKey, may: ALL })
  expect(refused).toHaveProperty('error', expect.stringMatching(/^a person has to do this/))
  for (const type of [
    'step.decided@1',
    'step.sent-back@1',
    'event.undone@1',
    'step.taken-over@1',
    'step.claimed@1',
    'config.grant.changed@1',
    'config.definition.published@1',
    'an.unknown@1',
  ]) {
    expect(post(held, type, {}, { agent: {} }), type).toMatchObject(refusedToKey)
  }
})

test('#315 AG-1 a key without a permission is refused, and the answer names what it may do', () => {
  const refused = post(waiting, 'task.prepared@1', proposal, { agent: { may: ['read', 'fill'] } })
  expect(refused).toEqual({
    ...refusedToKey,
    may: ['read', 'fill'],
    error: 'this needs a key that may prepare; the key of Desk helper may read and fill',
  })
})

test('#315 I8 a request of another form is unknown to a key', () => {
  const agent = { flows: ['travel'] }
  const missing = post(waiting, 'task.prepared@1', { ...proposal, instanceId: 'none' }, { agent })
  const other = post(waiting, 'task.prepared@1', proposal, { agent })
  expect(other).toMatchObject({ status: 400, error: expect.stringContaining('holds no instance') })
  expect(missing).toMatchObject({
    status: 400,
    error: expect.stringContaining('holds no instance'),
  })
  const start = { flow: SLUG, instanceId: 'new', values: {} }
  expect(post(waiting, 'instance.started@1', start, { as: SAM, agent })).toMatchObject({
    ...refusedToKey,
    error: 'the key of Desk helper is only for travel',
  })
})

test('#315 AG-1 an agent fills in for its person, with their grants of now', () => {
  const agent = { may: ['read', 'fill'] as const, person: SAM }
  const start = { flow: SLUG, instanceId: 'new', values: {} }
  const started = post(waiting, 'instance.started@1', start, { as: SAM, agent })
  expect(started).toMatchObject({ operation: { actor: SAM, via: 'agent-1' } })
  // Jordan may not start this form, so neither may an agent of Jordan.
  const refused = post(waiting, 'instance.started@1', start, { as: JORDAN, agent })
  expect(refused).toMatchObject({ status: 403 })
  expect(refused).not.toHaveProperty('code')
  const state = landed(waiting, started)
  const edit = { instanceId: 'new', values: { summary: 'Two credits' } }
  expect(post(state, 'draft.edited@1', edit, { as: SAM, agent })).toHaveProperty('operation')
  const submit = { instanceId: 'new', version: 0, values: {} }
  expect(post(state, 'instance.submitted@1', submit, { as: SAM, agent })).toMatchObject(
    refusedToKey
  )
})

test('#315 AG-1 an agent comments for its person, or to the people who decide', () => {
  const text = { text: 'The advisor confirmed it by phone.' }
  const inside = { ...text, audience: 'deciders' }
  const fills = { may: ['read', 'fill'] as const }
  const prepares = { may: ['read', 'prepare'] as const }
  const add = (payload: object, as: string, agent: Partial<Agent>) =>
    post(waiting, 'comment.added@1', payload as Record<string, unknown>, { as, agent })
  expect(add(text, SAM, fills)).toHaveProperty('operation')
  expect(add(text, LEE, fills)).toMatchObject(refusedToKey)
  expect(add(inside, LEE, prepares)).toHaveProperty('operation')
  expect(add(text, LEE, prepares)).toMatchObject(refusedToKey)
})

test('#315 AC-1 the grants of an agent are on its forms alone, and never on the organization', () => {
  const grants = [
    { principal: DANA, scopes: ['org.grants', 'org.teams'], resource: 'org' },
    { principal: DANA, scopes: ['org.grants', 'flow.build'], resource: '*' },
    { principal: DANA, scopes: ['flow.read'], resource: 'flow:travel' },
    { principal: DANA, scopes: ['step.outcome:approve'], resource: 'flow:*/step:review' },
  ]
  const one = narrowGrants(grants, { flows: [SLUG] })
  expect(authorize(one, 'flow.build', FLOW)).toBe(true)
  expect(authorize(one, 'flow.build', 'flow:travel')).toBe(false)
  expect(authorize(one, 'flow.read', 'flow:travel')).toBe(false)
  expect(authorize(one, 'step.outcome:approve', stepResource('review'))).toBe(true)
  expect(narrowGrants(one, { flows: [SLUG] })).toEqual(one)
  for (const flows of [[SLUG], ['*']]) {
    expect(authorize(narrowGrants(grants, { flows }), 'org.grants', 'org')).toBe(false)
  }
  expect(authorize(narrowGrants(grants, { flows: ['*'] }), 'flow.read', 'flow:travel')).toBe(true)
})

/* ---- The key ------------------------------------------------------------------ */

const context = { now: 10, longestMs: 365 * 86_400_000, hasFlow: (slug: string) => slug === SLUG }
const draft = { name: ' Desk helper ', may: ['prepare'], flows: [SLUG], expiresAt: 1000 }
const make = (over: Record<string, unknown> = {}, state = waiting) =>
  makeAgent(state.log, 'agent-2', LEE, { ...draft, ...over }, context, {
    clock: () => 10,
    ids: () => 'make',
  })

test('#315 AG-1 a key has a name, permissions, forms that its person has, and an end', () => {
  const result = make()
  if (!result.accepted) throw new Error(result.reason)
  expect(result.operation).toMatchObject({
    type: 'config.agent.changed@1',
    actor: LEE,
    payload: { name: 'Desk helper', may: ['read', 'prepare'], flows: [SLUG], person: LEE },
  })
  for (const [over, reason] of [
    [{ name: ' ' }, 'name'],
    [{ name: 'Helper\nApproved by Diane' }, 'one line'],
    [{ name: 'Helper \u202eenaiD' }, 'one line'],
    [{ name: '\u200b' }, 'one line'],
    [{ may: ['approve'] }, 'may is a list'],
    [{ flows: [] }, '1 to 50'],
    [{ flows: ['*', SLUG] }, 'stands alone'],
    [{ flows: ['travel'] }, 'you have no form with the slug travel'],
    [{ expiresAt: 9 }, 'still to come'],
    [{ expiresAt: undefined }, 'still to come'],
    [{ expiresAt: 366 * 86_400_000 }, '365 days at most'],
  ] as const) {
    expect(make(over)).toMatchObject({ status: 400, reason: expect.stringContaining(reason) })
  }
  expect(make({ name: 'desk HELPER' }, made(waiting))).toMatchObject({
    status: 409,
    code: 'name-taken',
  })
})

test('#315 AG-5 an agent ends at its date, by a person, or with its person', () => {
  const state = made(waiting)
  expect(activeAgent(state.log, 'agent-1', 999)?.name).toBe('Desk helper')
  expect(activeAgent(state.log, 'agent-1', 1000)).toBeUndefined()
  const agent = agentsOf(state.log).get('agent-1') as Agent
  const ended = apply(endAgent(agent, DANA, { clock: () => 5, ids: () => 'end' }), state)
  expect(agentsOf(ended.log).get('agent-1')).toMatchObject({ endedAt: 5, endedBy: DANA })
  expect(make({}, ended).accepted, 'the name is free again').toBe(true)
  const gone = { id: 'gone', type: 'user.deprovisioned@1', at: 7, payload: { principal: LEE } }
  const left = agentsOf(apply(gone, state).log).get('agent-1') as Agent
  expect(agentState(left, 8)).toBe('ended')
})

/* ---- A prepared decision --------------------------------------------------------- */

test('#315 AG-4 preparing changes nothing of the task', () => {
  const { prepared: _prepared, ...after } = view(prepared) ?? {}
  expect(after).toEqual(view(waiting))
})

test('#315 AG-4 the person reads what was prepared, by whom and why', () => {
  expect(view(prepared)?.prepared).toEqual([
    {
      id: preparedId,
      agent: { id: 'agent-1', name: 'Desk helper' },
      forPerson: LEE,
      outcome: 'approve',
      comment: 'Within the limit of the program',
      values: { term: 'Spring' },
      because,
      at: 10,
      outdated: false,
    },
  ])
})

test('#315 I8 only the people who can take the task learn of it', () => {
  expect(view(prepared, ANA)?.prepared).toHaveLength(1)
  for (const other of [SAM, OKAFOR]) {
    expect(view(prepared, other)?.prepared, other).toBeUndefined()
    const shown = readableEvents(prepared.log, other, prepared.log, grantsOfPerson(other))
    expect(
      shown.some((event) => event.type === 'task.prepared@1'),
      other
    ).toBe(false)
  }
  // An administrator sees that it happened, and not what it says.
  const audited = readableEvents(prepared.log, DANA, prepared.log, grantsOfPerson(DANA))
  expect(audited.find((event) => event.type === 'task.prepared@1')).toMatchObject({
    via: 'agent-1',
    payload: { instanceId: INSTANCE_ID, step: REGISTRAR_STEP },
  })
  expect(JSON.stringify(audited.at(-1))).not.toContain('limit')
})

test('#315 AG-4 its words are no note of a decision', () => {
  expect(view(prepared, SAM)?.notes).toEqual(view(waiting, SAM)?.notes)
  expect(view(prepared)?.notes).toEqual(view(waiting)?.notes)
})

test('#315 AG-4 I16 its outcome is no outcome of a history entry, for whoever words it', () => {
  const entry = timeline(prepared.log).at(-1)
  expect(entry).toMatchObject({ type: 'task.prepared@1', actor: LEE, via: 'agent-1' })
  expect(entry).not.toHaveProperty('outcome')
})

test('#315 AG-4 the person must be able to take the task and to choose the outcome', () => {
  const agent = {}
  const tries = (over: object, state = waiting, as = LEE) =>
    post(state, 'task.prepared@1', { ...proposal, ...over }, { as, agent })
  expect(tries({ version: 2 })).toMatchObject({ status: 409 })
  expect(tries({}, seedClaimed(waiting, ANA))).toMatchObject({ status: 409 })
  expect(tries({ version: 4 }, seedClaimed(waiting, LEE))).toHaveProperty('operation')
  expect(tries({}, waiting, OKAFOR)).toMatchObject({ status: 403 })
  expect(tries({}, waiting, JORDAN)).toMatchObject({ status: 403 })
  expect(tries({ outcome: 'postpone' })).toMatchObject({ status: 400 })
  expect(tries({ because: [] })).toMatchObject({ status: 400 })
  expect(tries({ because: [{ field: 'advisor' }] })).toMatchObject({
    status: 400,
    error: 'the request shows no answer with the key advisor',
  })
  expect(tries({ because: [{ field: 'summary', text: 'both' }] })).toMatchObject({ status: 400 })
  expect(tries({ values: { summary: 'mine' } })).toMatchObject({ status: 409 })
  expect(tries({ values: { term: 7 } })).toMatchObject({
    status: 409,
    errors: [{ path: 'term', message: 'must be text' }],
  })
  expect(tries({ part: 'finance' })).toMatchObject({ status: 400 })
  // A person decides and has no need to prepare.
  expect(post(waiting, 'task.prepared@1', proposal)).toMatchObject({ status: 403 })
})

test('#315 AG-4 the newest one of an agent takes the place of the one before', () => {
  const agent = {}
  const again = { ...proposal, outcome: 'reject', comment: 'Too late' }
  const state = landed(prepared, post(prepared, 'task.prepared@1', again, { agent }))
  expect(view(state)?.prepared?.map((one) => one.outcome)).toEqual(['reject'])
  const second = { id: 'agent-9', name: 'Other' }
  const both = landed(state, post(state, 'task.prepared@1', proposal, { agent: second }))
  expect(view(both)?.prepared?.map((one) => one.outcome)).toEqual(['approve', 'reject'])
})

test('#315 AG-4 an answer that changed since makes it out of date, and it says which one', () => {
  const change = { instanceId: INSTANCE_ID, values: { overload_credits: 5 } }
  const edit = { id: 'edit', type: 'draft.edited@1', at: 20, actor: SAM, payload: change }
  expect(view(apply(edit, prepared))?.prepared).toMatchObject([
    { id: preparedId, outdated: true, changedFields: ['overload_credits'] },
  ])
})

test('#315 AG-4 only its person sets it aside, and no agent does', () => {
  const type = 'task.prepared-dismissed@1'
  const payload = { prepared: preparedId }
  expect(post(prepared, type, payload, { agent: {} })).toMatchObject(refusedToKey)
  expect(post(prepared, type, payload, { as: ANA })).toMatchObject({ status: 403 })
  expect(post(prepared, type, payload, { as: SAM })).toMatchObject({ status: 409 })
  const state = landed(prepared, post(prepared, type, payload))
  expect(view(state)?.prepared).toBeUndefined()
  expect(post(state, type, payload)).toMatchObject({ status: 409 })
})

test('#315 AG-4 the decision records what was prepared and whether the person changed it', () => {
  const held = seedClaimed(prepared, LEE)
  const decide = (over: object) =>
    post(held, 'step.completed@1', {
      version: 4,
      outcome: 'approve',
      comment: proposal.comment,
      values: { term: 'Spring' },
      prepared: { id: preparedId, changed: false },
      ...over,
    })
  const useOf = (result: IntentResult) =>
    'operation' in result ? result.operation.payload.prepared : result
  expect(useOf(decide({}))).toEqual({ id: preparedId, changed: false })
  for (const over of [
    { outcome: 'reject' },
    { comment: 'Fine' },
    { comment: undefined },
    { values: { term: 'Fall' } },
  ]) {
    expect(useOf(decide(over)), JSON.stringify(over)).toEqual({ id: preparedId, changed: true })
  }
  expect(decide({ prepared: { id: 'none' } })).toMatchObject({ status: 400 })
  expect(useOf(decide({ prepared: undefined }))).toBeUndefined()
  const decided = landed(held, decide({}))
  expect(timeline(decided.log).at(-1)).toMatchObject({
    actor: LEE,
    prepared: { id: preparedId, changed: false },
  })
  expect(timeline(decided.log).at(-1)).not.toHaveProperty('via')
})

test('#315 AG-4 A9 what the person answered with a return is no preparation of the next decision', () => {
  const step = (state: State, type: string, payload: object, as = LEE) => {
    const version = instanceOf(state.log, INSTANCE_ID)?.version
    const read = type === 'step.claimed@1' ? { expectedVersion: version } : { version }
    const returns = { principal: LEE, scopes: ['step.outcome:send_back'], resource: `flow:${SLUG}` }
    return post(state, type, { ...read, ...payload }, { as, more: [returns] })
  }
  const decision = { outcome: 'approve', values: {}, prepared: { id: preparedId } }
  let state = landed(prepared, step(prepared, 'step.claimed@1', {}))
  expect(step(state, 'step.completed@1', decision)).toHaveProperty('operation')
  state = landed(state, step(state, 'step.sent-back@1', { to: 'request', comment: 'Which term?' }))
  state = landed(state, step(state, 'instance.submitted@1', { values }, SAM))
  state = landed(state, step(state, 'step.claimed@1', {}, OKAFOR))
  state = landed(state, step(state, 'step.completed@1', { outcome: 'approve', values: {} }, OKAFOR))
  state = landed(state, step(state, 'step.claimed@1', {}))
  expect(view(state)?.prepared).toBeUndefined()
  // The history would say that the agent prepared this decision, and the person changed nothing.
  expect(step(state, 'step.completed@1', decision)).toMatchObject({ status: 400 })
  expect(step(state, 'step.completed@1', { ...decision, prepared: undefined })).toHaveProperty(
    'operation'
  )
})

test('#315 AG-4 to empty an answer is a change, whoever of the two did it', () => {
  const held = seedClaimed(waiting, LEE)
  const change = { instanceId: INSTANCE_ID, values: { term: 'Spring' } }
  const filled = apply(
    { id: 'term', type: 'draft.edited@1', at: 5, actor: SAM, payload: change },
    held
  )
  const changed = (proposed: object, decided: object) => {
    const version = instanceOf(filled.log, INSTANCE_ID)?.version
    const agent = {}
    const intent = { version, outcome: 'approve', because, ...proposed }
    const state = landed(filled, post(filled, 'task.prepared@1', intent, { agent }))
    const id = state.log.at(-1)?.operationId
    const decision = { version, outcome: 'approve', values: {}, prepared: { id }, ...decided }
    const result = post(state, 'step.completed@1', decision)
    if (!('operation' in result)) throw new Error(result.error)
    return (result.operation.payload.prepared as { changed: boolean }).changed
  }
  expect(changed({}, { values: { term: null } })).toBe(true)
  expect(changed({ values: { term: null } }, {})).toBe(true)
  expect(changed({ values: { term: null } }, { values: { term: null } })).toBe(false)
  expect(changed({}, { values: { term: 'Spring' } })).toBe(false)
})

/* ---- The contract ------------------------------------------------------------------ */

test('#315 the payloads have the published shape', () => {
  const fits = (type: string, payload: unknown) => {
    const file = join(import.meta.dirname, '..', 'schemas', 'events', `${type}.json`)
    const validate = new Ajv2020({ logger: false }).compile(JSON.parse(readFileSync(file, 'utf8')))
    expect(validate(payload), `${type}: ${JSON.stringify(validate.errors)}`).toBe(true)
  }
  fits('task.prepared@1', prepared.log.at(-1)?.payload)
  const aside = post(prepared, 'task.prepared-dismissed@1', { prepared: preparedId })
  fits('task.prepared-dismissed@1', landed(prepared, aside).log.at(-1)?.payload)
  const added = make()
  if (!added.accepted) throw new Error(added.reason)
  fits('config.agent.changed@1', added.operation.payload)
  const deps = { clock: () => 5, ids: () => 'end' }
  fits('config.agent.changed@1', endAgent(helper, LEE, deps, 'gone').payload)
  const decision = {
    version: 4,
    outcome: 'approve',
    values: { term: 'Fall' },
    prepared: { id: preparedId },
  }
  const held = seedClaimed(prepared, LEE)
  fits(
    'step.completed@1',
    landed(held, post(held, 'step.completed@1', decision)).log.at(-1)?.payload
  )
})

test('#315 AG-3 every intent has its line in the table of what a key can do', () => {
  expect([...INTENT_TYPES].sort()).toEqual(Object.keys(AGENT_INTENTS).sort())
})
