import type { JsonValue } from '../engine/definition.js'
import { and } from '../engine/wording.js'
import {
  type Agent,
  type AgentPermission,
  type AuditEntry,
  createAgent,
  endAgent,
  endAnyAgent,
  type InstanceView,
  listAgents,
  listMyAgents,
  type PreparedDecision,
  type PreparedReason,
  readAgentActivity,
} from '../interface/client/client.js'
import { type Args, flag, has, optionalFlag, report, required } from './args.js'
import { AGENT_KEY_ENV, openSession, postIntent, type RemoteSession } from './remote.js'

// Issue #315, S19, AG-1 to AG-5, DX-3, I12: a person makes a key for an agent,
// reads what it did and ends it, and an agent prepares a decision with its key.
// The server says what each may do (A9): the CLI only passes on what it answers.

const USAGE = {
  add: 'agent add "<name>" --may <permission[,permission]> --flow <slug> [--flow <slug>]... --days <n>',
  list: 'agent list [--all]',
  end: 'agent end <name or id> [--all]',
  activity: 'agent activity <name or id> [--limit <n>]',
  prepare:
    'task prepare <id> --outcome <outcome> [--part <part>] --because <field or sentence> [--because ...]... [--comment <text>] [--data <file>] [--set <field>=<value>]...',
  setAside: 'task set-aside <id> [--agent <name>] [--part <part>]',
} as const

const DAY_MS = 86_400_000

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** The forms of a key in words. `*` also counts the forms that the person gets later. */
const formsOf = (flows: readonly string[]): string =>
  flows.includes('*') ? 'every form' : and(flows)

function agentLine(agent: Agent, withPerson: boolean): string {
  return [
    agent.name,
    ...(withPerson ? [agent.person.displayName] : []),
    agent.may.join(','),
    formsOf(agent.flows),
    agent.lastUsedAt === undefined
      ? 'never used'
      : `last used ${new Date(agent.lastUsedAt).toISOString()}`,
    agent.state === 'ended'
      ? `ended ${day(agent.endedAt ?? 0)}`
      : `${agent.state === 'expired' ? 'ended' : 'ends'} ${day(agent.expiresAt)}`,
    agent.id,
  ].join('  ')
}

/** The agent that a person names: by its id, or by its name among the ones that still stand. */
function agentOf(agents: readonly Agent[], named: string): Agent {
  const byId = agents.find((agent) => agent.id === named)
  if (byId !== undefined) return byId
  const same = agents.filter((agent) => agent.name === named)
  const standing = same.filter((agent) => agent.state !== 'ended')
  const found = standing.length > 0 ? standing : same
  if (found.length > 1) {
    throw new Error(
      `more than one agent has the name ${named}; give its id: ${found
        .map((agent) => `${agent.id} (${agent.person.displayName})`)
        .join(', ')}`
    )
  }
  const [agent] = found
  if (agent === undefined) throw new Error(`there is no agent ${named}`)
  return agent
}

/** One line of what an agent did, as the audit log says it (AG-2). */
function activityLine(entry: AuditEntry): string {
  return `${entry.seq}  ${new Date(entry.at).toISOString()}  ${entry.action}  ${entry.target.label}`
}

