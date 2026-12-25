// The audit log in words: what an entry did, what it was about, and the state
// before and after it. Pure, so the tests read it without a page. The raw event
// stays one press away for whoever wants the record itself.

import { describeTarget } from '../../../app/format.js'
import type { AuditChange, AuditEntry } from '../../../client/client.js'
import { EVERY_FORM } from '../../lib/away.js'
import { conditionWords, duration, exactTime, humanize, outcomeVerb } from '../../lib/words.js'

type Data = Readonly<Record<string, unknown>>
const isData = (value: unknown): value is Data =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const NO_FIELDS = new Map<string, { readonly label: string }>()

/** The names that the entries do not carry: people, groups and forms by id. */
export type Names = Readonly<Record<string, string>>

/** The kinds of entry, as the filter names them. */
export const AREAS = [
  { value: 'requests', label: 'Requests' },
  { value: 'forms', label: 'Forms' },
  { value: 'people', label: 'People' },
  { value: 'configuration', label: 'Configuration' },
] as const

/** The events that the filter offers, under the area that each belongs to. */
export const EVENTS: readonly {
  readonly value: string
  readonly label: string
  readonly area: string
}[] = [
  { value: 'config.definition.published@1', label: 'Form published', area: 'forms' },
  { value: 'config.definition.changed@1', label: 'Form changed', area: 'forms' },
  { value: 'config.flow.title@1', label: 'Form renamed', area: 'forms' },
  { value: 'dryrun.ran@1', label: 'Form tested', area: 'forms' },
  { value: 'config.grant.changed@1', label: 'Access changed', area: 'people' },
  { value: 'config.team.changed@1', label: 'Team changed', area: 'people' },
  { value: 'config.absence.changed@1', label: 'Absence changed', area: 'people' },
  { value: 'user.deprovisioned@1', label: 'Person deactivated', area: 'people' },
  { value: 'user.provisioned@1', label: 'Person reactivated', area: 'people' },
  { value: 'identity.principal.updated@1', label: 'Profile updated', area: 'people' },
  { value: 'config.connector.changed@1', label: 'Connection changed', area: 'configuration' },
  { value: 'config.view.changed@1', label: 'View changed', area: 'configuration' },
  { value: 'instance.submitted@1', label: 'Request submitted', area: 'requests' },
  { value: 'step.completed@1', label: 'Step completed', area: 'requests' },
  { value: 'step.decided@1', label: 'Decision recorded', area: 'requests' },
  { value: 'step.sent-back@1', label: 'Request returned', area: 'requests' },
  { value: 'step.claimed@1', label: 'Task claimed', area: 'requests' },
  { value: 'step.taken-over@1', label: 'Task taken over', area: 'requests' },
  { value: 'task.reassigned@1', label: 'Task reassigned', area: 'requests' },
  { value: 'instance.withdrawn@1', label: 'Request withdrawn', area: 'requests' },
  { value: 'instance.cancelled@1', label: 'Request cancelled', area: 'requests' },
  { value: 'comment.added@1', label: 'Comment added', area: 'requests' },
  { value: 'task.prepared@1', label: 'Decision prepared', area: 'requests' },
  { value: 'config.agent.changed@1', label: 'Agent added or ended', area: 'people' },
  { value: 'connector.called@1', label: 'Connection called', area: 'requests' },
  { value: 'timer.fired@1', label: 'Reminder or escalation sent', area: 'requests' },
  { value: 'event.undone@1', label: 'Action undone', area: 'requests' },
]

const ID = /^(?:(?:user|group|team):)?[0-9a-f]{8}-[0-9a-f-]{27}$/i

/** The name of a person, a group or a team; never an id. */
export function nameFor(id: string, names: Names): string {
  const bare = id.replace(/^(user|group|team):/, '')
  const known = names[id] ?? names[bare]
  if (known !== undefined) return known
  if (id.startsWith('group:')) return 'A group that no longer exists'
  return ID.test(id) ? 'Unknown person' : `${humanize(bare)} team`
}

