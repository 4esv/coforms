// AC-1, AC-2, ID-5, ID-6, I8, I10: two answers for the people who give rights
// away: what one person may do on one form and why, and what happens to the work
// of a person who leaves, before it happens. Neither changes anything.

import type { Hono } from 'hono'
import { accessOf, ownedBy } from '../engine/access.js'
import { agentState } from '../engine/agents.js'
import { authorize, type Grant } from '../engine/authorize.js'
import { publishedFlow } from '../engine/flow.js'
import { grantsOf } from '../engine/grants.js'
import { currentRound } from '../engine/group.js'
import type { Log } from '../engine/operation.js'
import { stepName } from '../engine/wording.js'
import { readOpenWorkOf } from './board.js'
import {
  isClearedSeedRecord,
  listFlowSummaries,
  type Principal,
  principalById,
  readDisplayNames,
  readLog,
} from './db.js'
import { directoryUser, listDirectoryGroups, listDirectoryUsers } from './directory.js'
import type { Door } from './door.js'
import { grantsFor, teamsHeldBy } from './intents.js'
import { readerOf } from './reader.js'
import { readRequests } from './requests.js'
import { rightsNow } from './standing.js'
import { DeprovisionRefused, decideDeprovision, openAgentsOf } from './sync.js'

export function mountAccess(app: Hono, door: Door): void {
  const { pool, config } = door

  /** The person that a question is about, from the profile cache or the directory. */
  const personOf = async (id: string): Promise<Principal | undefined> => {
    const known = await principalById(pool, id)
    if (known !== undefined) return known
    const user = await directoryUser(config, id)
    if (user === undefined) return undefined
    const groups = (await listDirectoryGroups(config)).filter((group) =>
      group.members.some((member) => member.id === id)
    )
    return { id, displayName: user.displayName, groups: groups.map((group) => group.id) }
  }

  app.get('/api/v1/admin/access', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const [id, slug] = [c.req.query('person')?.trim(), c.req.query('flow')?.trim()]
    if (!id || !slug) return c.json({ error: 'name a person and a flow' }, 400)
    const wanted = id === 'me' ? principal.id : id
    const log = await readLog(pool)
    const own = grantsFor(log, principal)
    const administers = authorize(own, 'org.grants', 'org')
    // Everybody may ask it about themselves.
    if (wanted !== principal.id && !administers) {
      return c.json({ error: 'the access of another person requires org.grants on org' }, 403)
    }
    const person = await personOf(wanted)
    const flow = (await isClearedSeedRecord(pool, 'flow', slug))
      ? undefined
      : (await listFlowSummaries(pool)).find((each) => each.slug === slug)
    if (person === undefined || flow === undefined) {
      return c.json({ error: 'there is no such person or no such form' }, 404)
    }
    const access = accessOf(
      { id: person.id, groups: person.groups, teams: teamsHeldBy(log, person) },
      slug,
      publishedFlow(log, slug)?.definition,
      grantsFor(log, person)
    )
    // A form that the caller neither reads nor works on is not there for them (I8).
    const known =
      administers ||
      access.abilities.some(({ allowed }) => allowed) ||
      access.steps.some(
        ({ assigned, outcomes }) => assigned === 'yes' || outcomes.some(({ allowed }) => allowed)
      )
    if (!known) return c.json({ error: 'there is no such person or no such form' }, 404)
    const groups = await listDirectoryGroups(config).catch(() => [])
    const names = new Map(groups.map((group) => [group.id, group.name]))
    const named = (sources: (typeof access.abilities)[number]['sources']) =>
      sources.map(({ via, principal: holder, resource }) => ({
        via,
        principal: {
          id: holder,
          displayName: via === 'person' ? person.displayName : (names.get(holder) ?? holder),
        },
        resource,
      }))
    return c.json({
      person: { id: person.id, displayName: person.displayName },
      flow: { slug, title: flow.title ?? slug },
      abilities: access.abilities.map((ability) => ({
        ...ability,
        sources: named(ability.sources),
      })),
      steps: access.steps.map(({ targets: _targets, ...step }) => ({
        ...step,
        outcomes: step.outcomes.map((outcome) => ({ ...outcome, sources: named(outcome.sources) })),
      })),
    })
  })

  app.get('/api/v1/admin/users/:id/deactivation', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const log = await readLog(pool)
    const grants = grantsFor(log, principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the preview of a deactivation requires org.grants on org' }, 403)
    }
    const person = await personOf(c.req.param('id'))
    if (person === undefined) return c.json({ error: 'there is no such person' }, 404)
    return c.json(await preview(person, principal, log, grants))
  })

  async function preview(
    person: Principal,
    principal: Principal,
    log: Log,
    grants: readonly Grant[]
  ) {
    const [requests, flows, work, users] = await Promise.all([
      readRequests(pool),
      listFlowSummaries(pool),
      readOpenWorkOf(pool, person.id),
      listDirectoryUsers(config).catch(() => []),
    ])
    let refused: string | undefined
    let held: ReadonlySet<string> = new Set()
    let deciding: ReadonlySet<string> = new Set()
    try {
      // The decision that the deactivation itself would make, and nothing written.
      const decided = await decideDeprovision(pool, config, person.id, Date.now(), {
        actor: principal.id,
        grants,
      })
      held = new Set(decided.held.map((instance) => instance.instanceId))
      deciding = new Set(
        decided.held.filter((one) => currentRound(one) !== undefined).map((one) => one.instanceId)
      )
      if (!decided.result.accepted) refused = decided.result.reason
    } catch (error) {
      if (!(error instanceof DeprovisionRefused)) throw error
      refused = error.message
    }
    const standing = await rightsNow(pool, log, Date.now(), principal.id)
    const reader = readerOf(principal, log, standing)
    const tasks = work
      .filter(({ instanceId, others }) => held.has(instanceId) || others === 0)
      .flatMap(({ instanceId, step, others }) => {
        const entry = requests.get(instanceId)
        if (entry === undefined) return []
        // An administrator who may not read a request learns that it is there, and not what it is about.
        const readable = requests.mayRead(reader, instanceId)
        const flow = publishedFlow(log, entry.flow)
        return [
          {
            request: {
              id: instanceId,
              number: entry.number,
              flowSlug: entry.flow,
              flowTitle: requests.titleOf(entry.flow),
              ...(readable ? { subject: requests.subjectFor(reader, instanceId) } : {}),
            },
            step,
            stepLabel: stepName(flow?.definition, step),
            role: deciding.has(instanceId)
              ? 'decides'
              : held.has(instanceId)
                ? 'holds'
                : 'may-take',
            // Nobody else can take it: it needs a new assignee before the person leaves.
            others,
          },
        ]
      })
      .sort((a, b) => a.others - b.others || a.request.number.localeCompare(b.request.number))
    const drafts = [...requests.all()].filter(
      (entry) => entry.starter === person.id && !entry.submitted && entry.status === 'draft'
    )
    const names = await readDisplayNames(pool, [person.id])
    return {
      person: { id: person.id, displayName: names.get(person.id) ?? person.displayName },
      ...(refused === undefined ? {} : { refused }),
      tasks,
      drafts: drafts.length,
      forms: ownedBy(
        person.id,
        grantsOf(log),
        flows.map(({ slug }) => slug)
      ).map(({ slug, alone }) => ({ slug, title: requests.titleOf(slug), onlyOwner: alone })),
      teams: teamsHeldBy(log, person),
      reports: users.filter((user) => user.managerId === person.id).length,
      agents: openAgentsOf(log, person.id)
        .filter((agent) => agentState(agent, Date.now()) === 'active')
        .map(({ id, name }) => ({ id, name })),
    }
  }
}
