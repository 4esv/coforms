import { awayAt } from '../engine/absence.js'
import type { ActingAgent } from '../engine/agents.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { type InstanceView, instanceOf, readInstance } from '../engine/instances.js'
import { deprovision } from '../engine/membership.js'
import type { ActorId, Event } from '../engine/operation.js'
import { readableEvents } from '../engine/readable.js'
import { withStanding } from '../engine/standing.js'
import {
  grantsFor,
  type IntentResult,
  resolveClientOperation,
  resolverFor,
  standInRights,
} from '../server/intents.js'

// Issues #315, #317 and #318, AG-4, AS-8, WF-6: one log with the clock of the
// server for the tests of an agent, a stand-in and the parts of a step together.
// Okafor is away, Lin stands in for them, and each of the two has an agent.

export const DANA = 'user:dana'
export const SAM = 'user:sam'
export const OKAFOR = 'user:okafor'
export const LIN = 'user:lin'
export const SLUG = 'overload'
export const ID = 'inst-1'
export const DAY = 86_400_000
export const NOON = Date.UTC(2026, 6, 1, 12)

export const formOf = (step: object): FlowDefinition =>
  parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'summary', control: 'text' }],
          editable: ['summary'],
        },
        { key: 'advisor', outcomes: ['approve', 'reject', 'send_back'], ...step },
      ],
    })
  )
export const decides = (principal: ActorId): Grant => ({
  principal,
  scopes: ['step.outcome:approve', 'step.outcome:send_back'],
  resource: `flow:${SLUG}`,
})
const GRANTS: readonly Grant[] = [
  { principal: SAM, scopes: ['instance.start'], resource: `flow:${SLUG}` },
  decides(OKAFOR),
  decides(DANA),
]

export const agentOf = (id: string, more: Partial<ActingAgent> = {}): ActingAgent => ({
  id,
  name: `Helper of ${id}`,
  may: ['read', 'fill', 'submit', 'prepare'],
  flows: ['*'],
  expiresAt: NOON + 90 * DAY,
  ...more,
})
export const LINS = agentOf('of-lin')
export const OKAFORS = agentOf('of-okafor')

const BECAUSE = [{ field: 'summary' }, { text: 'It is within the limit.' }]
export const PROPOSAL = { outcome: 'approve', comment: 'Within the limit', because: BECAUSE }

/** One log with a submitted request, the clock of the server, and Lin in the place of Okafor. */
export function world(
  definition: FlowDefinition,
  options: {
    /** Whether Okafor is away: already when the request arrives, or from after it. */
    readonly away?: boolean | 'before'
    readonly grants?: readonly Grant[]
  } = {}
) {
  let state: State = emptyState
  let count = 0
  const id = () => `op-${++count}`
  const deps = { clock: () => 0, ids: id }
  const pushed = push(createFlow(SLUG), definition, deps, DANA)
  state = apply(pushed.operation, state)
  state = apply(publish(pushed.flow, deps, DANA).operation, state)
  for (const payload of [...GRANTS, ...(options.grants ?? [])]) {
    const type = 'config.grant.changed@1'
    state = apply({ id: id(), type, at: 0, actor: DANA, payload }, state)
  }
  const held = {
    now: NOON,
    log: () => state.log,
    /** Post one intent as a person, or as an agent of theirs. */
    post(actor: ActorId, type: string, payload: object, agent?: ActingAgent): IntentResult {
      const at = held.now
      const { log } = state
      const result = resolveClientOperation(
        {
          log,
          principal: { id: actor, groups: [], ...(agent === undefined ? {} : { agent }) },
          grants: grantsFor(log, { id: actor, groups: [] }),
          resolver: (who, data) => resolverFor(who, data, new Map(), new Map()),
          now: () => at,
        },
        { id: id(), type, at, payload }
      )
      if ('operation' in result) state = apply(result.operation, state)
      return result
    },
    act: (actor: ActorId, type: string, more: object, agent?: ActingAgent): IntentResult =>
      held.post(actor, type, { instanceId: ID, version: held.version(), ...more }, agent),
    prepare: (actor: ActorId, agent: ActingAgent, more: object = {}): IntentResult =>
      held.act(actor, 'task.prepared@1', { ...PROPOSAL, ...more }, agent),
    claim: (actor: ActorId): IntentResult =>
      held.post(actor, 'step.claimed@1', { instanceId: ID, expectedVersion: held.version() }),
    version: (): number => instanceOf(state.log, ID)?.version ?? 0,
    decide: (actor: ActorId, part: string | undefined, more: object = {}): IntentResult =>
      held.act(actor, 'step.decided@1', { outcome: 'approve', part, ...more }),
    last: (): Event => state.log.at(-1) as Event,
    /** The directory lost a person (ID-5), as the synchronization of the server records it. */
    gone(person: ActorId): void {
      const instance = instanceOf(state.log, ID)
      if (instance === undefined) throw new Error('no instance')
      const resolve = resolverFor(SAM, {}, new Map(), new Map())
      const contextOf = () => ({ flow: SLUG, definition, resolve, owner: DANA })
      const sources = { clock: () => held.now, ids: id }
      const result = deprovision(person, () => [], [instance], sources, { contextOf })
      const { releases, removals = [], operation } = result
      if (operation === undefined) throw new Error(result.reason)
      for (const one of [...releases, ...removals, operation]) state = apply(one, state)
    },
    rights: () =>
      standInRights(awayAt(state.log, held.now), (person) =>
        grantsFor(state.log, { id: person, groups: [] })
      ),
    view(actor: ActorId): InstanceView | undefined {
      const instance = instanceOf(state.log, ID)
      if (instance === undefined) throw new Error('no instance')
      return readInstance(actor, withStanding(instance, SLUG, definition, held.rights()), {
        flow: SLUG,
        definition,
        log: state.log,
        grants: grantsFor(state.log, { id: actor, groups: [] }),
      })
    },
    /** The events of the request as one person may read them. */
    reads: (actor: ActorId) =>
      readableEvents(
        state.log.filter(({ payload }) => payload.instanceId === ID),
        actor,
        state.log,
        grantsFor(state.log, { id: actor, groups: [] }),
        (instance) => withStanding(instance, SLUG, definition, held.rights())
      ),
  }
  const values = { summary: 'three more credits' }
  const leave = (): void => {
    const period = { standIn: LIN, from: '2026-07-01', until: '2026-07-14' }
    const set = held.post(OKAFOR, 'config.absence.changed@1', { change: 'set', ...period })
    if ('error' in set) throw new Error(set.error)
  }
  if (options.away === 'before') leave()
  held.post(SAM, 'instance.started@1', { flow: SLUG, instanceId: ID, values })
  held.post(SAM, 'instance.submitted@1', { instanceId: ID, version: 0, values: {} })
  if (options.away === undefined || options.away === true) leave()
  return held
}
