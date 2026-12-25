// What happened that concerns the reader (VT-11): the reads of the bell and of
// the page, and the sentence that each kind becomes.

import {
  listNotifications,
  markNotificationsRead,
  type Notification,
  type NotificationList,
} from '../../client/client.js'
import { to } from '../lib/addresses.js'
import { invalidate, type Query, useQuery } from '../lib/query.js'
import { humanize, outcomePast, through, throughActs } from '../lib/words.js'

export type { Notification }

/** The kinds of the filter, in words. */
export const NOTIFICATION_KINDS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'assigned', label: 'Assigned to you' },
  { value: 'reassigned', label: 'Reassigned' },
  { value: 'returned', label: 'Returned for changes' },
  { value: 'mentioned', label: 'Mentions' },
  { value: 'decided', label: 'Decisions' },
  { value: 'completed', label: 'Completed' },
  { value: 'reminder', label: 'Reminders' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'closed', label: 'Withdrawn or cancelled' },
  { value: 'unroutable', label: 'No assignee' },
]

/** Lower case for the first word, unless it is an abbreviation or a name: "Overdue at" in a sentence. */
const small = (words: string): string => `${words.slice(0, 1).toLowerCase()}${words.slice(1)}`

/** What happened, with the person first: "Diane Kaplan approved this (Manager approval)". */
export function notificationWords(note: Notification): string {
  const named = note.stepLabel ?? (note.step === undefined ? '' : humanize(note.step))
  // With parts, the work and the decision are about one of them (WF-6).
  const step = note.partLabel === undefined ? named : `${named}: ${note.partLabel}`
  const about = step === '' ? '' : ` (${step})`
  const forStep = step === '' ? '' : ` for ${step}`
  const who = note.actor === undefined ? undefined : throughActs(note.actor.displayName, note.agent)
  switch (note.kind) {
    case 'assigned':
      // Work of a person who is away, whom the reader stands in for (AS-8).
      if (note.standsFor !== undefined) {
        return `Assigned to you in the place of ${note.standsFor.displayName}${about}`
      }
      return `Assigned to you${forStep}${note.agent === undefined || who === undefined ? '' : ` by ${through(note.actor?.displayName ?? '', note.agent)}`}`
    case 'reassigned':
      return `${who === undefined ? 'Reassigned' : `${who} reassigned it`}${about}`
    case 'returned':
      return who === undefined ? 'Returned for changes' : `${who} returned it for changes`
    case 'mentioned':
      return who === undefined ? 'You were mentioned' : `${who} mentioned you`
    case 'decided': {
      const past = outcomePast(note.outcome ?? 'complete', note.outcomeLabel)
      if (note.partApproved === true && note.partLabel !== undefined) {
        return `${note.partLabel} approved this${named === '' ? '' : ` (${named})`}`
      }
      if (who === undefined) return `${past}${about}`
      if (past.startsWith('Chose')) return `${who} ${small(past)}${about}`
      // "approved this with conditions (Manager approval)"
      const [act = '', ...how] = past.split(' ')
      return `${[who, small(act), 'this', ...how].join(' ')}${about}`
    }
    case 'completed':
      return note.result === undefined
        ? 'The request is completed'
        : note.result === 'rejected'
          ? 'The request is rejected'
          : `The request ended: ${small(humanize(note.result))}`
    case 'overdue':
      return `Overdue${about}`
    case 'reminder':
      return `Reminder: due soon${about}`
    case 'closed':
      return who === undefined ? 'Closed while it was with you' : `${who} closed it`
    case 'unroutable':
      return `No assignee${forStep}`
    default:
      return humanize(note.kind)
  }
}

/** Work that waits on the reader is counted by the Inbox, so the bell never counts it again. */
const WORK: readonly string[] = ['assigned', 'reminder']
export const isNews = (note: Notification): boolean => !note.read && !WORK.includes(note.kind)

/** What happened on one request, the newest first. */
export interface NoteGroup {
  readonly id: string
  readonly at: number
  readonly request: Notification['request']
  readonly notes: readonly [Notification, ...Notification[]]
  /** Something here is news to the reader. */
  readonly unread: boolean
}

/** One entry for each request, where its newest notification stands. */
export function byRequest(notes: readonly Notification[]): readonly NoteGroup[] {
  const groups = new Map<string, [Notification, ...Notification[]]>()
  for (const note of notes) {
    const held = groups.get(note.request.id)
    if (held === undefined) groups.set(note.request.id, [note])
    else held.push(note)
  }
  return [...groups].map(([id, held]) => ({
    id,
    at: held[0].at,
    request: held[0].request,
    notes: held,
    unread: held.some(isNews),
  }))
}

/** Where a notification leads: the request, at the part that it is about. */
export const addressOfNote = (note: Notification): string =>
  note.kind === 'mentioned'
    ? `${to.request(note.request.id)}?panel=comments`
    : to.request(note.request.id)

export interface NoteDay<T> {
  readonly day: number
  readonly label: string
  readonly items: readonly T[]
}

const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0)

/** Under the day that each happened: Today, Yesterday, then the date. */
export function byDay<T extends { readonly at: number }>(
  items: readonly T[],
  now: number
): readonly NoteDay<T>[] {
  const today = dayOf(now)
  const yesterday = dayOf(today - 1)
  const days: { day: number; label: string; items: T[] }[] = []
  for (const item of items) {
    const day = dayOf(item.at)
    const last = days.at(-1)
    if (last?.day === day) {
      last.items.push(item)
      continue
    }
    const other = new Date(day).getFullYear() !== new Date(now).getFullYear()
    const label =
      day === today
        ? 'Today'
        : day === yesterday
          ? 'Yesterday'
          : new Date(day).toLocaleDateString(undefined, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              ...(other ? { year: 'numeric' } : {}),
            })
    days.push({ day, label, items: [item] })
  }
  return days
}

/** The most notifications that the server answers at once. */
const MOST = 100

/** The requests with news for the reader. The bell and the page show this one number. */
export const useUnread = (): number => {
  const { data } = useQuery(
    ['notifications', 'news'],
    () => readNotifications({ unread: true, kind: '' }, MOST),
    { pollMs: 60_000 }
  )
  return data === undefined ? 0 : byRequest(data.items.filter(isNews)).length
}

export const useNotifications = (
  filter: { readonly unread: boolean; readonly kind: string },
  limit: number,
  when = true
): Query<NotificationList> =>
  useQuery(
    when ? ['notifications', 'list', filter.unread, filter.kind, limit] : null,
    () => readNotifications(filter, limit),
    { keep: true }
  )

export const readNotifications = (
  filter: { readonly unread: boolean; readonly kind: string },
  limit: number,
  before?: number
): Promise<NotificationList> =>
  listNotifications(
    filter.unread ? '1' : undefined,
    filter.kind === '' ? undefined : filter.kind,
    before,
    limit
  )

/** Mark some, or all up to one, as read. */
export const markRead = (read: Parameters<typeof markNotificationsRead>[0]): Promise<void> =>
  markNotificationsRead(read)
    .catch(() => undefined)
    .then(() => invalidate('notifications'))
