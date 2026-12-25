// Issue #295, DE-4, I2, I3, I4, I6: replay a scripted history through the
// release write path. Each act is the intent that the interface would post,
// and `resolveClientOperation` (server/intents.ts) decides it, so a made-up
// past obeys every rule of the engine: a refused act is an error of the script
// and stops the seed. The replay keeps the log in memory and plays the worker
// too: a timer that is due before the next act fires first, as it would have.
//
// The replay reads no clock and no random source (I6). The same people, seed
// and `now` give the same operations.

import { ABSENCE_CHANGE_TYPE, type Absence, absencesOf, awayAt } from '../../engine/absence.js'
import { STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import { actingAgent, activeAgent, makeAgent } from '../../engine/agents.js'
import type { Grant } from '../../engine/authorize.js'
import { COMMENT_ADDED, commentsOf } from '../../engine/comments.js'
import { callRecord, changeConnector, parseCallName } from '../../engine/connector.js'
import { type FlowStep, fieldsOf, type JsonValue } from '../../engine/definition.js'
import type { StoredFile } from '../../engine/files.js'
import {
  changeTitle,
  createFlow,
  type Flow,
  publish,
  publishedByHash,
  push,
} from '../../engine/flow.js'
import { addGrant, flowOwner, revokeGrant } from '../../engine/grants.js'
import { currentRound, partStates, partsWaitingFor } from '../../engine/group.js'
import { uuidv7 } from '../../engine/id.js'
import { instanceOf, type ProjectedInstance } from '../../engine/instances.js'
import type { Event, Operation, OperationDeps } from '../../engine/operation.js'
import { type OutboxEntry, outboxOfEvent } from '../../engine/outbox.js'
import { escalationTargetsOf, targetsOf } from '../../engine/parts.js'
import { periodEnded, periodStarted } from '../../engine/period.js'
import { TASK_PREPARED } from '../../engine/prepare.js'
import {
  assigneesAddedBy,
  inNewRound,
  nextReminderTimer,
  type ScheduledTimer,
  stepOfPart,
  timerMails,
  timersOfParts,
} from '../../engine/reminders.js'
import { STEP_SENT_BACK } from '../../engine/sendBack.js'
import { sideEffectKey } from '../../engine/sideEffects.js'
import {
  actsFor,
  copiedToStandIns,
  standsForOf,
  waitsByName,
  withStanding,
} from '../../engine/standing.js'
import { DRAFT_EDITED, INSTANCE_STARTED, INSTANCE_SUBMITTED } from '../../engine/submission.js'
import { STEP_TAKEN_OVER } from '../../engine/takeover.js'
import { addTeamMember, createTeam } from '../../engine/teams.js'
import {
  EVENT_UNDONE,
  SENT_OUTCOME,
  TASK_REASSIGNED,
  TASK_RELEASED,
  UNDOABLE_TYPES,
} from '../../engine/undo.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from '../../engine/withdraw.js'
import {
  type ActingPrincipal,
  grantsFor,
  type IntentContext,
  resolveClientOperation,
  resolverFor,
  standInRights,
} from '../intents.js'
import { type DueTimer, timerEntry, timerFiredOperation, timerRecipient } from '../timers.js'
import {
  AGENT_RUN,
  CHANGED,
  DECIDED,
  DECIDED_SINCE,
  DEMO_AGENTS,
  PER_RUN,
  type Proposal,
  proposalFor,
} from './agents.js'
import { CONNECTORS } from './connectors.js'
import { type DemoFile, demoFile, demoValue } from './files.js'
import { FLOWS, type FlowKey } from './flows/index.js'
import type { DemoFlow } from './flows/parts.js'
import { storiesUntil } from './history.js'
import { labelled } from './labels.js'
import { newsOf, type PersonNews } from './news.js'
import { type Cast, GROUPS, PEOPLE, type PersonKey, STEWARD, TEAMS } from './people.js'
import {
  AWAY,
  type Away,
  dateOf,
  type Moment,
  NEW_READER,
  SET_UP,
  type Story,
  TRAVEL_DRAFT,
  timeOf,
  VENDOR_VERSION,
} from './script.js'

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
  /** The agents of the people, with the time that each was last used (AG-1). */
  readonly agents: readonly { readonly id: string; readonly lastUsedAt: number }[]
  /** What each person has not read yet (VT-11). */
  readonly news: readonly PersonNews[]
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
  world.changeUntil(input.now)
  world.fireUntil(input.now, true)

  return {
    operations: world.operations,
    log: world.log,
    ...setUp,
    grants: world.grants,
    instances: world.instances(),
    pending: [...world.pending.values()].sort((a, b) => a.fireAt - b.fireAt),
    files: [...world.files.values()],
    agents: [...world.agents.values()].map(({ id, lastUsedAt }) => ({ id, lastUsedAt })),
    news: newsOf(
      world.log,
      world.projected(),
      PEOPLE.map((person) => cast.user(person.key))
    ),
  }
}