/** What an entry was about, named, and the page that it has. */
export function objectOf(
  { target, type }: Pick<AuditEntry, 'target' | 'type'>,
  names: Names
): { readonly label: string; readonly kind: string; readonly page: ObjectPage | undefined } {
  const { id, label } = target
  switch (target.type) {
    case 'request':
      return { label, kind: 'Request', page: { to: 'request', id: label } }
    case 'form':
      return { label, kind: 'Form', page: { to: 'form', id } }
    case 'team':
      return { label: nameFor(id, names), kind: 'Team', page: { to: 'groups', id } }
    case 'connector':
      return { label: humanize(label), kind: 'Connection', page: { to: 'connection', id } }
    case 'view':
      return { label, kind: 'View', page: undefined }
    case 'agent':
      return { label, kind: 'Agent', page: { to: 'agents', id } }
    case 'person': {
      const person = ID.test(id) && !/^(group|team):/.test(id)
      // A grant names a team or a group the way it names a person.
      if (!person && type.startsWith('config.grant.')) {
        return {
          label: nameFor(id, names),
          kind: id.startsWith('group:') ? 'Group' : 'Team',
          page: { to: 'groups', id },
        }
      }
      return {
        label: ID.test(label) ? nameFor(id, names) : label,
        kind: 'Person',
        page: { to: 'person', id },
      }
    }
  }
  return { label, kind: 'Organization', page: undefined }
}
export interface ObjectPage {
  readonly to: 'request' | 'form' | 'groups' | 'connection' | 'person' | 'agents'
  readonly id: string
}

const SCOPES: Readonly<Record<string, string>> = {
  'org.grants': 'Manage people and access',
  'org.teams': 'Manage teams',
  'org.connectors': 'Manage connections',
  'org.impersonate': 'Test as another person',
  'org.redact': 'Remove the content of files',
  'flow.read': 'Open the form',
  'flow.build': 'Change every part of the form',
  'flow.edit': 'Change the wording of the form',
  'flow.dryrun': 'Test the form',
  'flow.grant': 'Share the form',
  'instance.start': 'Start a request',
  'instance.read': 'Read every request',
  'instance.timeline': 'Read the history of requests',
  'instance.cancel': 'Cancel a request',
  'task.reassign': 'Reassign tasks',
}

/** A scope as an ability: "Approve", "Start a request". */
export const abilityOf = (scope: string): string =>
  scope.startsWith('step.outcome:')
    ? outcomeVerb(scope.slice('step.outcome:'.length))
    : (SCOPES[scope] ?? humanize(scope.replace('.', ' ')))

/** One difference: what it is about, and both sides as lines. */
export interface Difference {
  readonly title: string
  readonly before: readonly string[]
  readonly after: readonly string[]
  /** A step that came or went as a whole. */
  readonly step?: { readonly name: string; readonly change: 'added' | 'removed' | 'moved' }
  /** Whether it changes who gets a request or where it goes. */
  readonly routing: boolean
}

const minutes = (value: unknown): string => duration(Number(value) * 60_000)

function transitionWords(value: unknown): string[] {
  if (!isData(value)) return []
  return Object.entries(value).map(([outcome, entry]) => {
    const { end, to, comment } = isData(entry) ? entry : {}
    const where =
      end !== undefined
        ? `ends the request as ${humanize(String(end)).toLowerCase()}`
        : to !== undefined
          ? `goes to ${humanize(String(to))}`
          : 'goes to the next step'
    return `${outcomeVerb(outcome)} ${where}${comment === 'required' ? ', with a comment' : ''}`
  })
}

const EFFECTS: Readonly<Record<string, string>> = {
  hide: 'Hide',
  show: 'Show',
  skip: 'Leave out',
  require: 'Require',
  lock: 'Lock',
  collapse: 'Close',
}

