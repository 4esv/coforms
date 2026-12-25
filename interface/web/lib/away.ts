// Who is away and who stands in, in words (AS-8). The server says it; nothing
// here works out who may do what. Pure.

import type { Absence, AwayNote, InstanceView, PersonRef } from '../../client/client.js'
import { count, dateLocale } from './words.js'

const FAR = 183 * 86_400_000

/** A day of the server, `2026-07-14`, as "14 July", with its year when that is far away. */
export function dayWords(day: string, now: number): string {
  const at = Date.parse(`${day}T12:00:00Z`)
  if (Number.isNaN(at)) return day
  const far = Math.abs(at - now) > FAR && day.slice(0, 4) !== String(new Date(now).getFullYear())
  return new Date(at).toLocaleDateString(dateLocale(), {
    day: 'numeric',
    month: 'long',
    // The day has no time, so no zone moves it.
    timeZone: 'UTC',
    ...(far ? { year: 'numeric' } : {}),
  })
}

/** "away until 14 July, Dana Lin stands in", after the name of the person. */
export const awayWords = (note: AwayNote, now: number): string =>
  `away until ${dayWords(note.until, now)}, ${note.standIn.displayName} stands in`

/** Whether a person is the reader, or the one for whom the reader stands in on this request. */
export const isMine = (
  view: Pick<InstanceView, 'standsFor'>,
  person: string | undefined,
  me: string
): boolean => person !== undefined && (person === me || person === view.standsFor)

/** " for Ruth Okafor", after who did something in her place. Nothing for an act of one's own. */
export const forWhom = (person: string | undefined): string =>
  person === undefined ? '' : ` for ${person}`

/** The same for a row of a list. */
export const forPerson = (person: PersonRef | undefined): string => forWhom(person?.displayName)

/** Every form, as the server lists it. */
export const EVERY_FORM = '*'

/** The day that a moment has in a time zone: "2026-07-14". The days of an absence are those of the installation. */
export function dayIn(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const part = (type: string): string => parts.find((one) => one.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** The day that is some days after another one. */
export const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** "1 July to 14 July", or "14 July" for one day. */
export const periodWords = ({ from, until }: Pick<Absence, 'from' | 'until'>, now: number) =>
  from === until ? dayWords(from, now) : `${dayWords(from, now)} to ${dayWords(until, now)}`

/** Which forms an absence is for: "Every form", "Travel request", "Travel request and 2 more". */
export function formWords(
  flows: readonly string[],
  titleOf: (slug: string) => string | undefined
): string {
  if (flows.includes(EVERY_FORM)) return 'Every form'
  const [first, ...rest] = flows.flatMap((slug) => titleOf(slug) ?? [])
  if (first === undefined) return count(flows.length, 'form')
  const more = flows.length - 1
  return rest.length === 1 && more === 1
    ? `${first} and ${rest[0]}`
    : more === 0
      ? first
      : `${first} and ${more} more`
}

/**
 * What a stand-in can do and what they cannot, before somebody names one. The
 * engine holds the rule (engine/standing.ts); this only says it.
 */
export function mayWords(props: {
  /** Undefined while nobody is chosen. */
  readonly standIn: string | undefined
  /** Whose absence it is; undefined for the reader's own. */
  readonly person: string | undefined
  readonly everyForm: boolean
}): readonly [string, string] {
  const who = props.standIn ?? 'The person that you choose'
  const whom = props.person ?? 'you'
  const others =
    props.person === undefined
      ? 'your other requests or drafts'
      : `the other requests or drafts of ${whom}`
  const forms = props.everyForm ? '' : ' of these forms'
  return [
    `${who} can open the requests${forms} that wait for ${whom} by name, and decide them with the outcomes that ${whom} could choose. They act in their own name, and the history says that it was for ${whom}.`,
    `They cannot see ${others}, sign as ${whom}, or decide a request that they submitted. Requests that wait for a whole team or group stay with its other members.`,
  ]
}

/** "America/New_York" as "America/New York". */
export const zoneWords = (zone: string): string => zone.replaceAll('_', ' ')
