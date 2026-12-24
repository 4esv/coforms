// Issue #290, VT-6, S15, I14: the change feed in words, apart from the DOM.
// Each entry becomes one sentence with links, the entries of one day stand
// together, and what a person did not do by hand (a directory read, a run of
// reminders, a form's access set in one go) folds into one line. Pure
// functions: the caller passes the time and the names (I6).

import type { TimelineEntry } from '../client/client.js'
import { humanize, nameOf, timelineLabel } from './format.js'
import { serialOf } from './ui.js'

/** A part of a sentence: words, or words that lead somewhere. */
export type Part = string | { readonly text: string; readonly href: string }

/** What a sentence may name beside the ids of its entry. */
export interface FeedNames {
  readonly people: Readonly<Record<string, string>>
  readonly forms: ReadonlyMap<string, string>
}

/** One line of the feed: one entry, or several that say the same. */
export interface FeedLine {
  readonly key: string
  readonly entries: readonly TimelineEntry[]
}

/** The entries of one day, newest first, with what CoForms did by itself at the end. */
export interface FeedDay {
  readonly label: string
  readonly lines: readonly FeedLine[]
}

/** The principal of an entry in words: a person, a team or a group. */
export function whoIs(id: string, names: FeedNames): string {
  const known = names.people[id] ?? names.people[id.replace(/^(user|group|team):/, '')]
  if (known !== undefined) return known
  if (id.startsWith('group:')) return 'a group'
  if (id.startsWith('team:')) return `the team ${id.slice(5)}`
  // A team is its name (ID-4), a person is an id of the directory.
  return /^[\w -]{1,40}$/.test(id) && !/[0-9a-f]{8}-/i.test(id)
    ? `the team ${id}`
    : nameOf(id.replace(/^user:/, ''))
}

/** Who did it, when a person did: the worker and the directory act for nobody. */
export function doerOf(entry: TimelineEntry): string | undefined {
  if (/^(identity|timer)\.|^connector\.called/.test(entry.type)) return undefined
  return entry.actor?.startsWith('system:') === true ? undefined : entry.actor
}

/** What happened, after the name of who did it. A line without a person starts with a capital. */
export function sentenceOf(entry: TimelineEntry, given: FeedNames): readonly Part[] {
  const names = { ...given, people: { ...given.people, ...entry.names } }
  const title =
    entry.flow === undefined ? 'a form' : (names.forms.get(entry.flow) ?? humanize(entry.flow))
  const form: Part =
    entry.flow === undefined
      ? title
      : { text: title, href: `/?${new URLSearchParams({ changes: '1', flow: entry.flow })}` }
  const one: Part =
    entry.instance === undefined || entry.flow === undefined
      ? 'a submission'
      : {
          text: `${title} No. ${serialOf(entry.instance)}`,
          href: `/?${new URLSearchParams({ flow: entry.flow, instance: entry.instance })}`,
        }
  const at = entry.step === undefined ? '' : ` at ${humanize(entry.step)}`
  const person = entry.person === undefined ? 'somebody' : whoIs(entry.person, names)
  switch (entry.type) {
    case 'instance.started@1':
      return ['started a draft of ', one]
    case 'draft.edited@1':
      return ['edited the draft of ', one]
    case 'instance.submitted@1':
      return ['sent ', one]
    case 'step.claimed@1':
      return ['opened ', one, at]
    case 'step.completed@1':
    case 'step.decided@1':
      if (entry.outcome === 'approve') return ['approved ', one, at]
      if (entry.outcome === 'reject') return ['rejected ', one, at]
      return entry.outcome === undefined || entry.outcome === 'submit'
        ? ['finished ', one, at]
        : [`chose "${humanize(entry.outcome)}" on `, one, at]
    case 'step.sent-back@1':
      return ['sent ', one, ` back to ${humanize(entry.step ?? 'an earlier step')}`]
    case 'step.skipped@1':
      return [`${humanize(entry.step ?? 'A step')} was skipped on `, one]
    case 'step.taken-over@1':
      return ['took over ', one, `${at} from ${person}`]
    case 'task.reassigned@1':
      return ['gave ', one, `${at} to ${person}`]
    case 'task.released@1':
      return ['put ', one, `${at} back for anyone to take`]
    case 'instance.withdrawn@1':
      return ['withdrew ', one]
    case 'instance.cancelled@1':
      return ['cancelled ', one]
    case 'instance.undone@1':
      return ['opened ', one, ' again']
    case 'event.undone@1':
      return ['undid an action on ', one]
    case 'mail.resent@1':
      return ['sent a message again for ', one]
    case 'timer.fired@1':
      return entry.change === 'escalation'
        ? [one, ` passed its deadline${at}`]
        : ['A reminder went out for ', one, at]
    case 'connector.called@1':
      return [`${humanize(entry.call?.operation ?? 'A connector')} ran for `, one]
    case 'connector.retried@1':
      return ['sent a call to another system again for ', one]
    case 'config.definition.changed@1':
      return ['changed the ', form, ' form']
    case 'config.definition.published@1':
      return ['published the ', form, ' form']
    case 'config.flow.title@1':
      return ['named the ', form, ' form']
    case 'config.grant.changed@1':
    case 'config.grant.revoked@1':
      return entry.flow === undefined
        ? [`changed what ${person} may do`]
        : [`changed what ${person} may do on the `, form, ' form']
    case 'config.team.changed@1':
      if (entry.change === 'member-added') return [`added ${person} to the team ${entry.team}`]
      if (entry.change === 'member-removed')
        return [`removed ${person} from the team ${entry.team}`]
      return [`created the team ${entry.team}`]
    case 'identity.principal.updated@1':
      return [
        `${whoIs(entry.person ?? entry.actor ?? '', names)}'s profile was read from the directory`,
      ]
    default: {
      const label = timelineLabel(entry.type)
      // An event type the page does not know yet still reads as words.
      const words =
        label === entry.type
          ? humanize(label.replace(/@\d+$/, '').replace(/\./g, ' ')).toLowerCase()
          : label
      return entry.instance === undefined
        ? entry.flow === undefined
          ? [words]
          : [`${words}: `, form]
        : [`${words}: `, one, at]
    }
  }
}