function ruleWords(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter(isData).map((rule) => {
    const targets = (Array.isArray(rule.targets) ? rule.targets : [])
      .map((target) => humanize(String(target).replace(/^section:/, '')))
      .join(', ')
    const effect = EFFECTS[String(rule.effect)] ?? humanize(String(rule.effect))
    return `${effect} ${targets} when ${conditionWords(rule.when, NO_FIELDS)}`
  })
}

const completionWords = (value: unknown): string[] =>
  value === undefined || value === 'first'
    ? ['One person decides']
    : value === 'all'
      ? ['Everybody must approve']
      : [`${String((value as Data).count)} people must approve`]

const targetWords =
  (names: Names) =>
  (value: unknown): string[] =>
    (Array.isArray(value) ? value.filter(isData) : []).map((target) =>
      target.user !== undefined
        ? nameFor(String(target.user), names)
        : describeTarget(target, names).replace(/^A group$/, 'A group that no longer exists')
    )

/** The settings of a step that a person knows by another name than the file does. */
const SETTINGS: Readonly<
  Record<
    string,
    {
      readonly title: (step: string) => string
      readonly words: (value: unknown, names: Names) => string[]
      readonly routing?: true
      /** What stands there when the setting is absent. */
      readonly none: string
    }
  >
> = {
  skipWhen: {
    title: (step) => `When ${step} is skipped`,
    words: (value) => [conditionWords(value, NO_FIELDS)],
    routing: true,
    none: 'Never',
  },
  targets: {
    title: (step) => `Who acts at ${step}`,
    words: (value, names) => targetWords(names)(value),
    routing: true,
    none: 'Nobody',
  },
  transitions: {
    title: (step) => `Where ${step} leads`,
    words: transitionWords,
    routing: true,
    none: 'Each outcome goes to the next step',
  },
  completion: {
    title: (step) => `How many decide at ${step}`,
    words: completionWords,
    routing: true,
    none: 'One person decides',
  },
  outcomes: {
    title: (step) => `Outcomes of ${step}`,
    words: (value) =>
      Array.isArray(value) ? value.map((entry) => outcomeVerb(String(entry))) : [],
    routing: true,
    none: 'Submit',
  },
  escalationTargets: {
    title: (step) => `Who hears when ${step} is overdue`,
    words: (value, names) => targetWords(names)(value),
    none: 'Nobody',
  },
  commentReaders: {
    title: (step) => `Who reads the comments of ${step}`,
    words: () => ['Only the people who decide'],
    none: 'Everybody on the request',
  },
  rules: { title: (step) => `Rules of ${step}`, words: ruleWords, none: 'No rules' },
  deadlineMinutes: {
    title: (step) => `Due time of ${step}`,
    words: (value) => [minutes(value)],
    none: 'No due time',
  },
  reminderMinutes: {
    title: (step) => `Reminder at ${step}`,
    words: (value) => [minutes(value)],
    none: 'No reminder',
  },
}

/** What a part of a step sets that a step does not (WF-6). */
const OF_PART: Readonly<Record<string, string>> = {
  fields: 'What people see at',
  label: 'Name of',
}

/** A change under `/steps/<step>/parts` (WF-6): the whole list, one part, or one setting of it. */
function partDifference(
  change: AuditChange,
  step: string,
  [key, name]: readonly (string | undefined)[],
  names: Names
): Difference {
  const { before, after } = change
  if (key === undefined) {
    const parts = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.map((part) =>
            isData(part) ? String(part.label ?? humanize(String(part.key))) : humanize(String(part))
          )
        : ['No parts']
    return { title: `Parts of ${step}`, before: parts(before), after: parts(after), routing: true }
  }
  const part = `${step}: ${humanize(key)}`
  if (name === undefined) {
    const how = /removed/.test(change.message) ? 'removed from' : 'added to'
    const title = `Part ${how} ${part}`
    return { title, before: [], after: [], routing: true }
  }
  const setting = SETTINGS[name]
  if (setting !== undefined) {
    const words = (value: unknown): readonly string[] =>
      value === undefined ? [setting.none] : setting.words(value, names)
    const routing = setting.routing === true
    return { title: setting.title(part), before: words(before), after: words(after), routing }
  }
  const words = (value: unknown): readonly string[] =>
    name === 'fields'
      ? Array.isArray(value)
        ? value.map((one) => humanize(String(one)))
        : ['Every field of the step']
      : plain(value)
  const title = `${OF_PART[name] ?? humanize(name)} ${part}`
  return { title, before: words(before), after: words(after), routing: false }
}