/** One act of one story at its time. */
type ScheduledAct = {
  readonly story: Story
  readonly instanceId: string
  readonly at: number
  readonly act: { readonly do: 'start' } | Story['acts'][number]
  /** For what an agent prepared: the decision that its person made then. */
  readonly like?: Extract<Story['acts'][number], { readonly do: 'complete' }>
}

/**
 * Every act of every story before now, in the order that it happened. A moment
 * of today names a time of day, and a demo that starts at night has not come to
 * it. So that act stays out, with the prepared decision that would go before it.
 */
function schedule(input: ReplayInput, random: RandomBytes): readonly ScheduledAct[] {
  const acts: ScheduledAct[] = []
  for (const story of storiesUntil(input.now)) {
    const instanceId = uuidv4(random)
    const at = (moment: Moment): number => timeOf(input.now, moment) + seconds(random)
    const started = at(story.at)
    if (started >= input.now) continue
    acts.push({ story, instanceId, at: started, act: { do: 'start' } })
    for (const act of story.acts) {
      const when = at(act.at)
      if (when >= input.now) continue
      if (act.do === 'complete' && helped(story, act)) {
        acts.push({
          story,
          instanceId,
          at: when - 180_000,
          act: { do: 'prepare', by: act.by, at: act.at },
          like: act,
        })
      }
      acts.push({ story, instanceId, at: when, act })
    }
  }
  return acts.sort((a, b) => a.at - b.at)
}

/**
 * Whether the agent of a person, or of who stands in for them, may have prepared
 * this decision: it is recent, and on a form of the agent.
 */
const helped = ({ flow }: Story, { by, at: [workdays] }: Story['acts'][number]): boolean =>
  workdays <= DECIDED_SINCE &&
  DEMO_AGENTS.some(
    ({ person, flows }) =>
      flows.includes(flow) &&
      (person === by || AWAY.some((away) => away.person === by && away.standIn === person))
  )

/** The first call after this one is slow, so there is a call that was sent again. */
const LAST_WEEKS: Moment = [12, '08:00']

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
  TASK_PREPARED,
])

/** The acts on a task that a stand-in may do for the person. */
const BY_STAND_IN: ReadonlySet<string> = new Set([
  'claim',
  'complete',
  'decide',
  'send back',
  'prepare',
])

/** A change of a form or of a right, at its time. */
type Change = { readonly at: number; readonly run: () => void }

