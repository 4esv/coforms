// Issue #295, DE-4, I2, I3, I4, I6: replay a scripted history through the
// release write path. Each act is the intent that the interface would post,
// and `resolveClientOperation` (server/intents.ts) decides it, so a made-up
// past obeys every rule of the engine: a refused act is an error of the script
// and stops the seed. The replay keeps the log in memory and plays the worker
// too: a timer that is due before the next act fires first, as it would have.
//
// The replay reads no clock and no random source (I6). The same people, seed
// and `now` give the same operations.

import { STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import type { Grant } from '../../engine/authorize.js'
import { COMMENT_ADDED, commentsOf } from '../../engine/comments.js'
import { changeConnector } from '../../engine/connector.js'
import {
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type JsonValue,
} from '../../engine/definition.js'
import type { StoredFile } from '../../engine/files.js'
import { changeTitle, createFlow, type Flow, publish, push } from '../../engine/flow.js'
import { addGrant } from '../../engine/grants.js'
import { uuidv7 } from '../../engine/id.js'
import { instanceOf, type ProjectedInstance } from '../../engine/instances.js'
import type { Event, Operation, OperationDeps } from '../../engine/operation.js'
import {
  assigneesAddedBy,
  nextReminderTimer,
  type ScheduledTimer,
  timersOfStep,
} from '../../engine/reminders.js'
import { STEP_SENT_BACK } from '../../engine/sendBack.js'
import { sideEffectKey } from '../../engine/sideEffects.js'
import { DRAFT_EDITED, INSTANCE_STARTED, INSTANCE_SUBMITTED } from '../../engine/submission.js'
import { STEP_TAKEN_OVER } from '../../engine/takeover.js'
import { addTeamMember, createTeam } from '../../engine/teams.js'
import { EVENT_UNDONE, TASK_REASSIGNED, TASK_RELEASED, UNDOABLE_TYPES } from '../../engine/undo.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from '../../engine/withdraw.js'
import { grantsFor, resolveClientOperation, resolverFor } from '../intents.js'
import { type DueTimer, timerFiredOperation, timerRecipient } from '../timers.js'
import { CONNECTORS } from './connectors.js'
import { type DemoFile, demoFile, demoValue } from './files.js'
import { FLOWS, type FlowKey } from './flows/index.js'
import type { DemoFlow } from './flows/parts.js'
import { storiesUntil } from './history.js'
import { labelled } from './labels.js'
import { type Cast, GROUPS, PEOPLE, type PersonKey, STEWARD, TEAMS } from './people.js'
import { type Moment, SECOND_VERSION, SET_UP, type Story } from './script.js'

/** What one replay needs from outside: the ids of the directory and the two sources of I6. */
export type ReplayInput = {
  readonly users: Readonly<Record<PersonKey, string>>
  readonly groups: Readonly<Record<keyof typeof GROUPS, string>>
  /** The mail address of each person, for the profile cache. */
  readonly addresses: Readonly<Record<PersonKey, string>>
  /** Added to the flow slugs and the team names, for a store that has used the plain ones. */
  readonly suffix?: string
  readonly seed: string
  readonly now: number
}

/** One submission after the replay. */
export type ReplayedInstance = {
  readonly id: string
  readonly flow: string
  readonly state: 'draft' | 'open' | 'done' | 'withdrawn' | 'cancelled'
  readonly step?: string
  readonly holder?: string
  readonly unroutable: boolean
  /** Whether the open task passed its deadline. */
  readonly overdue: boolean
}

/** The whole made-up past. */
export type Replay = {
  readonly operations: readonly Operation[]
  readonly log: readonly Event[]
  readonly flows: readonly { readonly slug: string; readonly title: string }[]
  readonly teams: readonly { readonly name: string; readonly members: readonly string[] }[]
  readonly grants: readonly Grant[]
  readonly instances: readonly ReplayedInstance[]
  /** The timers that are not due yet: the worker fires them when their time comes. */
  readonly pending: readonly DueTimer[]
  /** The files that the people attached, with their content (ADR 0031). */
  readonly files: readonly DemoFile[]
}

/** Replay the history of the demo organization up to `now` (DE-4). */
export function replayHistory(input: ReplayInput): Replay {
  const random = randomBytes(input.seed)
  const suffix = input.suffix ?? ''
  const cast: Cast = {
    user: (key) => input.users[key],
    team: (key) => `${key}${suffix}`,
    group: (key) => input.groups[key],
  }
  const world = new World(input, cast, random)
  const slugOf = (key: FlowKey): string => `${FLOWS[key].key}${suffix}`

  const setUp = world.setUp(slugOf)
  for (const act of schedule(input, random)) world.act(act, slugOf(act.story.flow))
  world.fireUntil(input.now, true)

  return {
    operations: world.operations,
    log: world.log,
    ...setUp,
    instances: world.instances(),
    pending: [...world.pending.values()].sort((a, b) => a.fireAt - b.fireAt),
    files: [...world.files.values()],
  }
}

/** One act of one story at its time. */
type ScheduledAct = {
  readonly story: Story
  readonly instanceId: string
  readonly at: number
  readonly act: { readonly do: 'start' } | Story['acts'][number]
}

/** Every act of every story, in the order that it happened. */
function schedule(input: ReplayInput, random: RandomBytes): readonly ScheduledAct[] {
  const acts: ScheduledAct[] = []
  for (const story of storiesUntil(input.now)) {
    const instanceId = uuidv4(random)
    const at = (moment: Moment): number => timeOf(input.now, moment) + seconds(random)
    acts.push({ story, instanceId, at: at(story.at), act: { do: 'start' } })
    for (const act of story.acts) acts.push({ story, instanceId, at: at(act.at), act })
  }
  return acts.sort((a, b) => a.at - b.at)
}

/** One decision on a step that needs several (AS-7, #293). The engine serves it with `completion`. */
const STEP_DECIDED = 'step.decided@1'

/** The operations that leave the open task, and so its timers, as they are. */
const SAME_TASK: ReadonlySet<string> = new Set([
  INSTANCE_STARTED,
  DRAFT_EDITED,
  STEP_CLAIMED,
  STEP_DECIDED,
  STEP_TAKEN_OVER,
  TASK_RELEASED,
  TASK_REASSIGNED,
  COMMENT_ADDED,
])

/** A definition with its words, whose requests are named by the subject field of the form (VT-10). */
function named(flow: DemoFlow, definition: FlowDefinition): FlowDefinition {
  const key = (Object.keys(FLOWS) as FlowKey[]).find((each) => FLOWS[each].key === flow.key)
  const titled = { ...definition, title: `{${flow.subject}}` }
  return key === undefined ? titled : labelled(key, titled)
}

/** The log in memory, the directory that the history reads, and the worker's timers. */
class World {
  readonly operations: Operation[] = []
  readonly log: Event[] = []
  readonly pending = new Map<string, DueTimer>()
  readonly files = new Map<string, DemoFile>()
  readonly #stored = new Map<string, StoredFile>()
  /** The events that belong to no submission, and those of each one: a long log is read by its parts. */
  readonly #shared: Event[] = []
  readonly #own = new Map<string, Event[]>()
  readonly #fired = new Set<string>()
  readonly #started: string[] = []
  readonly #teams = new Map<string, readonly string[]>()
  readonly #groups = new Map<string, readonly string[]>()
  readonly #managers = new Map<string, string>()
  readonly #steps = new Map<string, readonly FlowStep[]>()
  readonly #input: ReplayInput
  readonly #cast: Cast
  readonly #random: RandomBytes

  constructor(input: ReplayInput, cast: Cast, random: RandomBytes) {
    this.#input = input
    this.#cast = cast
    this.#random = random
    for (const [key, members] of Object.entries(TEAMS)) {
      this.#teams.set(cast.team(key as keyof typeof TEAMS), members.map(cast.user))
    }
    for (const [key, group] of Object.entries(GROUPS)) {
      this.#groups.set(input.groups[key as keyof typeof GROUPS], group.members.map(cast.user))
    }
    for (const person of PEOPLE) {
      if (person.manager !== undefined) {
        this.#managers.set(cast.user(person.key), cast.user(person.manager))
      }
    }
  }

  /** The profiles, the teams, the grants and the flows, made by the platform administrator. */
  setUp(slugOf: (key: FlowKey) => string): Pick<Replay, 'flows' | 'teams' | 'grants'> {
    const steward = this.#cast.user(STEWARD)
    let at = timeOf(this.#input.now, SET_UP)
    const deps: OperationDeps = {
      clock: () => {
        at += 40_000 + this.#random(1)[0] * 200
        return at
      },
      ids: () => uuidv7(at, this.#random),
    }
    for (const person of PEOPLE) this.#append(this.#profile(person, deps))

    const orgGrants: readonly Grant[] = [
      {
        principal: steward,
        resource: 'org',
        scopes: ['org.teams', 'org.grants', 'org.impersonate', 'org.connectors'],
      },
      // The administrator makes new forms, so the grant covers a form that does not exist yet.
      {
        principal: steward,
        resource: 'flow:*',
        scopes: ['flow.build', 'flow.edit', 'flow.dryrun', 'instance.read', 'instance.timeline'],
      },
    ]
    const grants: Grant[] = [...orgGrants]
    for (const grant of orgGrants) this.#append(addGrant(grant, steward, deps))
    for (const [connector, definition] of Object.entries(CONNECTORS)) {
      const change = { connector, change: 'configured', definition }
      this.#append(changeConnector(change, steward, orgGrants, deps))
    }
    const teams: { name: string; members: readonly string[] }[] = []
    for (const [name, members] of this.#teams) {
      let change = createTeam(name, steward, deps, orgGrants)
      this.#append(change.operation)
      for (const member of members) {
        change = addTeamMember(change.team, member, steward, deps, orgGrants)
        this.#append(change.operation)
      }
      teams.push({ name, members })
    }

    const flows: { slug: string; title: string }[] = []
    for (const [key, flow] of Object.entries(FLOWS) as [FlowKey, DemoFlow][]) {
      const slug = slugOf(key)
      const definition = named(flow, (flow.earlier ?? flow.definition)(this.#cast))
      const flowGrants = this.#grantsOf(flow, slug, definition.steps)
      for (const grant of flowGrants) this.#append(addGrant(grant, steward, deps))
      grants.push(...flowGrants)
      const owner = this.#cast.user(flow.owner)
      const own = flowGrants.filter((grant) => grant.principal === owner)
      const pushed = push(createFlow(slug), definition, deps, owner, own)
      this.#append(pushed.operation)
      this.#append(changeTitle(slug, flow.title, deps, owner))
      const published = publish(pushed.flow, deps, owner, own)
      this.#append(published.operation)
      this.#steps.set(slug, definition.steps)
      flows.push({ slug, title: flow.title })
      if (flow.earlier !== undefined) this.#later(flow, slug, published.flow, owner, own)
    }
    return { flows, teams, grants }
  }

  /** The later version of a flow, published in the middle of the history. */
  readonly #laterVersions: { readonly at: number; readonly run: () => void }[] = []

  #later(flow: DemoFlow, slug: string, state: Flow, owner: string, own: readonly Grant[]): void {
    const at = timeOf(this.#input.now, SECOND_VERSION)
    this.#laterVersions.push({
      at,
      run: () => {
        const deps = { clock: () => at, ids: () => uuidv7(at, this.#random) }
        const definition = named(flow, flow.definition(this.#cast))
        const pushed = push(state, definition, deps, owner, own)
        this.#append(pushed.operation)
        this.#append(publish(pushed.flow, deps, owner, own).operation)
        this.#steps.set(slug, definition.steps)
      },
    })
  }

  /** One act through the release write path, or an error that names the story. */
  act(scheduled: ScheduledAct, slug: string): void {
    while (this.#laterVersions[0] !== undefined && this.#laterVersions[0].at <= scheduled.at) {
      const later = this.#laterVersions.shift()
      if (later === undefined) break
      this.fireUntil(later.at)
      later.run()
    }
    this.fireUntil(scheduled.at)
    const { story, act, instanceId } = scheduled
    const by = this.#cast.user('by' in act && act.by !== undefined ? act.by : story.by)
    const log = this.#logOf(instanceId)
    const instance = instanceOf(log, instanceId)
    const at = Math.max(scheduled.at, (this.log.at(-1)?.at ?? 0) + 1)
    const { type, payload: written } = this.#intent(scheduled, slug, instance)
    const payload = this.#attached(written, slug, instanceId, instance, by, at)
    const personOf = (id: string) => ({
      id,
      groups: [...this.#groups].filter(([, held]) => held.includes(id)).map(([group]) => group),
    })
    const principal = personOf(by)
    const result = resolveClientOperation(
      {
        log,
        principal,
        grants: grantsFor(log, principal),
        resolver: (starter, data) =>
          resolverFor(starter, data, this.#teams, this.#groups, {
            managerOf: (person) => this.#managers.get(person),
          }),
        now: () => at,
        person: personOf,
        files: this.#stored,
      },
      { id: uuidv7(at, this.#random), type, at, payload: { instanceId, ...payload } }
    )
    if (!('operation' in result)) {
      throw new Error(`demo history: "${story.name}", ${act.do} was refused: ${result.error}`)
    }
    this.#append(result.operation)
    if (act.do === 'start') this.#started.push(instanceId)
    this.#reschedule(result.operation, instanceId)
  }

  /** The answers with a file where the script names one, as if the person had uploaded it. */
  #attached(
    payload: Record<string, unknown>,
    slug: string,
    instanceId: string,
    instance: ProjectedInstance | undefined,
    by: string,
    at: number
  ): Record<string, unknown> {
    const written = payload.values as Record<string, JsonValue> | undefined
    if (written === undefined) return payload
    const fields = (this.#steps.get(slug) ?? []).flatMap(fieldsOf)
    const values = { ...written }
    for (const { key, control } of fields) {
      const name = written[key]
      if (control !== 'file' || typeof name !== 'string') continue
      const made = demoFile(name, {
        instanceId,
        field: key,
        values: { ...instance?.values, ...written },
        by,
        at,
      })
      this.files.set(made.file.id, made)
      this.#stored.set(made.file.id, made.file)
      values[key] = demoValue(made.file)
    }
    return { ...payload, values }
  }

  /** The intent that the interface would post for one act (ADR 0010). */
  #intent(
    scheduled: ScheduledAct,
    slug: string,
    instance: ProjectedInstance | undefined
  ): { readonly type: string; readonly payload: Record<string, unknown> } {
    const { story, act } = scheduled
    const version = instance?.version ?? 0
    const values = (make?: Story['values']): Record<string, JsonValue> =>
      make?.({
        id: this.#cast.user,
        date: (workdays) => dateOf(this.#input.now, workdays),
      }) ?? {}
    switch (act.do) {
      case 'start':
        return { type: INSTANCE_STARTED, payload: { flow: slug, values: values(story.values) } }
      case 'edit':
        return { type: DRAFT_EDITED, payload: { values: values(act.values) } }
      case 'submit':
        return { type: INSTANCE_SUBMITTED, payload: { version, values: values(act.values) } }
      case 'claim':
        return { type: STEP_CLAIMED, payload: { expectedVersion: version } }
      case 'complete':
        return {
          type: STEP_COMPLETED,
          payload: {
            version,
            outcome: act.outcome,
            values: values(act.values),
            ...(act.comment === undefined ? {} : { comment: act.comment }),
          },
        }
      case 'decide':
        return {
          type: STEP_DECIDED,
          payload: { version, outcome: act.outcome, comment: act.comment },
        }
      case 'send back':
        return {
          type: STEP_SENT_BACK,
          payload: { version, to: act.to, comment: act.comment },
        }
      case 'take over':
        return { type: STEP_TAKEN_OVER, payload: { version, reason: act.reason } }
      case 'release':
        return { type: TASK_RELEASED, payload: { version, reason: act.reason } }
      case 'reassign':
        return {
          type: TASK_REASSIGNED,
          payload: { version, to: this.#cast.user(act.to), reason: act.reason },
        }
      case 'withdraw':
        return { type: INSTANCE_WITHDRAWN, payload: { version, reason: act.reason } }
      case 'cancel':
        return { type: INSTANCE_CANCELLED, payload: { version, reason: act.reason } }
      case 'reopen':
        return { type: INSTANCE_UNDONE, payload: { version } }
      case 'comment': {
        const first = commentsOf(this.#logOf(scheduled.instanceId), scheduled.instanceId).findLast(
          (comment) => comment.replyTo === undefined
        )
        const named = PEOPLE.filter((person) => act.text.includes(`@${person.displayName}`))
        return {
          type: COMMENT_ADDED,
          payload: {
            text: act.text,
            about: act.about,
            ...(act.private === true ? { audience: 'deciders' } : {}),
            ...(act.reply === true ? { replyTo: first?.id } : {}),
            ...(named.length === 0
              ? {}
              : { mentions: named.map((person) => this.#cast.user(person.key)) }),
          },
        }
      }
      case 'undo': {
        const latest = this.#logOf(scheduled.instanceId).findLast(
          (event) =>
            event.payload.instanceId === scheduled.instanceId && UNDOABLE_TYPES.includes(event.type)
        )
        return {
          type: EVENT_UNDONE,
          payload: { version, eventId: latest?.seq, reason: act.reason },
        }
      }
    }
  }

  /**
   * Fire every timer that is due by a time, oldest first, as the worker would
   * have (SE-3, SE-4). `last` also counts a timer that is due right at `now`.
   */
  fireUntil(time: number, last = false): void {
    for (;;) {
      const due = [...this.pending.values()]
        .filter((timer) => (last ? timer.fireAt <= time : timer.fireAt < time))
        .sort((a, b) => a.fireAt - b.fireAt)[0]
      if (due === undefined) return
      this.pending.delete(due.id)
      this.#fired.add(due.id)
      const at = Math.min(time, Math.max(due.fireAt + 400, (this.log.at(-1)?.at ?? 0) + 1))
      const membership = (principal: string): readonly string[] =>
        this.#groups.get(principal) ?? this.#teams.get(principal) ?? []
      const labels = Array.isArray(due.payload.adds) ? (due.payload.adds as string[]) : []
      const added = due.kind === 'escalation' ? assigneesAddedBy(due.step, labels, membership) : []
      const operation = timerFiredOperation(due, at, added)
      this.#append(operation)
      this.#remindAgain(due)
    }
  }

  /** A step without a deadline keeps reminding (SE-3). */
  #remindAgain(fired: DueTimer): void {
    const instance = instanceOf(this.#logOf(fired.instanceId), fired.instanceId)
    const step = instance === undefined ? undefined : this.#stepOf(instance)
    if (fired.kind !== 'reminder' || step === undefined || step.deadlineMinutes !== undefined)
      return
    const occurrence = Number(fired.payload.occurrence)
    const interval = (step.reminderMinutes ?? 0) * 60_000
    const next = nextReminderTimer(
      step,
      {
        instance: fired.instanceId,
        since: fired.fireAt - occurrence * interval,
        ...(typeof fired.payload.to === 'string' ? { to: fired.payload.to } : {}),
      },
      occurrence + 1
    )
    if (next !== undefined) this.#arm(next, fired.instanceId, step.key)
  }

  /** Keep the timers as the projection keeps them (server/db.ts, SE-5): a change of task cancels and arms again. */
  #reschedule(operation: Operation, instanceId: string): void {
    if (SAME_TASK.has(operation.type)) return
    for (const timer of [...this.pending.values()]) {
      if (timer.instanceId === instanceId) this.pending.delete(timer.id)
    }
    const instance = instanceOf(this.#logOf(instanceId), instanceId)
    if (instance === undefined || instance.submitted === false) return
    if (instance.currentStep === undefined || instance.withdrawal !== undefined) return
    const step = this.#stepOf(instance)
    if (step === undefined) return
    const to = instance.holder ?? timerRecipient(instance.assignees, step.key)
    const timers = timersOfStep(step, {
      instance: instanceId,
      since: operation.at,
      ...(to === undefined ? {} : { to }),
    })
    for (const timer of timers) this.#arm(timer, instanceId, step.key)
  }

  /** Arm one timer. A timer that fired once never fires again (I3). */
  #arm(timer: ScheduledTimer, instanceId: string, step: string): void {
    const id = sideEffectKey(timer.entry)
    if (this.#fired.has(id)) return
    const { kind, fireAt } = timer
    this.pending.set(id, { id, kind, fireAt, instanceId, step, payload: timer.entry.payload })
  }

  /** The current step of an instance, from the definition it is pinned to. */
  #stepOf(instance: ProjectedInstance): FlowStep | undefined {
    for (const event of this.#shared) {
      if (event.payload.contentHash !== instance.definitionVersion) continue
      const definition = event.payload.definition as { readonly steps: readonly FlowStep[] }
      return definition.steps.find((step) => step.key === instance.currentStep)
    }
    return undefined
  }

  /** Where every submission stands at the end. */
  instances(): readonly ReplayedInstance[] {
    return this.#started.map((id) => {
      const log = this.#logOf(id)
      const instance = instanceOf(log, id)
      if (instance === undefined) throw new Error(`demo history: the log lost ${id}`)
      const state =
        instance.withdrawal ??
        (instance.done === true ? 'done' : instance.submitted === false ? 'draft' : 'open')
      const entered = log.findLast(
        (event) =>
          event.payload.instanceId === id &&
          (event.payload.currentStep !== undefined || event.payload.to === instance.currentStep)
      )
      const overdue =
        state === 'open' &&
        log.some(
          (event) =>
            event.payload.kind === 'escalation' &&
            event.payload.instanceId === id &&
            event.payload.step === instance.currentStep &&
            event.seq > (entered?.seq ?? 0)
        )
      return {
        id,
        flow: instance.flow,
        state,
        ...(state === 'open' || state === 'draft' ? { step: instance.currentStep } : {}),
        ...(instance.holder === undefined ? {} : { holder: instance.holder }),
        unroutable: state === 'open' && instance.queue !== undefined,
        overdue,
      }
    })
  }

  /** The profile of one person, as a sign-in records it (ID-5). */
  #profile(person: (typeof PEOPLE)[number], deps: OperationDeps): Operation {
    const id = this.#cast.user(person.key)
    const at = deps.clock()
    return {
      id: deps.ids(),
      type: 'identity.principal.updated@1',
      at,
      actor: id,
      payload: {
        id,
        displayName: person.displayName,
        email: this.#input.addresses[person.key],
        groups: [...this.#groups].filter(([, held]) => held.includes(id)).map(([group]) => group),
      },
    }
  }

  /**
   * The grants of one flow (AC-1, AC-4). Everyone starts it, its owner runs it,
   * and the people that a step targets get the outcomes of that step.
   */
  #grantsOf(flow: DemoFlow, slug: string, steps: readonly FlowStep[]): readonly Grant[] {
    const resource = `flow:${slug}`
    const staff = `group:${this.#cast.group('staff')}`
    const grants: Grant[] = [
      {
        principal: this.#cast.user(flow.owner),
        resource,
        scopes: [
          'flow.read',
          'flow.edit',
          'flow.build',
          'flow.dryrun',
          'flow.grant',
          'instance.read',
          'instance.timeline',
          'instance.cancel',
          'task.reassign',
        ],
      },
      { principal: staff, resource, scopes: ['flow.read', 'instance.start'] },
    ]
    for (const step of steps) {
      const scopes = (step.outcomes ?? []).map((outcome) => `step.outcome:${outcome}`)
      if (scopes.length === 0) continue
      for (const target of [...step.targets, ...(step.escalationTargets ?? [])]) {
        const principal =
          'user' in target
            ? target.user
            : 'team' in target
              ? target.team
              : 'group' in target
                ? `group:${target.group}`
                : 'manager-of' in target
                  ? this.#cast.team('managers')
                  : staff
        const grant = { principal, resource: `${resource}/step:${step.key}`, scopes }
        if (!grants.some((held) => same(held, grant))) grants.push(grant)
      }
    }
    return grants
  }

  /** What the log says about one submission: its own events, and the forms, teams and grants. */
  #logOf(instanceId: string): readonly Event[] {
    return [...this.#shared, ...(this.#own.get(instanceId) ?? [])]
  }

  #append(operation: Operation): void {
    const { id, ...rest } = operation
    const event: Event = { ...rest, operationId: id, seq: this.log.length + 1 }
    this.operations.push(operation)
    this.log.push(event)
    const { instanceId } = operation.payload
    if (typeof instanceId !== 'string') this.#shared.push(event)
    else if (this.#own.get(instanceId)?.push(event) === undefined)
      this.#own.set(instanceId, [event])
  }
}

function same(a: Grant, b: Grant): boolean {
  return a.principal === b.principal && a.resource === b.resource
}

/** A source of bytes that one seed fixes (I6). */
type RandomBytes = (length: number) => Uint8Array

/** The mulberry32 generator over a hash of the seed. It is not for secrets. */
function randomBytes(seed: string): RandomBytes {
  let state = 2_166_136_261
  for (const character of seed) {
    state = Math.imul(state ^ character.charCodeAt(0), 16_777_619)
  }
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return (mixed ^ (mixed >>> 14)) & 0xff
  }
  return (length) => Uint8Array.from({ length }, next)
}

/** A version 4 UUID, the form of an instance id that a browser makes. */
function uuidv4(random: RandomBytes): string {
  const bytes = random(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** Up to 59 seconds, so that no act falls on a full minute. */
function seconds(random: RandomBytes): number {
  return (random(1)[0] % 60) * 1000 + random(1)[0]
}

/**
 * The time of one moment: a number of workdays before today and a time of day,
 * in the time zone of the process (`TZ`).
 */
function timeOf(now: number, [workdays, clock]: Moment): number {
  const day = workday(now, -workdays)
  const [hours, minutes] = clock.split(':').map(Number)
  day.setHours(hours, minutes, 0, 0)
  return day.getTime()
}

/** The ISO date a number of workdays from today; negative is in the past. */
function dateOf(now: number, workdays: number): string {
  const day = workday(now, workdays)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
}

/** The day that is a number of workdays from today, Monday to Friday. */
function workday(now: number, workdays: number): Date {
  const day = new Date(now)
  const direction = workdays < 0 ? -1 : 1
  for (let left = Math.abs(workdays); left > 0; ) {
    day.setDate(day.getDate() + direction)
    if (day.getDay() !== 0 && day.getDay() !== 6) left -= 1
  }
  return day
}
