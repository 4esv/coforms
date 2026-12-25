// #266, AS-2, AC-4, S06, S09: an agent and a person at the travel form of the
// demo university, on the landing page. The agent has an account of its own
// and the rights that agents.md names. Every answer here comes from the
// functions that a server runs for the same operation: the dry run, the start,
// the submit, the claim and the decision. Nothing is written by hand but the
// words of the command line around them.

import { claim, complete } from '../../engine/action.js'
import type { Grant } from '../../engine/authorize.js'
import type { FlowDefinition, JsonValue } from '../../engine/definition.js'
import { dryRun } from '../../engine/dryrun.js'
import { contentHash, type Instance } from '../../engine/instance.js'
import type { Operation, OperationDeps } from '../../engine/operation.js'
import { startInstance, submitInstance } from '../../engine/submission.js'
import { TEAMS } from '../../server/demo/people.js'
import { definition, nameOf, SLUG, terminalLines } from './route.js'

export const AGENT = 'travel-assistant'
export const AGENT_NAME = 'Travel assistant'
export const PERSON = 'diane'
export const NUMBER = 'REQ-1390'

/** Who asks the agent, in the words that a person would use. */
export const ASKER = 'sarah'
export const ASKED = 'Request my trip to the conference in Rochester. Feb 1 to 2, $980.'

/** The rights that an administrator gave the agent on this one form, and what each allows. */
export const RIGHTS = ['flow.read', 'flow.dryrun', 'instance.read', 'instance.start'] as const
export const MAY: Readonly<Record<(typeof RIGHTS)[number], string>> = {
  'flow.read': 'read the form',
  'flow.dryrun': 'ask for the route',
  'instance.read': 'read requests',
  'instance.start': 'send requests',
}

export const TRIP: Readonly<Record<string, JsonValue>> = {
  trip: 'Regional teaching conference',
  department: 'Civil Engineering',
  destination: 'Rochester',
  region: 'Domestic',
  departs: '2027-02-01',
  returns: '2027-02-02',
  purpose: 'Sarah Lindholm presents the new laboratory course',
  airfare: 420,
  lodging: 260,
  meals: 90,
  registration: 210,
  total: 980,
  payment: 'Reimbursement',
  fund_type: 'Department operating budget',
  cost_center: '4120-01',
}

const resource = `flow:${SLUG}`
const agentGrants: readonly Grant[] = [{ principal: AGENT, scopes: RIGHTS, resource }]
const personGrants: readonly Grant[] = [
  { principal: PERSON, scopes: ['step.outcome:approve'], resource },
]

const resolve = (target: object): readonly string[] => {
  if ('starter' in target) return [AGENT]
  if ('manager-of' in target) return [PERSON]
  if ('team' in target) return TEAMS[target.team as keyof typeof TEAMS] ?? []
  return 'user' in target ? [String(target.user)] : []
}

export type Desk = {
  readonly instance: Instance
  /** The operations that the log holds, oldest first. A refusal adds none (I14). */
  readonly log: readonly Operation[]
}

export type Answer = { readonly desk: Desk; readonly refused?: string }

const depsFor = (desk: { readonly log: readonly Operation[] }): OperationDeps => ({
  clock: () => 0,
  ids: () => `op-${desk.log.length + 1}`,
})

/** The agent starts the request and submits it, as `instance start` and `instance submit` do. */
export function send(): Desk {
  const flow = {
    slug: SLUG,
    versions: [
      {
        version: 2,
        contentHash: contentHash(definition as FlowDefinition),
        definition: definition as FlowDefinition,
      },
    ],
  }
  const started = startInstance(
    flow,
    NUMBER,
    TRIP,
    AGENT,
    depsFor({ log: [] }),
    resolve,
    agentGrants
  )
  const log = [started.operation]
  const context = { flow: SLUG, definition, resolve, grants: agentGrants }
  const { instance } = started
  const sent = submitInstance(instance, AGENT, {}, instance.version ?? 0, context, depsFor({ log }))
  if (!sent.accepted || sent.operation === undefined) {
    const errors = (sent.errors ?? []).map((one) => `${one.path}: ${one.message}`).join('; ')
    throw new Error(`${sent.reason} ${errors}`)
  }
  return { instance: sent.instance, log: [...log, sent.operation] }
}

/** Somebody takes the open task, which is where a server refuses who may not decide. */
export function take(desk: Desk, actor: string): Answer {
  const { instance } = desk
  const result = claim(instance, actor, instance.version ?? 0, depsFor(desk), resolve)
  if (!result.accepted || result.operation === undefined) return { desk, refused: result.reason }
  return { desk: { instance: result.instance, log: [...desk.log, result.operation] } }
}

/** The person approves with one press: the page of a server claims the task and decides it. */
export function approve(desk: Desk, actor: string): Answer {
  const taken = take(desk, actor)
  if (taken.refused !== undefined) return taken
  const { instance } = taken.desk
  const context = { flow: SLUG, definition, resolve, grants: personGrants }
  const result = complete(
    instance,
    actor,
    'approve',
    {},
    instance.version ?? 0,
    context,
    depsFor(taken.desk)
  )
  if (!result.accepted || result.operation === undefined) return { desk, refused: result.reason }
  return { desk: { instance: result.instance, log: [...taken.desk.log, result.operation] } }
}

/** What an operation of the log means, in a word. */
export const WORDS: Readonly<Record<string, string>> = {
  'instance.started@1': 'started the request',
  'instance.submitted@1': 'sent it',
  'step.claimed@1': 'took the task',
  'step.completed@1': 'approved it',
}

/** What the agent does, in words and at the command line, with the answers of the engine. */
export function turns(desk: Desk): readonly { readonly title: string; readonly text: string }[] {
  const dry = dryRun({ definition, data: TRIP, actor: AGENT, now: 0, resolve })
  const name = (id: string) => (id === AGENT ? AGENT_NAME : nameOf(id))
  return [
    {
      title: 'It asks where the request would go',
      text: `$ coforms flow dry-run ${SLUG} --version 2 --data trip.json\n${terminalLines(dry, AGENT_NAME, name)}`,
    },
    {
      title: 'It fills in the form and sends it',
      text: `$ coforms instance start ${SLUG} --data trip.json
started ${NUMBER} (draft)
$ coforms instance submit ${NUMBER}
submitted ${NUMBER}: step ${String(desk.instance.currentStep)}`,
    },
    {
      title: 'It tries to take the approval',
      text: `$ coforms task claim ${NUMBER}
coforms: request refused: 403 ${take(desk, AGENT).refused}`,
    },
  ]
}
