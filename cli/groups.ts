import { randomUUID } from 'node:crypto'
import { createWriteStream, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { conditionText } from '../engine/cases.js'
import { isTsNode, tsNodeText } from '../engine/condition.js'
import { type FlowDefinition, type JsonValue, parse, serialize } from '../engine/definition.js'
import { minutesOfDuration } from '../engine/duration.js'
import { classifyChange } from '../engine/edit.js'
import { flowWarnings } from '../engine/transitions.js'
import { versionDiff } from '../engine/version.js'
import { and, preparedBy, through } from '../engine/wording.js'
import {
  type Absence,
  type Conversation,
  createAbsence,
  createFlow,
  createOwnAbsence,
  type DirectoryUser,
  type DryRunResult,
  deprovisionUser,
  dryRunFlow,
  endAbsence,
  endOwnAbsence,
  exportFlowUrl,
  type FlowPerformance,
  type InstanceView,
  listAbsences,
  listFiles,
  listInstanceReaders,
  listInstances,
  listOwnAbsences,
  listUsers,
  type NewAbsence,
  type PerformanceTimes,
  type PersonRef,
  publishFlow,
  RequestRefused,
  readComments,
  readDraft,
  readFlow,
  readFlowGrants,
  readFlowPerformance,
  readInbox,
  readInstanceTimeline,
  readLog,
  renameFlow,
  type Submission,
  type SubmissionFilter,
  searchStandIns,
} from '../interface/client/client.js'
import {
  inSeat,
  preparedHere,
  preparedLines,
  prepareTask,
  runAgentGroup,
  setAside,
  usePrepared,
} from './agents.js'
import { type Args, flag, has, optionalFlag, report, required } from './args.js'
import { download, filesText, withUploads } from './files.js'
import { FLOW_SUFFIX, readFlowFile, slugOfFile } from './flowfile.js'
import { typesOf } from './flowtypes.js'
import {
  type Credential,
  credentialsPath,
  demoLogin,
  deviceLogin,
  passwordLogin,
  rememberServer,
  removeCredential,
  writeCredential,
} from './login.js'
import { partLines, partsText, skippedPartsOf } from './parts.js'
import {
  currentInstance,
  openSession,
  operationId,
  postIntent,
  type RemoteSession,
  serverOf,
} from './remote.js'
import { valuesOf } from './set.js'

// Issue #258, DX-3, I12, ADR 0010: the command groups that work against the
// server. `login` and `logout` keep the credential; `flow` pushes, pulls,
// publishes and diffs through the flow API; `grant`, `instance`, `task`,
// `undo` and `log` post the client intents of STORIES.md and read the public
// reads. Each command reads what it needs from the server, posts one intent
// and reports what the server answered. The engine decides everything
// (A9): the CLI holds no state transition and no authorization.

/** The usage of a command group, as the error of a missing argument names it. */
const USAGE = {
  login:
    'login [--server <url>] [--username <name> --password <secret> | --as <demo person> [--demo-key <key>]]',
  grantAdd: 'grant add <principal> <scope[,scope]> <resource>',
  grantList: 'grant list <resource>',
  grantRevoke: 'grant revoke <principal> <scope[,scope]> <resource>',
  instanceStart: 'instance start <slug> --data <file>',
  instanceEdit: 'instance edit <id> [--data <file>] [--set <field>=<value>]...',
  instanceSubmit: 'instance submit <id> [--data <file>] [--set <field>=<value>]...',
  instanceFiles: 'instance files <id>',
  instanceFile: 'instance file <id> <field> [--output <file>]',
  instanceRedact: 'instance redact-file <id> <field> --reason <text>',
  instanceList: 'instance list [--flow <slug>] [--state <state>] [--step <key>] [--overdue]',
  instanceShow: 'instance show <id>',
  instanceComment:
    'instance comment <id> "<text>" [--about field:<key>|step:<key>] [--reply-to <comment>] [--private]',
  instanceComments: 'instance comments <id>',
  instanceTimeline: 'instance timeline <id> [--with-changes]',
  instanceWithdraw: 'instance withdraw <id> --reason <text>',
  instanceCancel: 'instance cancel <id> --reason <text>',
  instanceUndo: 'instance undo <id>',
  taskList: 'task list [--available | --mine | --started]',
  taskShow: 'task show <id>',
  taskClaim: 'task claim <id>',
  taskComplete:
    'task complete <id> --outcome <outcome> [--data <file>] [--set <field>=<value>]... [--comment <text>] [--to <step> [--part <part>]] [--use-prepared]',
  taskDecide:
    'task decide <id> --outcome <outcome> [--part <part>] [--comment <text>] [--use-prepared]',
  taskTakeover: 'task takeover <id> --reason <text>',
  taskRelease: 'task release <id> [--reason <text>]',
  taskReassign:
    'task reassign <id> --to <principal> --reason <text> [--from <principal>] [--part <part>]',
  awaySet:
    'away set --from <day> --until <day> --stand-in <person> [--form <slug>]... [--note <text>] [--person <person> --reason <text>]',
  awayShow: 'away show [--person <person>]',
  awayEnd: 'away end [<id>] [--person <person> --reason <text>]',
  undo: 'undo <event-seq> --instance <id> --reason <text>',
  log: 'log [--instance <id>] [--limit <n>]',
  adminDeprovision: 'admin deprovision <user-id>',
  flowPull: 'flow pull <slug>',
  flowPush: 'flow push <file>',
  flowPublish: 'flow publish <slug>',
  flowRename: 'flow rename <slug> "<title>"',
  flowTypes: 'flow types <slug | flow file> [--version <v|draft>] [--out <file>]',
  flowDiff: 'flow diff <slug> --from <v|draft> --to <v|draft>',
  flowDryRun:
    'flow dry-run <slug> --data <file> [--version <v|draft>] [--as <person>] [--advance <P1D|PT4H>]',
  flowPerformance: 'flow performance <slug> [--from <day>] [--to <day>] [--version <v>]',
  flowExport:
    'flow export <slug> --out <file.csv> [--from <day>] [--to <day>] [--version <v>] [--state <state>]',
} as const

/** The `agent` group (S19): the keys of a person's agents. */
export async function runAgents(
  action: string | undefined,
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv
): Promise<number> {
  return runAgentGroup(action, name, args, json, requireServer(args, env), env)
}

/** The server of a command that needs one, or the message that says how to sign in. */
function requireServer(args: Args, env: NodeJS.ProcessEnv): string {
  const server = serverOf(args.flags, env)
  if (server === undefined) {
    throw new Error('no server: run coforms login --server <url>, or set COFORMS_SERVER')
  }
  return server
}

/**
 * Sign in (S01, ID-6): the device flow, a username and a password when both
 * are given, or one person of a demo server with `--as` (ID-7).
 */
export async function runLogin(args: Args, json: boolean, env: NodeJS.ProcessEnv): Promise<number> {
  const server = requireServer(args, env)
  const username = optionalFlag(args, '--username')
  const password = optionalFlag(args, '--password')
  if ((username === undefined) !== (password === undefined)) {
    throw new Error(`a scripted sign-in needs both: usage is ${USAGE.login}`)
  }
  const person = optionalFlag(args, '--as')
  const key = optionalFlag(args, '--demo-key') ?? env.COFORMS_DEMO_KEY
  const now = () => Date.now()
  let credential: Credential
  if (person !== undefined) {
    credential = await demoLogin({
      server,
      person,
      fetch,
      now,
      ...(key === undefined || key === '' ? {} : { key }),
    })
  } else if (username !== undefined && password !== undefined) {
    credential = await passwordLogin({ server, username, password, fetch, now })
  } else {
    credential = await deviceLogin({
      server,
      fetch,
      now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      write: (line) => process.stderr.write(`${line}\n`),
    })
  }
  const path = credentialsPath(env)
  writeCredential(path, server, credential)
  rememberServer(path, server)
  const session = await openSession(server, env)
  report(
    json,
    { ok: true, server, principal: session.principal },
    `signed in to ${server} as ${session.principal.displayName} (${session.principal.id})`
  )
  return 0
}

/** Forget the credential of the server (ADR 0012). */
export function runLogout(args: Args, json: boolean, env: NodeJS.ProcessEnv): number {
  const server = requireServer(args, env)
  removeCredential(credentialsPath(env), server)
  report(json, { ok: true, server }, `signed out of ${server}`)
  return 0
}

/** Open the session of the server a command names. */
async function session(args: Args, env: NodeJS.ProcessEnv): Promise<RemoteSession> {
  return openSession(requireServer(args, env), env)
}

/** The scopes of a grant command: a comma-separated list. */
function scopesOf(value: string): readonly string[] {
  const scopes = value
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope !== '')
  if (scopes.length === 0) throw new Error('a grant needs at least one scope')
  return scopes
}

