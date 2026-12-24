// One notification, the same in the bell and on the page: what happened, which
// request, when, and whether it was read, told by a dot, the weight and a word.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import {
  addressOfNote,
  markRead,
  type Notification,
  notificationWords,
} from '../../data/notifications.js'
import { RouterLink } from '../../lib/router.js'
import { exactTime, shortDate } from '../../lib/words.js'
import { CommentIcon, InboxIcon, PersonIcon, UndoIcon } from '../../ui/icons.js'
import { When } from '../../ui/status.js'
import css from './notifications.module.css'

/** A person who acted shows with their initials; what the product did by itself with a sign. */
const SIGNS: Readonly<Record<string, ComponentType<SVGProps<SVGSVGElement>> | string>> = {
  assigned: InboxIcon,
  reassigned: PersonIcon,
  returned: UndoIcon,
  mentioned: CommentIcon,
  decided: 'check',
  completed: 'success',
  reminder: 'clock',
  overdue: 'warning',
  closed: 'close',
  unroutable: 'warning',
}

export function NoteRow(props: {
  readonly note: Notification
  readonly onOpen?: () => void
  /** Under the heading of its day, so the row says the time only. */
  readonly dated?: boolean
}): ReactNode {
  const { note } = props
  const unread = !note.read
  const sign = SIGNS[note.kind] ?? 'info'
  return (
    <div className={css.row} data-note={note.kind} data-unread={unread ? '' : undefined}>
      <span className={css.mark}>
        {unread ? (
          <>
            <span className={css.dot} />
            <span className="sr-only">Unread</span>
          </>
        ) : null}
      </span>
      <span className={css.sign} aria-hidden="true">
        {note.actor === undefined ? (
          <Icon icon={sign as 'check'} size="sm" color="secondary" />
        ) : (
          <Avatar name={note.actor.displayName} size={24} tooltip={false} alt="" />
        )}
      </span>
      <div className={css.words}>
        <RouterLink
          href={addressOfNote(note)}
          className={css.what}
          onClick={() => {
            props.onOpen?.()
            if (unread) void markRead({ ids: [note.id] })
          }}
        >
          {notificationWords(note)}
        </RouterLink>
        <span className={css.about}>
          <span className="tnum">{note.request.number}</span>
          <span className="truncate" title={note.request.subject}>
            {note.request.subject}
          </span>
        </span>
        {note.comment === undefined ? null : <q className={css.quote}>{note.comment}</q>}
      </div>
      <span className={css.when}>
        {props.dated === true ? (
          <time dateTime={new Date(note.at).toISOString()} title={exactTime(note.at)}>
            {shortDate(note.at, note.at)}
          </time>
        ) : (
          <When at={note.at} />
        )}
      </span>
      <span className={css.act}>
        {unread ? (
          <IconButton
            label={`Mark as read: ${note.request.number}`}
            tooltip="Mark as read"
            variant="ghost"
            size="sm"
            icon={<Icon icon="check" size="sm" />}
            onClick={() => void markRead({ ids: [note.id] })}
          />
        ) : null}
      </span>
    </div>
  )
}