const PARTS: Readonly<Record<string, string>> = {
  label: 'Label',
  required: 'Whether an answer is required',
  options: 'Choices',
  control: 'Type',
}

/** A value that is a word or a list of words; anything deeper stays in the raw event. */
function plain(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (typeof value === 'boolean') return [value ? 'Yes' : 'No']
  if (typeof value === 'number') return [value.toLocaleString()]
  if (typeof value === 'string') return [value]
  if (Array.isArray(value) && value.every((entry) => typeof entry !== 'object')) {
    return value.map(String)
  }
  return []
}

/** One change of a form, from the path that the server names. */
export function differenceOf(change: AuditChange, names: Names = {}): Difference {
  const [, root, key = '', ...rest] = change.path.split('/')
  const before: unknown = change.before
  const after: unknown = change.after
  if (root === 'title') {
    return {
      title: 'Subject of a request',
      before: plain(before),
      after: plain(after),
      routing: false,
    }
  }
  const step = humanize(key)
  if (root === 'steps' && rest.length === 0) {
    const moved = /removed/.test(change.message)
      ? 'removed'
      : /moved|order/.test(change.message)
        ? 'moved'
        : 'added'
    return {
      title: `Step ${moved}: ${step}`,
      step: { name: step, change: moved },
      before: [],
      after: [],
      routing: true,
    }
  }
  if (root === 'steps' && rest[0] === 'parts') {
    return partDifference(change, step, rest.slice(1), names)
  }
  const setting = rest.length === 1 ? SETTINGS[rest[0] ?? ''] : undefined
  if (root === 'steps' && setting !== undefined) {
    let [was, is] = [before, after].map((value) =>
      value === undefined ? [setting.none] : setting.words(value, names)
    ) as [string[], string[]]
    // Of a long list only what differs says anything.
    const same = new Set(was.filter((line) => is.includes(line)))
    if (same.size > 0) {
      was = was.filter((line) => !same.has(line))
      is = is.filter((line) => !same.has(line))
    }
    return { title: setting.title(step), before: was, after: is, routing: setting.routing === true }
  }
  const at = rest.lastIndexOf('fields')
  const field = at === -1 ? undefined : rest[at + 1]
  if (field !== undefined) {
    const part = rest[at + 2]
    const name = humanize(field)
    const title =
      part !== undefined
        ? `${PARTS[part] ?? humanize(part)} of ${name}`
        : /removed/.test(change.message)
          ? `Field removed: ${name}`
          : `Field added: ${name}`
    return { title, before: plain(before), after: plain(after), routing: false }
  }
  const words = change.message.replace(
    /\bstep (\S+)/,
    (_, name: string) => `step ${humanize(name)}`
  )
  return {
    title: words.charAt(0).toUpperCase() + words.slice(1),
    before: plain(before),
    after: plain(after),
    routing: false,
  }
}

const listed = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

