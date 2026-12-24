// The bell: what happened on the requests of the reader, newest first. The
// server keeps the list and what was read (GET /notifications).

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { List, ListItem } from '@astryxdesign/core/List'
import { Popover } from '@astryxdesign/core/Popover'
import { type ReactNode, useState } from 'react'
import { listNotifications, markNotificationsRead, type Notification } from '../../client/client.js'
import { to } from '../lib/addresses.js'
import { invalidate, useQuery } from '../lib/query.js'
import { usePath } from '../lib/router.js'
import { humanize, outcomePast } from '../lib/words.js'
import { BellIcon } from '../ui/icons.js'
import { EmptyState, ErrorState } from '../ui/page.js'
import { When } from '../ui/status.js'
import css from './shell.module.css'

const SHOWN = 20

/** What happened, in one line. The request stands under it. */
function wordsOf(note: Notification): string {
  const step = note.step === undefined ? '' : humanize(note.step)
  const who = note.actor?.displayName
  switch (note.kind) {
    case 'assigned':
      return `Waiting on you: ${step}`
    case 'reassigned':
      return who === undefined ? `Reassigned to you: ${step}` : `${who} assigned you ${step}`
    case 'returned':
      return `${who ?? 'Somebody'} returned it for changes`
    case 'mentioned':
      return `${who ?? 'Somebody'} mentioned you`
    case 'decided':
      return `${outcomePast(note.outcome ?? 'complete')}${step === '' ? '' : ` at ${step}`}${who === undefined ? '' : ` by ${who}`}`
    case 'completed':
      return note.result === undefined ? 'Completed' : humanize(note.result)
    case 'overdue':
      return `Overdue: ${step}`
    case 'reminder':
      return `Reminder: ${step}`
    case 'closed':
      return 'Closed while it was with you'
    case 'unroutable':
      return `No assignee for ${step}`
    default:
      return humanize(note.kind)
  }
}

export function Notifications(): ReactNode {
  const path = usePath()
  const [openAt, setOpenAt] = useState<string | undefined>(undefined)
  const open = openAt === path
  const list = useQuery(
    ['notifications'],
    () => listNotifications(undefined, undefined, undefined, SHOWN),
    { pollMs: 30_000, keep: true }
  )
  const items = list.data?.items ?? []
  const unread = list.data?.unread ?? 0
  const mark = (read: Parameters<typeof markNotificationsRead>[0]): Promise<void> =>
    markNotificationsRead(read)
      .catch(() => undefined)
      .then(() => invalidate('notifications'))
  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => setOpenAt(next ? path : undefined)}
      alignment="end"
      width={380}
      padding={0}
      label="Notifications"
      content={
        <div className={css.notes}>
          <div className={css.notesHead}>
            <strong>Notifications</strong>
            {unread === 0 ? null : (
              <Button
                label="Mark all as read"
                size="sm"
                variant="ghost"
                clickAction={() => mark({ through: items[0]?.seq ?? 0 })}
              />
            )}
          </div>
          {list.data === undefined && list.problem !== undefined ? (
            <ErrorState problem={list.problem} what="The notifications" compact />
          ) : items.length === 0 ? (
            <EmptyState compact title="No notifications" />
          ) : (
            <List hasDividers density="compact" edge="padded" className={css.notesList}>
              {items.map((note) => (
                <ListItem
                  key={note.id}
                  href={to.request(note.request.id)}
                  onClick={() => {
                    setOpenAt(undefined)
                    if (!note.read) void mark({ ids: [note.id] })
                  }}
                  label={
                    <span className={css.note} data-unread={note.read ? undefined : ''}>
                      {wordsOf(note)}
                    </span>
                  }
                  description={`${note.request.number}  ${note.request.subject}`}
                  endContent={
                    <span className={css.quiet}>
                      <When at={note.at} />
                    </span>
                  }
                />
              ))}
            </List>
          )}
        </div>
      }
    >
      <span
        className={css.unread}
        data-count={unread === 0 ? undefined : unread > 99 ? '99+' : unread}
      >
        <IconButton
          label={unread === 0 ? 'Notifications' : `Notifications: ${unread} not read`}
          variant="ghost"
          icon={<Icon icon={BellIcon} size="md" />}
        />
      </span>
    </Popover>
  )
}