/** The `agent` group (S19): a person's own agents, and with `--all` everybody's for an administrator. */
export async function runAgentGroup(
  action: string | undefined,
  name: string | undefined,
  args: Args,
  json: boolean,
  server: string,
  env: NodeJS.ProcessEnv
): Promise<number> {
  const all = has(args, '--all')
  const listed = () => (all ? listAgents() : listMyAgents())
  if (action === 'add') {
    const label = required(name, USAGE.add)
    const may = flag(args, '--may', USAGE.add)
      .split(',')
      .map((permission) => permission.trim())
      .filter((permission) => permission !== '')
    const flows = args.flags.get('--flow') ?? []
    if (flows.length === 0) {
      throw new Error(`name the forms with --flow, or --flow '*' for every form: ${USAGE.add}`)
    }
    const days = Number(flag(args, '--days', USAGE.add))
    if (!Number.isInteger(days) || days < 1) {
      throw new Error(`--days is a whole number of days: usage is ${USAGE.add}`)
    }
    await openSession(server, env)
    const made = await createAgent({
      name: label,
      may: may as AgentPermission[],
      flows,
      expiresAt: Date.now() + days * DAY_MS,
    })
    report(
      json,
      { ok: true, ...made },
      [
        `made ${made.agent.name}: it may ${and(made.agent.may)} on ${formsOf(made.agent.flows)} until ${day(made.agent.expiresAt)}`,
        `key: ${made.key}`,
        `This is the only time that you see the key. The agent sets it as ${AGENT_KEY_ENV}.`,
      ].join('\n')
    )
    return 0
  }
  if (action === 'list') {
    await openSession(server, env)
    const { enabled, agents } = await listed()
    const lines = agents.map((agent) => agentLine(agent, all))
    if (!enabled) lines.unshift('agents are off on this server: no key works')
    report(json, { ok: true, enabled, agents }, lines.join('\n') || 'no agents')
    return 0
  }
  if (action === 'end') {
    const named = required(name, USAGE.end)
    await openSession(server, env)
    const agent = agentOf((await listed()).agents, named)
    await (all ? endAnyAgent(agent.id) : endAgent(agent.id))
    report(
      json,
      { ok: true, agent: { id: agent.id, name: agent.name } },
      `ended ${agent.name}; its key no longer works`
    )
    return 0
  }
  if (action === 'activity') {
    const named = required(name, USAGE.activity)
    const limit = Number(optionalFlag(args, '--limit') ?? 50)
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`the limit must be a positive integer: usage is ${USAGE.activity}`)
    }
    await openSession(server, env)
    const agent = agentOf((await listMyAgents()).agents, named)
    const { items } = await readAgentActivity(agent.id, undefined, limit)
    report(
      json,
      { ok: true, agent: { id: agent.id, name: agent.name }, items },
      items.map(activityLine).join('\n') || `${agent.name} did nothing yet`
    )
    return 0
  }
  throw new Error(`unknown agent command: ${action ?? ''}`.trim())
}

/* ---- Prepared decisions ------------------------------------------------------------ */

/** A reason is a field when it is one word, and a sentence when it is more (AG-4). */
function reasonOf(text: string): PreparedReason {
  return /^[\w.-]+$/.test(text) ? { field: text } : { text }
}

/** `task prepare <id>`: what the agent proposes to its person for the open step (AG-4). */
export async function prepareTask(
  current: RemoteSession,
  view: InstanceView,
  values: Record<string, unknown>,
  args: Args,
  json: boolean
): Promise<number> {
  const outcome = flag(args, '--outcome', USAGE.prepare)
  const because = (args.flags.get('--because') ?? []).map(reasonOf)
  if (because.length === 0) {
    throw new Error(`say what it rests on with --because: usage is ${USAGE.prepare}`)
  }
  const comment = optionalFlag(args, '--comment')
  const part = optionalFlag(args, '--part')
  const event = await postIntent(current, 'task.prepared@1', {
    instanceId: view.instanceId,
    version: view.version,
    outcome,
    ...(part === undefined ? {} : { part }),
    because,
    ...(comment === undefined ? {} : { comment }),
    ...(Object.keys(values).length === 0 ? {} : { values }),
  })
  report(
    json,
    { ok: true, event },
    `prepared ${outcome} on ${view.instanceId}${inSeat(event.payload, view.names)} for ${current.principal.displayName}; they decide`
  )
  return 0
}

/** `task set-aside <id>`: the person drops what was prepared for them (AG-4). */
export async function setAside(
  current: RemoteSession,
  view: InstanceView,
  args: Args,
  json: boolean
): Promise<number> {
  const named = optionalFlag(args, '--agent')
  const part = optionalFlag(args, '--part')
  const mine = preparedForMe(current, view).filter(
    (one) =>
      (named === undefined || one.agent.name === named || one.agent.id === named) &&
      (part === undefined || one.part === part)
  )
  if (mine.length === 0) throw new Error('nothing is prepared for you on this step')
  const events = []
  for (const { id } of mine) {
    events.push(
      await postIntent(current, 'task.prepared-dismissed@1', {
        instanceId: view.instanceId,
        prepared: id,
      })
    )
  }
  const names = and([...new Set(mine.map(({ agent }) => agent.name))])
  report(json, { ok: true, events }, `set aside what ${names} prepared on ${view.instanceId}`)
  return 0
}

