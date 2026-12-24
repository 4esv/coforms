// What happened that concerns the reader (VT-11): the reads of the bell and of
// the page, and the sentence that each kind becomes.

import {
  countNotifications,
  listNotifications,
  markNotificationsRead,
  type Notification,
  type NotificationList,
} from '../../client/client.js'
import { to } from '../lib/addresses.js'
import { invalidate, type Query, useQuery } from '../lib/query.js'
import { humanize, outcomePast } from '../lib/words.js'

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

/** What happened, in one line without the request, which stands under it. */
export function notificationWords(note: Notification): string {
  const step = note.stepLabel ?? (note.step === undefined ? '' : humanize(note.step))
  const at = step === '' ? '' : ` at ${step}`
  const who = note.actor?.displayName
  switch (note.kind) {
    case 'assigned':
      return `Assigned to you${at}`
    case 'reassigned':
      return `${who === undefined ? 'Reassigned' : `${who} reassigned it`}${at}`
    case 'returned':
      return `${who ?? 'Somebody'} returned it for changes`
    case 'mentioned':
      return `${who ?? 'Somebody'} mentioned you`
    case 'decided':
      return `${outcomePast(note.outcome ?? 'complete', note.outcomeLabel)}${at}${who === undefined ? '' : ` by ${who}`}`
    case 'completed':
      return note.result === undefined ? 'Completed' : humanize(note.result)
    case 'overdue':
      return `Overdue${at}`
    case 'reminder':
      return `Reminder: waiting on you${at}`
    case 'closed':
      return who === undefined ? 'Closed while it was with you' : `Closed by ${who}`
    case 'unroutable':
      return `No assignee${at}`
    default:
      return humanize(note.kind)
  }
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

/** How many the reader has not read; the bell shows it. */
export const useUnread = (): number =>
  useQuery(['notifications', 'count'], countNotifications, { pollMs: 60_000 }).data?.unread ?? 0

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