/** The log in memory, the directory that the history reads, and the worker's timers. */
class World {
  readonly operations: Operation[] = []
  readonly log: Event[] = []
  readonly pending = new Map<string, DueTimer>()
  readonly files = new Map<string, DemoFile>()
  readonly grants: Grant[] = []
  readonly #stored = new Map<string, StoredFile>()
  /** The events that belong to no submission, and those of each one: a long log is read by its parts. */
  readonly #shared: Event[] = []
  readonly #own = new Map<string, Event[]>()
  /** The timers that fired, with the time that each was set for. */
  readonly #fired = new Map<string, number>()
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
  setUp(slugOf: (key: FlowKey) => string): Pick<Replay, 'flows' | 'teams'> {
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
        scopes: ['org.grants', 'org.teams', 'org.impersonate', 'org.connectors'],
      },
      // As the first administrator of an installation has them (server/bootstrap.ts).
      ...[
        'flow.build',
        'instance.start',
        'instance.read',
        'instance.timeline',
        'task.reassign',
      ].map((scope) => ({ principal: steward, resource: '*', scopes: [scope] })),
      // The administrator makes new forms, so the grant covers a form that does not exist yet.
      {
        principal: steward,
        resource: 'flow:*',
        scopes: ['flow.build', 'flow.edit', 'flow.dryrun', 'instance.read', 'instance.timeline'],
      },
    ]
    for (const grant of orgGrants) this.#grant(grant, steward, deps)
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
      const definition = labelled(key, (flow.earlier?.definition ?? flow.definition)(this.#cast))
      const flowGrants = this.#grantsOf(flow, slug, definition.steps)
      for (const grant of flowGrants) this.#grant(grant, steward, deps)
      const owner = this.#cast.user(flow.owner)
      const own = flowGrants.filter((grant) => grant.principal === owner)
      const pushed = push(createFlow(slug), definition, deps, owner, own)
      this.#append(pushed.operation)
      this.#append(changeTitle(slug, flow.title, deps, owner))
      const published = publish(pushed.flow, deps, owner, own)
      this.#append(published.operation)
      this.#steps.set(slug, definition.steps)
      flows.push({ slug, title: flow.title })
      this.#later(key, slug, published.flow, owner, own)
    }
    this.#changes.push(
      ...this.#rightsLater(slugOf),
      ...this.#agentsLater(slugOf),
      ...AWAY.map((away) => this.#sets(away))
    )
    this.#changes.sort((a, b) => a.at - b.at)
    return { flows, teams }
  }

  /** What people changed about the forms and the rights in the middle of the history. */
  readonly #changes: Change[] = []

  /** The later version of a form, and the one that its owner has not published. */
  #later(key: FlowKey, slug: string, first: Flow, owner: string, own: readonly Grant[]): void {
    const flow: DemoFlow = FLOWS[key]
    let state = first
    const change = (moment: Moment, make: DemoFlow['definition'], publishes: boolean): void => {
      const at = timeOf(this.#input.now, moment)
      const run = (): void => {
        const deps = this.#depsAt(at)
        const definition = labelled(key, make(this.#cast))
        const pushed = push(state, definition, deps, owner, own)
        this.#append(pushed.operation)
        state = pushed.flow
        if (!publishes) return
        const published = publish(state, deps, owner, own)
        this.#append(published.operation)
        state = published.flow
        this.#steps.set(slug, definition.steps)
      }
      this.#changes.push({ at, run })
    }
    if (flow.earlier !== undefined) change(flow.earlier.until, flow.definition, true)
    if (flow.next !== undefined) change(TRAVEL_DRAFT, flow.next, false)
  }

  /**
   * The rights that changed in the last weeks (AC-2, I14): the team that no
   * longer approves a vendor, and the specialist who reads the contracts.
   */
  #rightsLater(slugOf: (key: FlowKey) => string): readonly Change[] {
    const steward = this.#cast.user(STEWARD)
    const scopes = ['approve', 'reject', 'send_back'].map((outcome) => `step.outcome:${outcome}`)
    const step = `flow:${slugOf('vendor')}/step:procurement_approval`
    const vendorAt = timeOf(this.#input.now, VENDOR_VERSION)
    const readerAt = timeOf(this.#input.now, NEW_READER)
    return [
      {
        at: vendorAt + 260_000,
        run: () => {
          const deps = this.#depsAt(vendorAt + 260_000)
          const director = { principal: this.#cast.user('angela'), resource: step, scopes }
          this.#grant(director, steward, deps)
          const team = { principal: this.#cast.team('procurement'), resource: step, scopes }
          this.#append(revokeGrant(team, steward, deps))
          const held = this.grants.findIndex((grant) => same(grant, team))
          if (held !== -1) this.grants.splice(held, 1)
        },
      },
      {
        at: readerAt,
        run: () => {
          const reader = {
            principal: this.#cast.user('linda'),
            resource: `flow:${slugOf('contract')}`,
            scopes: ['instance.read', 'instance.timeline'],
          }
          this.#grant(reader, steward, this.#depsAt(readerAt))
        },
      },
    ]
  }

  /** The agents of the people by the person, with the forms that each is for (S19). */
  readonly agents = new Map<
    string,
    { readonly id: string; readonly flows: ReadonlyMap<string, FlowKey>; lastUsedAt: number }
  >()
  /** How many decisions an agent had prepared, so that a few of them were changed. */
  #helped = 0
  /** Whether one of them was in the place of a person who is away (AS-8). */
  #helpedInPlace = false

  /** Three people make an agent, and each agent goes through what waits (AG-1, AG-4). */
  #agentsLater(slugOf: (key: FlowKey) => string): readonly Change[] {
    const run = timeOf(this.#input.now, AGENT_RUN)
    return [
      ...DEMO_AGENTS.map(({ person, name, flows, made }): Change => {
        const at = timeOf(this.#input.now, made)
        return {
          at,
          run: () => {
            const by = this.#cast.user(person)
            const id = uuidv7(at, this.#random)
            const slugs = new Map(flows.map((key) => [slugOf(key), key]))
            const result = makeAgent(
              this.#shared,
              id,
              by,
              {
                name,
                may: ['read', 'prepare'],
                flows: [...slugs.keys()],
                expiresAt: at + 300 * 86_400_000,
              },
              { now: at, longestMs: 365 * 86_400_000, hasFlow: () => true },
              this.#depsAt(at)
            )
            if (!result.accepted) throw new Error(`demo history: ${name}: ${result.reason}`)
            this.#append(result.operation)
            this.agents.set(by, { id, flows: slugs, lastUsedAt: at })
          },
        }
      }),
      { at: run, run: () => this.#prepareWaiting(run) },
    ]
  }

  /** What each agent prepared when it last went through the open requests of its person. */
  #prepareWaiting(at: number): void {
    for (const [person, agent] of this.agents) {
      agent.lastUsedAt = at
      let left = PER_RUN
      for (const id of this.#started) {
        const slug = this.#own.get(id)?.[0]?.payload.flow
        const flow = typeof slug === 'string' ? agent.flows.get(slug) : undefined
        if (left === 0 || flow === undefined) continue
        const log = this.#logOf(id)
        const instance = instanceOf(log, id)
        const step = instance?.currentStep
        if (instance === undefined || step === undefined || instance.submitted === false) continue
        // What it prepared already stays as it is, also when an answer changed since.
        if (log.some((event) => event.type === TASK_PREPARED && event.payload.instanceId === id)) {
          continue
        }
        // In the parts of a step a person has the ones that wait for them (WF-6).
        const round = currentRound(instance)
        const parts = round?.parts === undefined ? undefined : partsWaitingFor(round, person)
        const mine =
          (parts?.length ?? 0) > 0 ||
          instance.holder === person ||
          (parts === undefined &&
            instance.holder === undefined &&
            instance.assignees.some(
              (entry) => entry.step === step && entry.members.includes(person)
            )) ||
          this.#standsOn(instance, person, log, at)
        const proposal = mine
          ? proposalFor(flow, step, instance.values ?? {}, parts?.[0])
          : undefined
        if (proposal === undefined || instance.withdrawal !== undefined) continue
        this.#prepare(person, agent.id, instance, proposal, at)
        left -= 1
      }
    }
  }

  /** One proposal of an agent, through the release write path as its key would send it. */
  #prepare(
    person: string,
    agent: string,
    instance: ProjectedInstance,
    proposal: Proposal,
    wanted: number
  ): void {
    const { instanceId } = instance
    const log = this.#logOf(instanceId)
    const at = Math.max(wanted, (this.log.at(-1)?.at ?? 0) + 1)
    const acting = activeAgent(log, agent, at)
    if (acting === undefined) throw new Error(`demo history: the agent ${agent} ended`)
    const principal = { ...this.#personOf(person), agent: actingAgent(acting) }
    const payload = { instanceId, version: instance.version ?? 0, ...proposal }
    const id = uuidv7(at, this.#random)
    this.#append(this.#decide(principal, log, at, { id, type: TASK_PREPARED, payload }))
  }

  /** The agent of a person prepares: what they decided then, or its own proposal that they changed. */
  #prepareFor({ story, instanceId, like, at }: ScheduledAct, person: string, by: string): void {
    const agent = this.agents.get(by)
    const instance = instanceOf(this.#logOf(instanceId), instanceId)
    const step = instance?.currentStep
    if (agent === undefined || instance === undefined || step === undefined) return
    const own = proposalFor(story.flow, step, instance.values ?? {})
    if (own === undefined) return
    if (like === undefined) {
      this.#prepare(by, agent.id, instance, own, at)
      return
    }
    const values = like.values?.({
      id: this.#cast.user,
      date: (workdays) => dateOf(this.#input.now, workdays),
    })
    // A signature and a file are for the person, so the agent leaves those steps alone.
    if (Object.values(values ?? {}).some((value) => typeof value === 'object')) return
    const inPlace = by !== person
    if (instance.holder !== person) return
    if (inPlace ? this.#helpedInPlace : this.#helped >= DECIDED) return
    const changed = inPlace ? like.comment !== undefined : CHANGED.has(this.#helped)
    // What a person says in their own voice is not what an agent wrote for them.
    if (!changed && like.comment !== undefined) return
    if (inPlace) this.#helpedInPlace = true
    else this.#helped += 1
    this.#prepare(
      by,
      agent.id,
      instance,
      changed
        ? own
        : {
            outcome: like.outcome,
            because: own.because,
            ...(values === undefined ? {} : { values }),
          },
      at
    )
  }

  #personOf(id: string): ActingPrincipal {
    return {
      id,
      groups: [...this.#groups].filter(([, held]) => held.includes(id)).map(([group]) => group),
    }
  }

  /** What the server gives the resolver, from the memory of this world (ADR 0010). */
  #contextOf(log: readonly Event[], principal: ActingPrincipal, at: number): IntentContext {
    return {
      log,
      principal,
      grants: grantsFor(log, principal),
      grantsOf: (id) => grantsFor(log, this.#personOf(id)),
      resolver: (starter, data) =>
        resolverFor(starter, data, this.#teams, this.#groups, {
          managerOf: (person) => this.#managers.get(person),
        }),
      now: () => at,
      person: (id) => this.#personOf(id),
      files: this.#stored,
    }
  }

  /** Whether somebody has the open task of a request in the place of a person who is away (AS-8). */
  #standsOn(
    instance: ProjectedInstance,
    standIn: string,
    log: readonly Event[],
    at: number
  ): boolean {
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    if (definition === undefined) return false
    const rights = standInRights(
      awayAt(this.#shared, at),
      (id) => grantsFor(log, this.#personOf(id)),
      standIn
    )
    return actsFor(withStanding(instance, instance.flow, definition, rights), standIn) !== undefined
  }

  /** A person says when they are away. The worker's two messages follow at the ends of the period. */
  #sets(away: Away): Change {
    const at = timeOf(this.#input.now, away.set)
    const run = (): void => {
      const person = this.#cast.user(away.person)
      const id = uuidv7(at, this.#random)
      const payload = {
        change: 'set',
        standIn: this.#cast.user(away.standIn),
        from: dateOf(this.#input.now, away.from),
        until: dateOf(this.#input.now, away.until),
        note: away.note,
      }
      this.#append(
        this.#decide(this.#personOf(person), this.#shared, at, {
          id,
          type: ABSENCE_CHANGE_TYPE,
          payload,
        })
      )
      const absence = absencesOf(this.#shared).find((one) => one.id === id)
      if (absence === undefined) throw new Error('demo history: the log lost an absence')
      const { from, until } = absence
      const ends: readonly Change[] = [
        { at: from + 900, run: () => this.#append(this.#starts(absence, from + 900)) },
        {
          at: until + 900,
          run: () =>
            this.#append(
              periodEnded(absence, this.log, {
                clock: () => until + 900,
                ids: () => `absence:${id}:ended`,
              })
            ),
        },
      ]
      this.#changes.push(...ends)
      this.#changes.sort((a, b) => a.at - b.at)
    }
    return { at, run }
  }

  #starts(absence: Absence, at: number): Operation {
    const open = this.projected().flatMap((instance) => {
      const definition = publishedByHash(this.#shared, instance.definitionVersion)?.definition
      const owner = flowOwner(this.#shared, instance.flow) ?? ''
      return definition === undefined || instance.currentStep === undefined
        ? []
        : [{ instance, definition, owner }]
    })
    const id = `absence:${absence.id}:started:${absence.seq}`
    const deps = { clock: () => at, ids: () => id }
    return periodStarted(absence, open, awayAt(this.#shared, at), deps)
  }

  /**
   * Who does what the script says that a person did: their stand-in while they
   * are away, where the engine lets them, and nobody else (AS-8).
   */
  #actor(
    person: string,
    act: ScheduledAct['act'],
    instance: ProjectedInstance | undefined,
    log: readonly Event[],
    at: number
  ): string {
    if (instance === undefined) return person
    if (act.do === 'undo') {
      // Only the one who did it takes it back.
      const last = log.findLast((event) => UNDOABLE_TYPES.includes(event.type))
      return last !== undefined && standsForOf(last) === person ? (last.actor ?? person) : person
    }
    if (!BY_STAND_IN.has(act.do)) return person
    const absence = awayAt(this.#shared, at).find((one) => one.person === person)
    if (absence === undefined || !this.#standsOn(instance, absence.standIn, log, at)) return person
    return absence.standIn
  }

  /** What the engine makes of one intent, or an error that says why it refused. */
  #decide(
    principal: ActingPrincipal,
    log: readonly Event[],
    at: number,
    intent: {
      readonly id: string
      readonly type: string
      readonly payload: Readonly<Record<string, unknown>>
    }
  ): Operation {
    const result = resolveClientOperation(this.#contextOf(log, principal, at), { ...intent, at })
    if (!('operation' in result)) throw new Error(`${intent.type} was refused: ${result.error}`)
    return result.operation
  }

  #depsAt(at: number): OperationDeps {
    return { clock: () => at, ids: () => uuidv7(at, this.#random) }
  }

  #grant(grant: Grant, by: string, deps: OperationDeps): void {
    this.#append(addGrant(grant, by, deps))
    this.grants.push(grant)
  }

  /** Make every change that is due by a time. */
  changeUntil(time: number): void {
    while (this.#changes[0] !== undefined && this.#changes[0].at <= time) {
      const change = this.#changes.shift()
      if (change === undefined) break
      this.fireUntil(change.at)
      change.run()
    }
  }

  /** One act through the release write path, or an error that names the story. */
  act(scheduled: ScheduledAct, slug: string): void {
    this.changeUntil(scheduled.at)
    this.fireUntil(scheduled.at)
    const { story, act, instanceId } = scheduled
    const person = this.#cast.user('by' in act && act.by !== undefined ? act.by : story.by)
    const log = this.#logOf(instanceId)
    const instance = instanceOf(log, instanceId)
    const at = Math.max(scheduled.at, (this.log.at(-1)?.at ?? 0) + 1)
    const by = this.#actor(person, act, instance, log, at)
    if (act.do === 'prepare') {
      this.#prepareFor(scheduled, person, by)
      return
    }
    const { type, payload: written } = this.#intent(scheduled, slug, instance, by)
    const payload = this.#attached(written, slug, instanceId, instance, by, at)
    const id = uuidv7(at, this.#random)
    let operation: Operation
    try {
      operation = this.#decide(this.#personOf(by), log, at, {
        id,
        type,
        payload: { instanceId, ...payload },
      })
    } catch (error) {
      throw new Error(`demo history: "${story.name}", ${act.do}: ${(error as Error).message}`)
    }
    this.#append(operation)
    this.#call(operation, instanceId)
    if (act.do === 'start') this.#started.push(instanceId)
    this.#reschedule(operation, instanceId)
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
    instance: ProjectedInstance | undefined,
    by: string
  ): { readonly type: string; readonly payload: Record<string, unknown> } {
    const { story, act } = scheduled
    const version = instance?.version ?? 0
    const values = (make?: Story['values']): Record<string, JsonValue> =>
      make?.({
        id: this.#cast.user,
        date: (workdays) => dateOf(this.#input.now, workdays),
      }) ?? {}
    switch (act.do) {
      case 'prepare':
        throw new Error('demo history: an agent prepares with its key, not as its person')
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
            ...this.#seen(scheduled.instanceId, instance, by),
          },
        }
      case 'decide':
        return {
          type: STEP_DECIDED,
          payload: {
            version,
            outcome: act.outcome,
            ...(act.part === undefined ? {} : { part: act.part }),
            ...(act.comment === undefined ? {} : { comment: act.comment }),
          },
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

  /** The prepared decision that the person had in front of them, as the interface names it (AG-4). */
  #seen(
    instanceId: string,
    instance: ProjectedInstance | undefined,
    by: string
  ): { readonly prepared?: { readonly id: string } } {
    const found = this.#own
      .get(instanceId)
      ?.findLast(
        ({ type, payload }) =>
          type === TASK_PREPARED &&
          payload.forPerson === by &&
          payload.step === instance?.currentStep
      )
    return found === undefined ? {} : { prepared: { id: found.operationId } }
  }

  /** The calls that a completion makes (SE-7), as the worker records them: the first one had no answer in time. */
  readonly #calls: { readonly at: number; readonly record: Operation }[] = []
  #failed = false

  #call(operation: Operation, instanceId: string): void {
    const event: Event = { ...operation, operationId: operation.id, seq: this.log.length }
    for (const [index, entry] of outboxOfEvent(event).entries()) {
      if (parseCallName(entry.operation) === undefined) continue
      const recent = operation.at > timeOf(this.#input.now, LAST_WEEKS)
      const outcomes = recent && !this.#failed ? ['timeout', SENT_OUTCOME] : [SENT_OUTCOME]
      this.#failed ||= recent
      for (const [turn, outcome] of outcomes.entries()) {
        // The worker waits ten seconds for an answer, and half a minute before it calls again.
        const at = operation.at + (outcomes.length === 1 ? 1900 : turn === 0 ? 11_400 : 43_100)
        const { step } = entry.payload
        this.#calls.push({
          at,
          record: callRecord(`call:${operation.id}:${index}:${turn + 1}`, {
            instanceId,
            ...(typeof step === 'string' ? { step } : {}),
            operation: entry.operation,
            time: at,
            outcome,
          }),
        })
      }
    }
  }

  /** Record every call that was made by a time. */
  #callUntil(time: number): void {
    while (this.#calls[0] !== undefined && this.#calls[0].at <= time) {
      const call = this.#calls.shift()
      if (call === undefined) break
      const at = Math.max(call.at, (this.log.at(-1)?.at ?? 0) + 1)
      if (at > time) return
      this.#append({ ...call.record, at })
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
      this.#callUntil(due === undefined ? time : Math.min(time, due.fireAt))
      if (due === undefined) return
      this.pending.delete(due.id)
      this.#fired.set(due.id, due.fireAt)
      const at = Math.min(time, Math.max(due.fireAt + 400, (this.log.at(-1)?.at ?? 0) + 1))
      const membership = (principal: string): readonly string[] =>
        this.#groups.get(principal) ?? this.#teams.get(principal) ?? []
      const labels = Array.isArray(due.payload.adds) ? (due.payload.adds as string[]) : []
      const part = typeof due.payload.part === 'string' ? due.payload.part : undefined
      const added =
        due.kind === 'escalation' ? assigneesAddedBy(due.step, labels, membership, part) : []
      const instance = instanceOf(this.#logOf(due.instanceId), due.instanceId)
      const away = awayAt(this.#shared, at)
      const entries = this.#timerEmails(due, instance)
      // Whoever stands in for somebody hears of their late task too, as from the worker (AS-8).
      const outbox =
        instance === undefined || away.length === 0
          ? entries
          : copiedToStandIns(entries, (person) => waitsByName(instance, person), {
              away,
              flow: instance.flow,
              ...(instance.starter === undefined ? {} : { starter: instance.starter }),
            })
      const operation = timerFiredOperation(due, at, added, outbox)
      this.#append(operation)
      this.#remindAgain(due)
    }
  }

  /** The timer of a part tells everybody who has not decided on it, as the worker does (WF-6, SE-3). */
  #timerEmails(due: DueTimer, instance: ProjectedInstance | undefined): readonly OutboxEntry[] {
    const entry = timerEntry(due)
    if (due.payload.part === undefined) return [entry]
    return timerMails(entry, instance && currentRound(instance))
  }

  /** A step without a deadline keeps reminding (SE-3). */
  #remindAgain(fired: DueTimer): void {
    const instance = instanceOf(this.#logOf(fired.instanceId), fired.instanceId)
    const whole = instance === undefined ? undefined : this.#stepOf(instance)
    const { part } = fired.payload
    const step =
      whole &&
      stepOfPart(
        whole,
        whole.parts?.find(({ key }) => key === part)
      )
    if (fired.kind !== 'reminder' || step === undefined || step.deadlineMinutes !== undefined)
      return
    const occurrence = Number(fired.payload.occurrence)
    const since = fired.fireAt - occurrence * (step.reminderMinutes ?? 0) * 60_000
    const next = nextReminderTimer(
      step,
      {
        instance: fired.instanceId,
        since,
        ...(typeof fired.payload.to === 'string' ? { to: fired.payload.to } : {}),
        ...(typeof part === 'string' ? { part } : {}),
      },
      occurrence + 1
    )
    if (next !== undefined) this.#arm(next, fired.instanceId, step.key, since)
  }

  /** Keep the timers as the projection keeps them (server/db.ts, SE-5): a change of task cancels and arms again. */
  #reschedule(operation: Operation, instanceId: string): void {
    if (operation.type === STEP_DECIDED) this.#settleParts(instanceId)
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
    const settings = {
      instance: instanceId,
      since: operation.at,
      ...(to === undefined ? {} : { to }),
    }
    const timers = timersOfParts(step, settings, waitingParts(instance))
    for (const timer of timers) this.#arm(timer, instanceId, step.key, operation.at)
  }

  /** A part that has approved waits for nobody, so its timers stop (WF-6, SE-5). */
  #settleParts(instanceId: string): void {
    const instance = instanceOf(this.#logOf(instanceId), instanceId)
    const waiting = instance === undefined ? [] : waitingParts(instance)
    for (const timer of [...this.pending.values()]) {
      const { part } = timer.payload
      if (timer.instanceId !== instanceId || typeof part !== 'string') continue
      if (!waiting.includes(part)) this.pending.delete(timer.id)
    }
  }

  /** Arm one timer. A timer that fired once never fires again (I3); one of a later round is another one. */
  #arm(scheduled: ScheduledTimer, instanceId: string, step: string, since: number): void {
    const fired = this.#fired.get(sideEffectKey(scheduled.entry))
    const timer =
      fired === undefined || fired === scheduled.fireAt ? scheduled : inNewRound(scheduled, since)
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

  /** Every submission as the log leaves it. */
  projected(): readonly ProjectedInstance[] {
    return this.#started.flatMap((id) => instanceOf(this.#logOf(id), id) ?? [])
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
      for (const target of [...targetsOf(step), ...escalationTargetsOf(step)]) {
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

/** The parts of the open step that nobody has finished (WF-6); none on a step without parts. */
function waitingParts(instance: ProjectedInstance): readonly string[] {
  const round = currentRound(instance)
  if (round === undefined) return []
  return partStates(round).flatMap(({ key, state }) => (state === 'waiting' ? [key] : []))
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