/** The slug of a flow resource (`flow:<slug>` or `flow:<slug>/step:<key>`), for the grants read. */
function flowOfResource(resource: string): string {
  const match = /^flow:([^/]+)(?:\/step:[^/]+)?$/.exec(resource)
  if (match === null) {
    throw new Error(
      `grant list reads the grants of a flow: the resource is flow:<slug> or flow:<slug>/step:<key>`
    )
  }
  return match[1]
}

/**
 * `admin deprovision <user-id>` (ID-5, #267): deprovision one directory user
 * through the API. The server disables the account and the engine returns
 * every task the person held to the pool, with the reason on the log; the
 * command reports what was released. It needs `org.grants`.
 */
export async function runAdminDeprovision(
  id: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv
): Promise<number> {
  const user = required(id, USAGE.adminDeprovision)
  await session(args, env)
  const result = await deprovisionUser(user)
  const released = result.released.map((task) => `${task.instanceId} (${task.step})`).join(', ')
  report(
    json,
    { ok: true, ...result },
    result.alreadyDeprovisioned === true
      ? `${user} was already deprovisioned; nothing changed`
      : `deprovisioned ${user}; returned ${result.released.length} task(s) to the pool${released === '' ? '' : `: ${released}`}`
  )
  return 0
}

/** The `grant` group (S02, AC-1, AC-2): add, list and revoke through the grant intent and the grants read. */
export async function runGrantGroup(
  action: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv
): Promise<number> {
  const [, , principal, scopes, resource] = args.positionals
  if (action === 'list') {
    const target = required(principal, USAGE.grantList)
    await session(args, env)
    const grants = (await readFlowGrants(flowOfResource(target))).filter(
      (grant) => grant.resource === target || !target.includes('/step:')
    )
    report(
      json,
      { ok: true, resource: target, grants },
      grants
        .map((grant) => `${grant.principal}  ${grant.scopes.join(',')}  ${grant.resource}`)
        .join('\n') || 'no grants'
    )
    return 0
  }
  if (action === 'add' || action === 'revoke') {
    const usage = action === 'add' ? USAGE.grantAdd : USAGE.grantRevoke
    const who = required(principal, usage)
    const which = scopesOf(required(scopes, usage))
    const where = required(resource, usage)
    const current = await session(args, env)
    const event = await postIntent(current, 'config.grant.changed@1', {
      principal: who,
      scopes: which,
      resource: where,
      change: action === 'add' ? 'added' : 'revoked',
    })
    report(
      json,
      { ok: true, event },
      `${action === 'add' ? 'granted' : 'revoked'} ${which.join(',')} ${action === 'add' ? 'to' : 'from'} ${who} on ${where}`
    )
    return 0
  }
  throw new Error(`unknown grant command: ${action ?? ''}`.trim())
}