/** Both sides of an entry of configuration; none for what happened to a request. */
export function differencesOf(entry: AuditEntry, names: Names = {}): readonly Difference[] {
  if (entry.changes !== undefined) {
    const all = entry.changes.map((change) => differenceOf(change, names))
    // Who gets a request matters more to an auditor than a label.
    return [...all.filter((one) => one.routing), ...all.filter((one) => !one.routing)]
  }
  const { before, after } = entry
  if (before === undefined && after === undefined) return []
  if (entry.type.startsWith('config.grant.')) {
    return [sides('May do', listed(before).map(abilityOf), listed(after).map(abilityOf))]
  }
  if (entry.type.startsWith('config.team.')) {
    const people = (value: unknown): string[] => listed(value).map((id) => nameFor(id, names))
    return [sides('Members', people(before), people(after))]
  }
  if (entry.type === 'config.flow.title@1') return [sides('Title', plain(before), plain(after))]
  if (entry.type.startsWith('config.absence.')) return absenceSides(before, after, names)
  if (entry.type.startsWith('config.connector.')) return connectorSides(before, after)
  const [was, is] = [before, after].map((value) => (isData(value) ? value : {})) as [Data, Data]
  return [...new Set([...Object.keys(was), ...Object.keys(is)])]
    .filter((key) => JSON.stringify(was[key]) !== JSON.stringify(is[key]))
    .map((key) => sides(humanize(key), plain(was[key]), plain(is[key])))
}

const sides = (title: string, before: string[], after: string[]): Difference => ({
  title,
  before,
  after,
  routing: false,
})

function absenceSides(before: unknown, after: unknown, names: Names): Difference[] {
  const at = (value: unknown): string[] => (typeof value === 'number' ? [exactTime(value)] : [])
  const words = (value: unknown): Readonly<Record<string, string[]>> =>
    !isData(value)
      ? {}
      : {
          'Stand-in': typeof value.standIn === 'string' ? [nameFor(value.standIn, names)] : [],
          'Away from': at(value.from),
          'Away until': at(value.until),
          Forms: listed(value.flows).map((slug) =>
            slug === EVERY_FORM ? 'Every form' : (names[slug] ?? humanize(slug))
          ),
          Note: plain(value.note),
        }
  const [was, is] = [words(before), words(after)]
  return ['Stand-in', 'Away from', 'Away until', 'Forms', 'Note']
    .map((key) => sides(key, was[key] ?? [], is[key] ?? []))
    .filter((one) => one.before.join() !== one.after.join())
}

function connectorSides(before: unknown, after: unknown): Difference[] {
  const words = (value: unknown): Readonly<Record<string, string[]>> => {
    if (!isData(value)) return {}
    return {
      Address: plain(value.url),
      Purpose: plain(value.purpose),
      Secret: plain(value.secret),
      Operations: (Array.isArray(value.operations) ? value.operations.filter(isData) : []).map(
        (one) => [humanize(String(one.name)), one.method, one.path].filter(Boolean).join(' ')
      ),
    }
  }
  const [was, is] = [words(before), words(after)]
  return ['Address', 'Purpose', 'Secret', 'Operations']
    .map((key) => sides(key, was[key] ?? [], is[key] ?? []))
    .filter((one) => one.before.join() !== one.after.join())
}

const joined = (lines: readonly string[]): string => lines.join(', ')

/** The one line of a table that says what exactly was done. */
export function detailOf(entry: AuditEntry, names: Names = {}, form?: string): string {
  const { step, stepLabel, partLabel, comment, reason, type } = entry
  const differences = differencesOf(entry, names)
  if (type.startsWith('config.grant.')) {
    const change = differences[0]
    const lines = change === undefined ? [] : change.after.filter((l) => !change.before.includes(l))
    const lost = change === undefined ? [] : change.before.filter((l) => !change.after.includes(l))
    const what = joined(lines.length > 0 ? lines : lost.length > 0 ? lost : (change?.after ?? []))
    return form === undefined ? what : `${form}: ${what}`
  }
  if (type.startsWith('config.team.')) {
    const { before = [], after = [] } = differences[0] ?? {}
    return joined([
      ...after.filter((name) => !before.includes(name)),
      ...before.filter((name) => !after.includes(name)),
    ])
  }
  const added = differences.flatMap((one) => (one.step?.change === 'added' ? [one.step.name] : []))
  if (added.length > 1) return `Steps added: ${joined(added)}`
  const [first] = differences
  if (first !== undefined) {
    const more = differences.length - 1
    const was = joined(first.before)
    const is = joined(first.after)
    const change = is === '' && was === '' ? '' : was === '' ? `: ${is}` : `: ${was} → ${is}`
    return `${first.title}${change}${more === 0 ? '' : `, and ${more} more`}`
  }
  // The action of the entry is the outcome already.
  const named = step === undefined ? '' : (stepLabel ?? humanize(step))
  const place = partLabel === undefined ? named : `${named}: ${partLabel}`
  const said = comment ?? reason
  return [place, said === undefined ? '' : `“${said}”`].filter((part) => part !== '').join(': ')
}

