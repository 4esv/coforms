// What happened on one request, the same in the bell and on the page: the
// request, the newest event, the ones before it, and whether it was read, told
// by a dot, the weight and a word.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { type ComponentType, type ReactNode, type SVGProps, useState } from 'react'
import {
  addressOfNote,
  markRead,
  type NoteGroup,
  notificationWords,
} from '../../data/notifications.js'
import { RouterLink } from '../../lib/router.js'
import { count, exactTime, shortDate } from '../../lib/words.js'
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
  readonly group: NoteGroup
  readonly onOpen?: () => void
  /** Under the heading of its day, so the row says the time only. */
  readonly dated?: boolean
}): ReactNode {
  const { group } = props
  const { request, unread } = group
  const [note, ...earlier] = group.notes
  const [open, setOpen] = useState(false)
  const read = (): void => {
    const ids = group.notes.filter((one) => !one.read).map((one) => one.id)
    if (ids.length > 0) void markRead({ ids })
  }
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
        {note.actor === undefined || note.kind === 'assigned' ? (
          <Icon icon={(SIGNS[note.kind] ?? 'info') as 'check'} size="sm" color="secondary" />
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
            read()
          }}
        >
          {request.subject}
        </RouterLink>
        <span className={css.about}>
          <span className="tnum">{request.number}</span>
          <span>{notificationWords(note)}</span>
        </span>
        {note.comment === undefined ? null : <q className={css.quote}>{note.comment}</q>}
        {earlier.length === 0 ? null : (
          <button
            type="button"
            className={css.earlier}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Hide earlier' : count(earlier.length, 'earlier notification')}
          </button>
        )}
        {open ? (
          <ul className={css.before}>
            {earlier.map((one) => (
              <li key={one.id}>
                <span>{notificationWords(one)}</span>
                <When at={one.at} />
              </li>
            ))}
          </ul>
        ) : null}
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
            label={`Mark as read: ${request.number}`}
            tooltip="Mark as read"
            variant="ghost"
            size="sm"
            icon={<Icon icon="check" size="sm" />}
            onClick={read}
          />
        ) : null}
      </span>
    </div>
  )
}