/** What agents prepared for this person on the open step, the newest first. */
function preparedForMe(
  { principal }: RemoteSession,
  { prepared = [] }: InstanceView
): readonly PreparedDecision[] {
  return prepared.filter(({ forPerson }) => forPerson === principal.id)
}

/** The newest one for the decision that the person makes now: on the part that they name, or their only one (WF-6). */
function newestForMe(
  current: RemoteSession,
  view: InstanceView,
  part: string | undefined
): PreparedDecision | undefined {
  const { myParts = [] } = view
  const meant = part ?? (myParts.length === 1 ? myParts[0]?.key : undefined)
  return preparedForMe(current, view).find((one) => one.part === meant)
}

/** " for legal", " for Eleanor Whitcombe", " for Eleanor Whitcombe (legal)": whose decision an event is about. */
export function inSeat(
  { part, standsFor }: Readonly<Record<string, unknown>>,
  names: Readonly<Record<string, string>> = {}
): string {
  if (typeof standsFor !== 'string') return typeof part === 'string' ? ` for ${part}` : ''
  return ` for ${names[standsFor] ?? standsFor}${typeof part === 'string' ? ` (${part})` : ''}`
}

/**
 * The prepared decision that a person has in front of them when they decide
 * (AG-4). The record says which one it was, also when they decide otherwise.
 */
export function preparedHere(
  current: RemoteSession,
  view: InstanceView,
  part?: string
): { readonly prepared?: { readonly id: string } } {
  const newest = newestForMe(current, view, part)
  return newest === undefined ? {} : { prepared: { id: newest.id } }
}

/**
 * The comment and the answers of the newest prepared decision, for
 * `--use-prepared`. The person still names the outcome themselves (I16).
 */
export function usePrepared(
  current: RemoteSession,
  view: InstanceView,
  part?: string
): { readonly comment?: string; readonly values: Record<string, unknown> } {
  const newest = newestForMe(current, view, part)
  if (newest === undefined) {
    throw new Error(
      part === undefined && (view.myParts ?? []).length > 1
        ? 'name the part that you decide for with --part'
        : 'nothing is prepared for you on this step'
    )
  }
  if (newest.outdated) {
    throw new Error(
      `what ${newest.agent.name} prepared is out of date: ${and(newest.changedFields ?? []) || 'an answer'} changed since; decide without --use-prepared`
    )
  }
  return { comment: newest.comment, values: { ...newest.values } }
}

/** The lines of `task show` about prepared decisions: who, for whom, what and why. */
export function preparedLines({
  prepared = [],
  fields,
  names = {},
}: InstanceView): readonly string[] {
  const labels = new Map(fields.map((field) => [field.key, field.label ?? field.key]))
  return prepared.flatMap((one) => [
    `  prepared by ${one.agent.name} for ${one.forPerson}` +
      (one.standsFor === undefined
        ? ''
        : ` in the place of ${names[one.standsFor] ?? one.standsFor}`) +
      (one.part === undefined ? '' : ` (${one.part})`) +
      `, not decided: ${one.outcome}` +
      (one.comment === undefined ? '' : `: "${one.comment}"`) +
      (one.outdated
        ? ` (out of date: ${and(one.changedFields ?? []) || 'an answer'} changed since)`
        : ''),
    ...Object.entries(one.values ?? {}).map(
      ([key, value]) =>
        `    would set ${labels.get(key) ?? key} to ${JSON.stringify(value as JsonValue)}`
    ),
    ...one.because.map(({ field, text }) =>
      field === undefined ? `    because "${text}"` : `    because of ${labels.get(field) ?? field}`
    ),
  ])
}