const DECISIONS: ReadonlySet<string> = new Set([
  'step.completed@1',
  'step.decided@1',
  'step.sent-back@1',
])
/** A person who claims first and decides later needs longer than the page, which posts both at once. */
const SAME_PRESS_MS = 2_000

/**
 * The rows without the claims that a decision made by itself: one press is one
 * row. The claim stays on the log, in the file and beside its decision.
 */
export function foldClaims(rows: readonly AuditEntry[]): {
  readonly rows: readonly AuditEntry[]
  readonly claims: ReadonlyMap<number, AuditEntry>
} {
  const claims = new Map<number, AuditEntry>()
  const folded = new Set<number>()
  // The newest is first, so the decision stands before its claim.
  const decided = new Map<string, AuditEntry>()
  for (const row of rows) {
    const on = `${row.target.id} ${row.step ?? ''}`
    if (DECISIONS.has(row.type)) decided.set(row.target.id, row)
    if (row.type !== 'step.claimed@1') continue
    const act = decided.get(row.target.id)
    const same =
      act !== undefined &&
      act.actor?.id === row.actor?.id &&
      act.at - row.at <= SAME_PRESS_MS &&
      (act.type === 'step.sent-back@1' || `${act.target.id} ${act.step ?? ''}` === on)
    if (!same) continue
    claims.set(act.seq, row)
    folded.add(row.seq)
  }
  return { rows: rows.filter((row) => !folded.has(row.seq)), claims }
}

/* ---- The period ------------------------------------------------------------- */

const day = (at: Date): string => at.toISOString().slice(0, 10)
/** A date of the calendar of the reader, as the server reads one. */
export const isoDay = (at: number): string => {
  const date = new Date(at)
  return day(new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())))
}

export interface Period {
  readonly start: string
  readonly end: string
}

/** The periods that an audit asks for most. */
export function periods(
  now: number
): readonly { readonly label: string; readonly range: Period }[] {
  const today = isoDay(now)
  const back = (days: number): Period => ({
    start: isoDay(now - (days - 1) * 86_400_000),
    end: today,
  })
  const date = new Date(now)
  const [year, month] = [date.getFullYear(), date.getMonth()]
  const whole = (from: number): Period => ({
    start: day(new Date(Date.UTC(year, month + from, 1))),
    end: day(new Date(Date.UTC(year, month + from + 1, 0))),
  })
  return [
    { label: 'Today', range: { start: today, end: today } },
    { label: 'Last 7 days', range: back(7) },
    { label: 'Last 30 days', range: back(30) },
    { label: 'This month', range: { start: whole(0).start, end: today } },
    { label: 'Last month', range: whole(-1) },
    { label: 'Last 90 days', range: back(90) },
  ]
}

/** The same as choices of a filter, each by its days, so a link keeps meaning those days. */
export function periodOptions(
  now: number
): readonly { readonly value: string; readonly label: string }[] {
  const options = periods(now).map(({ label, range }) => ({
    value: `${range.start}..${range.end}`,
    label,
  }))
  // On the first of a month "This month" is today.
  return options.filter((one, index) => options.findIndex((o) => o.value === one.value) === index)
}

/** The heading of the column says the zone. */
export { logTime as auditTime, zoneName } from '../../lib/words.js'