/** Read a JSON object file: the values of a form (FM-7). */
function readValues(cwd: string, file: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(readFileSync(resolve(cwd, file), 'utf8'))
  } catch {
    throw new Error(`${file} is not a JSON file`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${file} must hold a JSON object of field values`)
  }
  return value as Record<string, unknown>
}

/** One condition on one line: a TypeScript rule in its own words (#296), a tree as its JSON. */
function conditionLine(condition: unknown): string {
  const node = condition as JsonValue
  return isTsNode(node) ? tsNodeText(node) : JSON.stringify(node)
}

/** What an outcome did (WF-2, ADR 0018): it completed the step, ended the instance or sent it back. */
function outcomeText(
  event: Awaited<ReturnType<typeof postIntent>>,
  instanceId: string,
  outcome: string
): string {
  const { result, to } = event.payload
  if (event.type === 'step.sent-back@1') return `sent ${instanceId} back to ${String(to)}`
  if (typeof result === 'string')
    return `completed ${instanceId} with ${outcome}, which ends it as ${result}`
  return `completed ${instanceId} with ${outcome}`
}

/** The plain-language lines of an instance (VT-1, VT-2, S14). */
function instanceText(view: Awaited<ReturnType<typeof currentInstance>>): string {
  const status = view.status
  const lines = [
    `instance ${view.instanceId}: ${status.result ?? status.state}` +
      (status.currentStep === undefined
        ? ''
        : `; step ${status.step} of ${status.totalSteps}: ${status.currentStep}`) +
      (status.holder === undefined ? '' : `; holder: ${status.holder}`),
  ]
  if (view.ended !== undefined) {
    const { by, standsFor, step, comment } = view.ended
    const said = comment === undefined ? '' : `: "${comment}"`
    const whose = standsFor === undefined ? '' : ` for ${standsFor}`
    lines.push(`  ended by ${by ?? 'system'}${whose} at ${step}${said}`)
  }
  if (view.myParts !== undefined && view.myParts.length > 0) {
    const seats = view.myParts.map(({ key, standsFor }) => {
      const person = standsFor === undefined ? undefined : (view.names?.[standsFor] ?? standsFor)
      return `${key}${person === undefined ? '' : ` in the place of ${person}`}`
    })
    lines.push(`  you decide for ${and(seats)}`)
  } else if (view.standsFor !== undefined) {
    lines.push(`  you stand in for ${view.names?.[view.standsFor] ?? view.standsFor}`)
  }
  for (const [person, { until, standIn }] of Object.entries(view.away ?? {})) {
    lines.push(
      `  ${view.names?.[person] ?? person} is away until ${until}; ${standIn.displayName} stands in`
    )
  }
  for (const step of view.tracker) {
    const detail = [
      step.holder === undefined ? '' : `holder ${step.holder}`,
      step.comment === undefined ? '' : `"${step.comment}"`,
      step.parts !== undefined || step.required === undefined || step.decisions === undefined
        ? ''
        : `${step.decisions.filter((one) => one.outcome === step.approves).length} of ${step.required} approve`,
      (step.pending ?? []).length === 0 ? '' : `waits for ${(step.pending ?? []).join(', ')}`,
      step.condition === undefined ? '' : conditionLine(step.condition),
      step.outcome === undefined ? '' : `passed over by ${step.outcome}`,
    ]
      .filter((part) => part !== '')
      .join(', ')
    if (step.parts !== undefined && step.state === 'opened') {
      lines.push(`  ${step.key}: ${partsText(step)}`, ...partLines(step))
      continue
    }
    const state = step.notNeeded === true ? 'not needed as it stands' : step.state
    lines.push(`  ${step.key}: ${state}${detail === '' ? '' : ` (${detail})`}`, ...partLines(step))
  }
  for (const signature of view.signatures ?? []) {
    const changed = signature.changed.map((field) => field.key).join(', ')
    lines.push(
      `  signed by ${signature.signer} at ${new Date(signature.at).toISOString()}: "${signature.statement}" (${signature.field}, ` +
        (signature.state === 'valid'
          ? 'valid)'
          : `changed after signing${changed === '' ? '' : `: ${changed}`})`)
    )
  }
  lines.push(...preparedLines(view))
  return lines.join('\n')
}

/** Every submission of a filter (VT-7), page after page. */
async function listEvery(
  flow: string | undefined,
  step: string | undefined,
  state: string | undefined
): Promise<readonly Submission[]> {
  const items: Submission[] = []
  let cursor: string | undefined
  do {
    const page = await listInstances(
      flow,
      step,
      state,
      undefined,
      undefined,
      undefined,
      undefined,
      200,
      cursor
    )
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor !== undefined)
  return items
}

/** One line of `instance list`: the id, the number, the flow, the starter, the step and who it waits on. */
function submissionText(item: Submission, now: number): string {
  const start = `${item.id}  ${item.number}  ${item.flowSlug}  ${item.starter.displayName}`
  if (item.state !== 'waiting' && item.state !== 'in-progress') return `${start}  ${item.state}`
  const people = item.assignees.map((person) => person.displayName).join(', ')
  const rest = item.assigneeCount - item.assignees.length
  const waiting = (item.parts ?? []).flatMap(({ key, state }) => (state === 'waiting' ? [key] : []))
  const waits =
    item.holder !== undefined
      ? `held by ${item.holder.displayName}`
      : item.unroutable
        ? 'nobody can act'
        : `for ${people}${rest > 0 ? ` and ${rest} more` : ''}${waiting.length === 0 ? '' : ` (${waiting.join(', ')})`}`
  const hours =
    item.stepSince === undefined ? '' : `  ${Math.floor((now - item.stepSince) / 3_600_000)}h`
  return `${start}  ${item.currentStep ?? ''} (${item.stepIndex}/${item.stepCount})  ${waits}${hours}${item.overdue ? '  overdue' : ''}`
}

/** `--about field:<key>` or `--about step:<key>` (VT-8). */
function aboutOf(args: Args): { readonly [kind: string]: string } | undefined {
  const about = optionalFlag(args, '--about')
  if (about === undefined) return undefined
  const [, kind, key] = /^(field|step):(.+)$/.exec(about) ?? []
  if (kind === undefined || key === undefined) {
    throw new Error('--about names field:<key> or step:<key>')
  }
  return { [kind]: key }
}

/** The conversation as text (VT-8): an answer stands under the comment it answers. */
function conversationText({ comments, names }: Conversation): string {
  const lineOf = (comment: Conversation['comments'][number]): string => {
    const about = comment.about?.field ?? comment.about?.step
    return [
      `${comment.replyTo === undefined ? '' : '  '}${through(names[comment.actor] ?? comment.actor, comment.agent?.name)}`,
      `${new Date(comment.at).toISOString()}  ${comment.id}`,
      ...(about === undefined ? [] : [`about ${about}`]),
      ...(comment.audience === 'deciders' ? ['only the people who decide'] : []),
      ...(comment.correctedAt === undefined ? [] : ['corrected']),
      `"${comment.text}"`,
    ].join('  ')
  }
  return (
    comments
      .filter((comment) => comment.replyTo === undefined)
      .flatMap((first) => [first, ...comments.filter((answer) => answer.replyTo === first.id)])
      .map(lineOf)
      .join('\n') || 'no comments'
  )
}

/** The `instance` group (S06, S13, S14, S15): the starter's and the owner's commands. */
export async function runInstanceGroup(
  action: string | undefined,
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<number> {
  if (action === 'start') {
    const slug = required(name, USAGE.instanceStart)
    const values = readValues(cwd, flag(args, '--data', USAGE.instanceStart))
    const current = await session(args, env)
    // A random id: the short number people say is its start, which a time
    // ordered id shares with every other one of the hour (#292).
    const instanceId = randomUUID()
    const event = await postIntent(current, 'instance.started@1', {
      flow: slug,
      instanceId,
      values,
    })
    report(json, { ok: true, instanceId, event }, `started ${instanceId} (draft)`)
    return 0
  }
  if (action === 'list') {
    if (name !== undefined) throw new Error(`usage: coforms ${USAGE.instanceList}`)
    const state = optionalFlag(args, '--state')
    const overdue = has(args, '--overdue')
    if (overdue && state !== undefined && state !== 'overdue') {
      throw new Error('--overdue is --state overdue; name one state')
    }
    await session(args, env)
    const items = await listEvery(
      optionalFlag(args, '--flow'),
      optionalFlag(args, '--step'),
      overdue ? 'overdue' : state
    )
    const now = Date.now()
    report(
      json,
      { ok: true, instances: items },
      items.length === 0
        ? 'no submissions match'
        : items.map((item) => submissionText(item, now)).join('\n')
    )
    return 0
  }
  const instanceId = required(name, `instance ${action ?? '<command>'} <id>`)
  if (action === 'show') {
    await session(args, env)
    const view = await currentInstance(instanceId)
    report(json, { ok: true, instance: view }, instanceText(view))
    return 0
  }
  if (action === 'timeline') {
    const { principal } = await session(args, env)
    const entries = await readInstanceTimeline(
      instanceId,
      has(args, '--with-changes') ? 'true' : undefined
    )
    // An id says nothing to a person, so the lines have the names that they may read.
    const names = new Map(
      json
        ? []
        : [
            ...Object.entries((await currentInstance(instanceId)).names ?? {}),
            ...(await listInstanceReaders(instanceId)).map((one) => [one.id, one.displayName]),
            [principal.id, principal.displayName],
          ].map(([id = '', displayName = '']) => [id, displayName] as const)
    )
    const nameOf = (id: string | undefined): string =>
      id === undefined ? 'system' : (names.get(id) ?? id)
    report(
      json,
      { ok: true, instanceId, entries },
      entries
        .map(
          (entry) =>
            `${entry.seq}  ${new Date(entry.at).toISOString()}  ${through(`${nameOf(entry.actor)}${entry.standsFor === undefined ? '' : ` for ${nameOf(entry.standsFor)}`}`, entry.agent?.name)}  ${entry.type}` +
            (entry.step === undefined ? '' : `  ${entry.step}`) +
            (entry.part === undefined ? '' : `/${entry.part}`) +
            (entry.outcome === undefined ? '' : `  ${entry.outcome}`) +
            (entry.receivedAt === undefined
              ? ''
              : `  received ${new Date(entry.receivedAt).toISOString()}`) +
            (entry.result === undefined ? '' : `  ended as ${entry.result}`) +
            (entry.comment === undefined ? '' : `  "${entry.comment}"`) +
            (entry.prepared?.agent === undefined
              ? ''
              : `  ${preparedBy(entry.prepared.agent.name, entry.prepared.changed, nameOf(entry.actor))}`)
        )
        .join('\n') || 'no events'
    )
    return 0
  }
  if (action === 'comments') {
    await session(args, env)
    const conversation = await readComments(instanceId)
    report(json, { ok: true, instanceId, ...conversation }, conversationText(conversation))
    return 0
  }
  if (action === 'files') {
    await session(args, env)
    const { items } = await listFiles(instanceId)
    report(json, { ok: true, instanceId, items }, filesText(items))
    return 0
  }
  const current = await session(args, env)
  if (action === 'file') {
    const field = required(args.positionals[3], USAGE.instanceFile)
    const { token } = current
    const { path, file } = await download(
      instanceId,
      field,
      token,
      optionalFlag(args, '--output'),
      cwd
    )
    report(json, { ok: true, path, ...file }, `saved ${path}`)
    return 0
  }
  if (action === 'redact-file') {
    const field = required(args.positionals[3], USAGE.instanceRedact)
    const reason = flag(args, '--reason', USAGE.instanceRedact)
    const event = await postIntent(current, 'file.redacted@1', { instanceId, field, reason })
    report(json, { ok: true, event }, `removed the content of ${field} from ${instanceId}`)
    return 0
  }
  if (action === 'comment') {
    const text = required(args.positionals[3], USAGE.instanceComment)
    // `@Priya Raman` names a person by the name the server knows them by.
    const named = (text.includes('@') ? await listInstanceReaders(instanceId) : []).filter(
      (person) => text.includes(`@${person.displayName}`)
    )
    const about = aboutOf(args)
    const replyTo = optionalFlag(args, '--reply-to')
    const event = await postIntent(current, 'comment.added@1', {
      instanceId,
      text,
      ...(has(args, '--private') ? { audience: 'deciders' } : {}),
      ...(about === undefined ? {} : { about }),
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(named.length === 0 ? {} : { mentions: named.map((person) => person.id) }),
    })
    const told = named.map((person) => person.displayName).join(', ')
    report(
      json,
      { ok: true, event },
      `commented on ${instanceId}${told === '' ? '' : `; ${told} gets an email`}`
    )
    return 0
  }
  if (action === 'edit') {
    if (!has(args, '--data') && !has(args, '--set')) {
      throw new Error(`usage: coforms ${USAGE.instanceEdit}`)
    }
    const { fields } = await currentInstance(instanceId)
    const values = await formValues(instanceId, fields, args, cwd)
    const event = await postIntent(current, 'draft.edited@1', { instanceId, values })
    report(json, { ok: true, event }, `edited ${instanceId}`)
    return 0
  }
  const view = await currentInstance(instanceId)
  if (action === 'submit') {
    const values = await formValues(instanceId, view.fields, args, cwd)
    const event = await postIntent(current, 'instance.submitted@1', {
      instanceId,
      version: view.version,
      values,
    })
    report(
      json,
      { ok: true, event },
      `submitted ${instanceId}: step ${String(event.payload.currentStep ?? '')}`
    )
    return 0
  }
  if (action === 'withdraw' || action === 'cancel') {
    const usage = action === 'withdraw' ? USAGE.instanceWithdraw : USAGE.instanceCancel
    const reason = flag(args, '--reason', usage)
    const event = await postIntent(
      current,
      action === 'withdraw' ? 'instance.withdrawn@1' : 'instance.cancelled@1',
      { instanceId, reason, version: view.version }
    )
    report(
      json,
      { ok: true, event },
      `${action === 'withdraw' ? 'withdrew' : 'cancelled'} ${instanceId}`
    )
    return 0
  }
  if (action === 'undo') {
    const event = await postIntent(current, 'instance.undone@1', {
      instanceId,
      version: view.version,
    })
    report(json, { ok: true, event }, `undid the close of ${instanceId}`)
    return 0
  }
  throw new Error(`unknown instance command: ${action ?? ''}`.trim())
}

/** The values of `--data` and `--set`, which wins. A file field takes `@path` and uploads it (ADR 0031). */
async function formValues(
  instanceId: string,
  fields: InstanceView['fields'],
  args: Args,
  cwd: string
): Promise<Record<string, unknown>> {
  const dataFile = optionalFlag(args, '--data')
  const values = {
    ...(dataFile === undefined ? {} : readValues(cwd, dataFile)),
    ...valuesOf(args.flags.get('--set') ?? [], fields),
  }
  return withUploads(instanceId, fields, values, cwd)
}

/** The inbox tab of `task list`: `--mine` by default (S09, VT-1). */
function tabOf(args: Args): string {
  const chosen = ['--available', '--mine', '--started'].filter((key) => has(args, key))
  if (chosen.length > 1) throw new Error(`choose one tab: usage is ${USAGE.taskList}`)
  if (chosen[0] === '--available') return 'available'
  if (chosen[0] === '--started') return 'started'
  return 'my'
}

/** `--part <part>`: the part of the step that the intent is about (S20, WF-6). */
function partOf(args: Args): { readonly part?: string } {
  const part = optionalFlag(args, '--part')
  return part === undefined ? {} : { part }
}

/** The `task` group (S09, S10, S11): the assignee's and the holder's commands. */
export async function runTaskGroup(
  action: string | undefined,
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<number> {
  if (action === 'list') {
    await session(args, env)
    const tab = tabOf(args)
    const items = await readInbox(tab)
    report(
      json,
      { ok: true, tab, items },
      items
        .map(
          (item) =>
            `${item.instanceId}  ${item.flowSlug}  ${item.step}  ${item.state}` +
            // The task of a person who is away, and whose it is (S21, AS-8).
            (item.standsFor === undefined ? '' : `  for ${item.standsFor.displayName}`) +
            (item.holder === undefined ? '' : `  ${item.holder}`) +
            (item.required === undefined ? '' : `  ${item.approvals ?? 0} of ${item.required}`) +
            (item.parts === undefined ? '' : `  ${item.parts.join(', ')}`)
        )
        .join('\n') || 'no tasks'
    )
    return 0
  }
  const instanceId = required(name, `task ${action ?? '<command>'} <id>`)
  const current = await session(args, env)
  const view = await currentInstance(instanceId)
  if (action === 'show') {
    report(json, { ok: true, instance: view }, instanceText(view))
    return 0
  }
  if (action === 'claim') {
    const event = await postIntent(current, 'step.claimed@1', {
      instanceId,
      expectedVersion: view.version,
    })
    report(
      json,
      { ok: true, event },
      `claimed ${instanceId} at ${String(event.payload.step ?? '')}`
    )
    return 0
  }
  if (action === 'prepare') {
    return prepareTask(
      current,
      view,
      await formValues(instanceId, view.fields, args, cwd),
      args,
      json
    )
  }
  if (action === 'set-aside') return setAside(current, view, args, json)
  // What a person types wins over what was prepared for them.
  const { part } = partOf(args)
  const ready = has(args, '--use-prepared') ? usePrepared(current, view, part) : undefined
  const comment = optionalFlag(args, '--comment') ?? ready?.comment
  const prepared = preparedHere(current, view, part)
  if (action === 'complete') {
    const outcome = flag(args, '--outcome', USAGE.taskComplete)
    const to = optionalFlag(args, '--to')
    if (to !== undefined) {
      // A send back names the step it returns to and carries the note (S11, WF-3).
      const event = await postIntent(current, 'step.sent-back@1', {
        instanceId,
        to,
        ...(comment === undefined ? {} : { comment }),
        ...prepared,
        ...partOf(args),
        version: view.version,
      })
      report(json, { ok: true, event }, `sent ${instanceId} back to ${to}`)
      return 0
    }
    const values = {
      ...ready?.values,
      ...(await formValues(instanceId, view.fields, args, cwd)),
    }
    const asField = view.editable.includes('comment')
    const event = await postIntent(current, 'step.completed@1', {
      instanceId,
      version: view.version,
      outcome,
      // A step may also hold the comment in a field of that name.
      values: comment === undefined || !asField ? values : { ...values, comment },
      ...(comment === undefined ? {} : { comment }),
      ...prepared,
    })
    report(json, { ok: true, event }, outcomeText(event, instanceId, outcome))
    return 0
  }
  if (action === 'decide') {
    // One person's decision on a group step (S17, AS-7); nobody claims it first.
    const outcome = flag(args, '--outcome', USAGE.taskDecide)
    const event = await postIntent(current, 'step.decided@1', {
      instanceId,
      version: view.version,
      outcome,
      ...partOf(args),
      ...(comment === undefined ? {} : { comment }),
      ...prepared,
    })
    const where = inSeat(event.payload, view.names)
    const closed = event.type === 'step.completed@1' ? ', which completes the step' : ''
    report(json, { ok: true, event }, `decided ${outcome} on ${instanceId}${where}${closed}`)
    return 0
  }
  if (action === 'takeover') {
    const reason = flag(args, '--reason', USAGE.taskTakeover)
    const event = await postIntent(current, 'step.taken-over@1', {
      instanceId,
      reason,
      version: view.version,
    })
    report(json, { ok: true, event }, `took over ${instanceId}`)
    return 0
  }
  if (action === 'release') {
    const reason = optionalFlag(args, '--reason')
    const event = await postIntent(current, 'task.released@1', {
      instanceId,
      version: view.version,
      ...(reason === undefined ? {} : { reason }),
    })
    report(json, { ok: true, event }, `released ${instanceId}`)
    return 0
  }
  if (action === 'reassign') {
    const to = flag(args, '--to', USAGE.taskReassign)
    const reason = flag(args, '--reason', USAGE.taskReassign)
    const from = optionalFlag(args, '--from')
    const event = await postIntent(current, 'task.reassigned@1', {
      instanceId,
      version: view.version,
      to,
      reason,
      ...(from === undefined ? {} : { from }),
      ...partOf(args),
    })
    report(json, { ok: true, event }, `reassigned ${instanceId} to ${to}`)
    return 0
  }
  throw new Error(`unknown task command: ${action ?? ''}`.trim())
}

/** The one person that a name or an id means, or an error that says what to write. */
async function colleague(said: string): Promise<PersonRef> {
  const found = await searchStandIns(said)
  const exact = found.filter(
    ({ id, displayName }) => id === said || displayName.toLowerCase() === said.toLowerCase()
  )
  const [one, ...others] = exact.length > 0 ? exact : found
  if (one === undefined) throw new Error(`nobody here is called ${said}`)
  if (others.length > 0) {
    const names = [one, ...others].map(({ id, displayName }) => `${displayName} (${id})`)
    throw new Error(`${said} fits several people, so give an id: ${names.join(', ')}`)
  }
  return one
}

/** One absence on one line. */
function absenceText({ id, person, standIn, from, until, flows, state, ...more }: Absence): string {
  const forms = flows.includes('*') ? 'every form' : flows.join(', ')
  const gone = more.standInGone === true ? ' (their account is closed, so nobody stands in)' : ''
  return `${id}  ${state}  ${person.displayName} from ${from} to ${until}  ${standIn.displayName} stands in${gone}  ${forms}`
}

/**
 * The `away` group (S21, AS-8): when a person is away and who stands in. With
 * `--person` an administrator does it for somebody else, with a reason.
 */
export async function runAwayGroup(
  action: string | undefined,
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv
): Promise<number> {
  if (action === 'show') {
    await session(args, env)
    const wanted = optionalFlag(args, '--person')
    if (wanted !== undefined) {
      const person = await colleague(wanted)
      const { absences } = await listAbsences(person.id)
      const lines = absences.map(absenceText).join('\n')
      report(json, { ok: true, absences }, lines || `${person.displayName} has no absence`)
      return 0
    }
    const { absences, standsInFor } = await listOwnAbsences()
    const lines = [...absences, ...standsInFor].map(absenceText).join('\n')
    report(json, { ok: true, absences, standsInFor }, lines || 'you have no absence')
    return 0
  }
  if (action === 'set') {
    const from = flag(args, '--from', USAGE.awaySet)
    const until = flag(args, '--until', USAGE.awaySet)
    const chosen = flag(args, '--stand-in', USAGE.awaySet)
    await session(args, env)
    const standIn = (await colleague(chosen)).id
    const note = optionalFlag(args, '--note')
    const flows = args.flags.get('--form')
    const draft: NewAbsence = {
      id: operationId(),
      standIn,
      from,
      until,
      ...(flows === undefined ? {} : { flows: [...flows] }),
      ...(note === undefined ? {} : { note }),
    }
    const wanted = optionalFlag(args, '--person')
    const absence =
      wanted === undefined
        ? await createOwnAbsence(draft)
        : await createAbsence({
            ...draft,
            person: (await colleague(wanted)).id,
            reason: flag(args, '--reason', USAGE.awaySet),
          })
    report(json, { ok: true, absence }, absenceText(absence))
    return 0
  }
  if (action === 'end') {
    await session(args, env)
    const wanted = optionalFlag(args, '--person')
    const person = wanted === undefined ? undefined : await colleague(wanted)
    const { absences } =
      person === undefined ? await listOwnAbsences() : await listAbsences(person.id)
    const live = absences.filter((absence) => absence.state !== 'over')
    // Without an id: the one that runs, or the only one that will.
    const running = live.filter((absence) => absence.state === 'running')
    const meant = name === undefined ? (running.length > 0 ? running : live) : [{ id: name }]
    if (meant.length === 0) throw new Error('there is no absence to end')
    const [one, ...others] = meant
    if (one === undefined || others.length > 0) {
      throw new Error(`several absences could end, so give an id: usage is ${USAGE.awayEnd}`)
    }
    const reason = optionalFlag(args, '--reason')
    const end = { id: operationId(), ...(reason === undefined ? {} : { reason }) }
    const absence =
      person === undefined ? await endOwnAbsence(end, one.id) : await endAbsence(end, one.id)
    report(json, { ok: true, absence }, `ended: ${absenceText(absence)}`)
    return 0
  }
  throw new Error(`unknown away command: ${action ?? ''}`.trim())
}

/** `undo <event-seq> --instance <id> --reason <text>` (S16, WF-5): the compensating event. */
export async function runUndo(
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv
): Promise<number> {
  const seq = Number(required(name, USAGE.undo))
  if (!Number.isInteger(seq) || seq < 1)
    throw new Error(`the event seq must be a positive integer: usage is ${USAGE.undo}`)
  const instanceId = flag(args, '--instance', USAGE.undo)
  const reason = flag(args, '--reason', USAGE.undo)
  const current = await session(args, env)
  const view = await currentInstance(instanceId)
  const event = await postIntent(current, 'event.undone@1', {
    instanceId,
    eventId: seq,
    reason,
    version: view.version,
  })
  report(json, { ok: true, event }, `undid event ${seq} of ${instanceId}`)
  return 0
}

/** `log [--instance <id>] [--limit <n>]` (S16, DX-3, I8): the events the person may read. */
export async function runLog(args: Args, json: boolean, env: NodeJS.ProcessEnv): Promise<number> {
  const instanceId = optionalFlag(args, '--instance')
  const limitValue = optionalFlag(args, '--limit')
  const limit = limitValue === undefined ? undefined : Number(limitValue)
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new Error(`the limit must be a non-negative integer: usage is ${USAGE.log}`)
  }
  await session(args, env)
  const log = await readLog(instanceId, limit)
  report(
    json,
    { ok: true, log },
    log
      .map(
        (event) =>
          `${event.seq}  ${new Date(event.at).toISOString()}  ${through(event.actor ?? 'system', event.via)}  ${event.type}` +
          (typeof event.payload.instanceId === 'string' ? `  ${event.payload.instanceId}` : '')
      )
      .join('\n') || 'no events'
  )
  return 0
}

/** The definition of a draft read, or an error when the draft is still empty (DF-4). */
function draftDefinition(
  draft: { readonly definition?: Record<string, unknown> },
  slug: string
): FlowDefinition {
  if (draft.definition === undefined)
    throw new Error(`the draft of ${slug} is empty; push a definition first`)
  return parse(JSON.stringify(draft.definition))
}

/** One side of a remote diff: a published version or the draft (DF-6). */
async function remoteSide(
  slug: string,
  ref: string
): Promise<{
  definition: FlowDefinition
  version?: { version: number; contentHash: string; definition: FlowDefinition }
}> {
  if (ref === 'draft') return { definition: draftDefinition(await readDraft(slug), slug) }
  const number = Number(ref)
  if (!Number.isInteger(number) || number < 1)
    throw new Error(`flow diff: a side is a version number or draft, not ${ref}`)
  const published = await readFlow(slug, number)
  const definition = parse(JSON.stringify(published.definition))
  return {
    definition,
    version: { version: published.version, contentHash: published.contentHash, definition },
  }
}

/** The published version that `--version` names, or undefined. */
function versionFlag(args: Args): number | undefined {
  const version = optionalFlag(args, '--version')
  if (version === undefined) return undefined
  if (!/^[1-9][0-9]*$/.test(version)) {
    throw new Error(`flow: --version is a version number, not ${version}`)
  }
  return Number(version)
}

/** A length of time in the largest unit that fits: "2.4 days", "6 hours". */
function spanText(ms: number): string {
  if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} min`
  if (ms < 48 * 3_600_000) return `${Math.round(ms / 3_600_000)} h`
  return `${Math.round(ms / 8_640_000) / 10} days`
}

/** Some times in words; a few of them as they are (VT-9). */
function timesText(times: PerformanceTimes): string {
  if (times.medianMs === undefined || times.slowestTenthMs === undefined) {
    return (times.values ?? []).map(spanText).join(', ') || 'none'
  }
  return `median ${spanText(times.medianMs)}, slowest tenth ${spanText(times.slowestTenthMs)}`
}

/** The performance of a flow as lines (VT-9): the totals, then each step. */
function performanceText(read: FlowPerformance): string {
  const day = (at: number): string => new Date(at).toISOString().slice(0, 10)
  const { totals } = read
  const lines = [
    `${read.slug} from ${day(read.from)} to ${day(read.to - 1)}`,
    `started ${totals.started}, finished ${totals.finished}, withdrawn ${totals.withdrawn}, cancelled ${totals.cancelled}, open now ${totals.open}`,
    `sent to done: ${timesText(totals.endToEnd)}`,
  ]
  for (const step of read.steps) {
    if (step.form && step.passes === 0) continue
    const name = step.form ? `${step.key} (sent again)` : step.key
    lines.push(
      `${name}: ${step.passes} pass${step.passes === 1 ? '' : 'es'}; ${timesText(step.time)}; waiting ${timesText(step.waiting)}`,
      `  sent back ${step.sentBack}, taken over ${step.takeovers}, late ${step.late}, open ${step.open}, overdue ${step.overdue}`
    )
    if (step.outcomes.length > 0) {
      lines.push(`  ${step.outcomes.map((entry) => `${entry.outcome} ${entry.count}`).join(', ')}`)
    }
    for (const part of step.parts ?? []) {
      lines.push(
        `  part ${part.key}: ${timesText(part.time)}; late ${part.late}, open ${part.open}, overdue ${part.overdue}`
      )
    }
  }
  return lines.join('\n')
}

/** The id of a person, by id, full name or address. An unknown one goes to the server as it is. */
function personOf(people: readonly DirectoryUser[], text: string): string {
  const wanted = text.toLowerCase()
  const found = people.find((one) =>
    [one.id, one.displayName, one.email].some((name) => name?.toLowerCase() === wanted)
  )
  return found?.id ?? text
}

/** A dry run for a person to read: each step with who it goes to and why, then what is sent. */
export function dryRunLines(
  slug: string,
  result: DryRunResult,
  nameOf: (id: string) => string
): readonly string[] {
  const { active } = result.route
  const skipped = [...skippedPartsOf(result.completions), ...result.route.skipped]
  const targetText = (target: object): string => {
    const [[kind, name]] = Object.entries(target) as [string, string][]
    return kind === 'starter' ? kind : `${kind}:${kind === 'user' ? nameOf(name) : name}`
  }
  const rows = active.flatMap((step) =>
    result.assignees
      .filter((entry) => entry.step === step)
      .map(({ part, ...entry }, index, all) => [
        part === undefined
          ? index === 0
            ? step
            : ''
          : part === all[index - 1]?.part
            ? ''
            : `${step}/${part}`,
        targetText(entry.target),
        entry.members.map(nameOf).join(', ') || 'nobody (Unroutable)',
      ])
  )
  const widths = [0, 1].map((column) =>
    Math.max(...rows.map((row) => row[column].length), ...skipped.map((one) => one.step.length))
  )
  const version = result.version === 'draft' ? 'draft' : `version ${result.version}`
  return [
    `${slug} ${version}, as ${nameOf(result.actor)}`,
    ...rows.map(
      ([step, target, members]) =>
        `  ${step.padEnd(widths[0])}  ${target.padEnd(widths[1])}  ${members}`
    ),
    ...skipped.map(
      (one) =>
        `  ${one.step.padEnd(widths[0])}  skipped when ${conditionText(one.condition as JsonValue)}`
    ),
    ...(result.away ?? []).map(
      ({ step, part, person, standIn, acts }) =>
        `away: ${nameOf(person)} (${part === undefined ? step : `${step}/${part}`}); ${nameOf(standIn)} stands in${acts ? '' : ', but may not act on this request'}`
    ),
    ...result.intents.map((intent) => {
      const { to, step } = intent.payload as { to?: string; step?: string }
      return `email: ${intent.operation.replace('send-', '')} to ${nameOf(to ?? '')} (${step ?? ''})`
    }),
    ...result.timers.map(
      (timer) =>
        `timer: ${timer.kind}${timer.part === undefined ? '' : ` for ${timer.part}`} at ${new Date(timer.fireAt).toISOString()}${timer.fired ? ' fired' : ''}`
    ),
    ...refusedLines(result.refused),
  ]
}

/** What a submit of the same data would refuse (FM-4). */
function refusedLines(refused: DryRunResult['refused']): readonly string[] {
  if (refused === undefined) return []
  if (refused.errors.length === 0) return [`a submit would be refused: ${refused.error}`]
  return refused.errors.map(({ path, message }) => `a submit would be refused: ${path} ${message}`)
}

/** Write the types of a flow to standard output, or to the file that `--out` names (DX-3). */
export function writeTypes(
  args: Args,
  json: boolean,
  cwd: string,
  slug: string,
  source: string,
  definition: FlowDefinition
): number {
  const types = typesOf(slug, source, definition)
  const out = optionalFlag(args, '--out')
  if (out !== undefined) writeFileSync(resolve(cwd, out), types)
  const body = out === undefined ? { types } : { path: out }
  report(json, { ok: true, slug, ...body }, out === undefined ? types.trimEnd() : `wrote ${out}`)
  return 0
}

/**
 * The `flow` commands that go to the server once signed in (S01, S03, DF-2,
 * DF-4, DF-6): pull writes the draft as the canonical file, push writes the
 * file to the draft (creating the flow on its first push), publish freezes
 * the draft, and diff names the differences between two sides.
 */
export async function runRemoteFlow(
  action: string,
  name: string | undefined,
  args: Args,
  json: boolean,
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<number> {
  const current = await session(args, env)
  if (action === 'pull') {
    const slug = required(name, USAGE.flowPull)
    const draft = await readDraft(slug)
    const file = `${slug}${FLOW_SUFFIX}`
    writeFileSync(join(cwd, file), serialize(draftDefinition(draft, slug)))
    report(
      json,
      { ok: true, slug, version: draft.version, path: file },
      `wrote ${file} (draft version ${draft.version})`
    )
    return 0
  }
  if (action === 'push') {
    const file = required(name, USAGE.flowPush)
    const slug = slugOfFile(file)
    const definition = await readFlowFile(file, cwd)
    let draft: { readonly version: number }
    try {
      draft = await readDraft(slug)
    } catch (error) {
      // A flow that does not exist answers 404, or 403 to a person without a scope
      // on it. Then the creation says what is missing.
      if (!(error instanceof RequestRefused) || ![403, 404].includes(error.status)) throw error
      draft = await createFlow({ slug })
    }
    const written = await (await import('../interface/client/client.js')).writeDraft(
      {
        version: draft.version,
        definition: JSON.parse(serialize(definition)) as Record<string, unknown>,
      },
      slug
    )
    const changes = written.changes ?? []
    const warnings = flowWarnings(definition)
    report(
      json,
      {
        ok: true,
        slug,
        path: file,
        version: written.version,
        changes,
        ...(warnings.length === 0 ? {} : { warnings }),
      },
      [
        `pushed ${file} (draft version ${written.version}, ${changes.length} change${changes.length === 1 ? '' : 's'})`,
        ...warnings.map((warning) => `warning: ${warning}`),
      ].join('\n')
    )
    return 0
  }
  if (action === 'publish') {
    const slug = required(name, USAGE.flowPublish)
    const draft = await readDraft(slug)
    const published = await publishFlow({ version: draft.version }, slug)
    report(
      json,
      { ok: true, slug, version: published.version, contentHash: published.contentHash },
      `published ${slug} v${published.version} ${published.contentHash}`
    )
    return 0
  }
  if (action === 'rename') {
    const slug = required(name, USAGE.flowRename)
    const title = required(args.positionals[3], USAGE.flowRename)
    const renamed = await renameFlow({ title }, slug)
    report(json, { ok: true, ...renamed }, `${slug} is now “${renamed.title}”`)
    return 0
  }
  if (action === 'dry-run') {
    // A dry run through the server (DR-1, DR-3, DR-4, DR-5): the engine
    // routes and previews; `--as` needs org.impersonate and is recorded.
    const slug = required(name, USAGE.flowDryRun)
    const data = readValues(cwd, flag(args, '--data', USAGE.flowDryRun))
    const version = optionalFlag(args, '--version') ?? 'draft'
    if (!/^([1-9][0-9]*|draft)$/.test(version)) {
      throw new Error(`flow dry-run: --version is a version number or draft, not ${version}`)
    }
    // Only an administrator reads the directory. For anybody else the ids stay ids.
    const people = await listUsers().catch((error: unknown): readonly DirectoryUser[] => {
      if (error instanceof RequestRefused && error.status === 403) return []
      throw error
    })
    const as = optionalFlag(args, '--as')
    const person = as === undefined ? undefined : personOf(people, as)
    const advance = optionalFlag(args, '--advance')
    const result = await dryRunFlow(
      {
        version,
        data,
        ...(person === undefined ? {} : { as: person }),
        ...(advance === undefined
          ? {}
          : { advanceMinutes: minutesOfDuration(advance, '--advance') }),
      },
      slug
    )
    const names = new Map(people.map((one) => [one.id, one.displayName]))
    const lines = dryRunLines(slug, result, (id) => names.get(id) ?? id)
    report(json, { ok: true, ...result }, lines.join('\n'))
    return 0
  }
  if (action === 'performance') {
    const slug = required(name, USAGE.flowPerformance)
    const read = await readFlowPerformance(
      slug,
      optionalFlag(args, '--from'),
      optionalFlag(args, '--to'),
      versionFlag(args)
    )
    report(json, { ok: true, ...read }, performanceText(read))
    return 0
  }
  if (action === 'export') {
    // The rows behind the performance (VT-9): the file is written as it comes.
    const slug = required(name, USAGE.flowExport)
    const out = flag(args, '--out', USAGE.flowExport)
    const url = exportFlowUrl(
      slug,
      optionalFlag(args, '--from'),
      optionalFlag(args, '--to'),
      versionFlag(args),
      undefined,
      optionalFlag(args, '--state') as SubmissionFilter | undefined
    )
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${current.token}` },
    })
    if (!response.ok || response.body === null) {
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      throw new RequestRefused(response.status, body.error ?? response.statusText, [])
    }
    const path = resolve(cwd, out)
    await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(path))
    const bytes = statSync(path).size
    report(json, { ok: true, slug, path: out, bytes }, `wrote ${out} (${bytes} bytes)`)
    return 0
  }
  if (action === 'types') {
    const slug = required(name, USAGE.flowTypes)
    const version = optionalFlag(args, '--version')
    if (version !== undefined && !/^([1-9][0-9]*|draft)$/.test(version)) {
      throw new Error(`flow types: --version is a version number or draft, not ${version}`)
    }
    // Submissions run on a published version, so the newest one is the default.
    const published =
      version === 'draft'
        ? undefined
        : await readFlow(slug, version === undefined ? undefined : Number(version))
    const definition =
      published === undefined
        ? draftDefinition(await readDraft(slug), slug)
        : parse(JSON.stringify(published.definition))
    const source = `${slug}, ${published === undefined ? 'the draft' : `version ${published.version}`}`
    return writeTypes(args, json, cwd, slug, source, definition)
  }
  if (action === 'diff') {
    const slug = required(name, USAGE.flowDiff)
    const from = flag(args, '--from', USAGE.flowDiff)
    const to = flag(args, '--to', USAGE.flowDiff)
    const previous = await remoteSide(slug, from)
    const next = await remoteSide(slug, to)
    const changes =
      previous.version !== undefined && next.version !== undefined
        ? versionDiff(previous.version, next.version)
        : classifyChange(previous.definition, next.definition)
    report(
      json,
      { ok: true, slug, from, to, changes },
      changes.length === 0
        ? 'no differences'
        : changes.map((change) => `${change.class}: ${change.message}`).join('\n')
    )
    return 0
  }
  throw new Error(`unknown flow command: ${action}`)
}