/** What makes entries of one day the same line, or undefined for one that stands alone. */
function foldOf(entry: TimelineEntry): string | undefined {
  if (entry.type === 'identity.principal.updated@1') return 'profiles'
  if (entry.type === 'timer.fired@1' && entry.change === 'reminder') return 'reminders'
  if (entry.type === 'config.grant.changed@1') return `access ${entry.actor} ${entry.flow ?? ''}`
  return undefined
}

/** What a folded line says for all its entries. It holds more than one. */
export function foldedSentence(
  line: FeedLine,
  names: FeedNames
): { readonly actor?: string; readonly parts: readonly Part[] } {
  const { entries } = line
  const [first] = entries
  if (first?.type === 'timer.fired@1') return { parts: [`${entries.length} reminders went out`] }
  if (first?.type === 'config.grant.changed@1') {
    const reached = new Set(entries.map((entry) => entry.person ?? entry.actor)).size
    const title =
      first.flow === undefined ? undefined : (names.forms.get(first.flow) ?? humanize(first.flow))
    const whom = reached === 1 ? 'one person or team' : `${reached} people and teams`
    return {
      ...(first.actor === undefined ? {} : { actor: first.actor }),
      parts: [`set what ${whom} may do${title === undefined ? '' : ` on the ${title} form`}`],
    }
  }
  return { parts: [`${entries.length} profiles were read from the directory`] }
}

/** The start of the reader's day, for a heading. */
function dayOf(at: number): number {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** "Today", "Yesterday", "Monday 21 December", with the year when it is another one. */
export function dayHeading(at: number, now: number): string {
  const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const date = new Date(at)
  return date
    .toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
    })
    .replace(',', '')
}

/** The entries as days of lines. They come newest first, and stay so. */
export function daysOf(entries: readonly TimelineEntry[], now: number): readonly FeedDay[] {
  const days = new Map<number, { label: string; lines: Map<string, TimelineEntry[]> }>()
  for (const entry of entries) {
    const start = dayOf(entry.at)
    const day = days.get(start) ?? { label: dayHeading(entry.at, now), lines: new Map() }
    days.set(start, day)
    const key = foldOf(entry) ?? String(entry.seq)
    const line = day.lines.get(key)
    if (line === undefined) day.lines.set(key, [entry])
    else line.push(entry)
  }
  return [...days.values()].map(({ label, lines }) => {
    const all = [...lines].map(([key, held]) => ({ key, entries: held }))
    // What people did comes first; what CoForms did by itself closes the day.
    const byItself = (line: FeedLine): boolean =>
      line.key === 'profiles' || line.key === 'reminders'
    return { label, lines: [...all.filter((line) => !byItself(line)), ...all.filter(byItself)] }
  })
}
