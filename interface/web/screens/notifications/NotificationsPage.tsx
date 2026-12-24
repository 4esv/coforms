// The notifications (SCREENS.md 3.9): everything that happened on the requests
// of the reader, the newest first under its day, one entry for each, with filters by kind.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useState } from 'react'
import {
  byDay,
  byRequest,
  isNews,
  markRead,
  NOTIFICATION_KINDS,
  type Notification,
  readNotifications,
  useNotifications,
  useUnread,
} from '../../data/notifications.js'
import { to } from '../../lib/addresses.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { ViewTabs } from '../../ui/filters.js'
import { SettingsIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, Page, PageHeader, TextSkeleton } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { NoteRow } from './NoteRow.js'
import css from './notifications.module.css'

const PAGE = 50

export default function NotificationsPage(_: ScreenProps): ReactNode {
  const [search, change] = useSearch()
  const filter = {
    unread: search.get('show') === 'unread',
    kind: NOTIFICATION_KINDS.find((entry) => entry.value === search.get('kind'))?.value ?? '',
  }
  const phone = usePhone()
  const list = useNotifications(filter, PAGE)
  const unread = useUnread()
  const newest = list.data?.items[0]?.seq
  return (
    <Page
      width="text"
      header={
        <PageHeader
          title="Notifications"
          actions={
            <>
              <Button
                label="Notification settings"
                variant="ghost"
                icon={<Icon icon={SettingsIcon} size="sm" />}
                isIconOnly={phone}
                href={to.preferences()}
              />
              {(list.data?.unread ?? 0) === 0 || newest === undefined ? null : (
                <Button
                  label="Mark all as read"
                  data-mark-all=""
                  clickAction={() => markRead({ through: newest })}
                />
              )}
            </>
          }
          tabs={
            <ViewTabs
              label="Which notifications"
              views={[
                { key: 'all', label: 'All' },
                { key: 'unread', label: 'Unread', count: unread },
              ]}
              value={filter.unread ? 'unread' : 'all'}
              onChange={(key) => change({ show: key === 'unread' ? 'unread' : null })}
            />
          }
        />
      }
    >
      <div className={css.tools}>
        <Selector
          label="Kind"
          isLabelHidden
          size="sm"
          variant={filter.kind === '' ? 'ghost' : 'secondary'}
          value={filter.kind === '' ? null : filter.kind}
          placeholder="All kinds"
          hasClear
          onChange={(value: string | null) => change({ kind: value })}
          options={NOTIFICATION_KINDS.map((option) => ({ ...option }))}
          data-filter="kind"
        />
      </div>
      {list.data === undefined ? (
        list.problem !== undefined ? (
          <ErrorState
            problem={list.problem}
            what="The notifications"
            onRetry={() => void list.reload()}
          />
        ) : (
          <TextSkeleton lines={9} />
        )
      ) : list.data.items.length === 0 || (filter.unread && unread === 0) ? (
        <EmptyState
          title={
            filter.kind !== ''
              ? 'No notifications of this kind'
              : filter.unread
                ? 'No unread notifications'
                : 'No notifications'
          }
          description={
            filter.kind !== '' || filter.unread
              ? undefined
              : 'Decisions, returns and mentions on your requests show here.'
          }
          action={
            filter.kind !== '' || filter.unread ? (
              <Button
                label="Show all notifications"
                onClick={() => change({ kind: null, show: null })}
              />
            ) : (
              <Button label="Go to Inbox" href={to.inbox()} />
            )
          }
        />
      ) : (
        <Days
          key={`${filter.unread} ${filter.kind}`}
          first={list.data.items}
          next={list.data.nextBefore}
          filter={filter}
        />
      )}
    </Page>
  )
}

/** The first page, which stays live, and the older ones that the reader asked for. */
function Days(props: {
  readonly first: readonly Notification[]
  readonly next: number | undefined
  readonly filter: { readonly unread: boolean; readonly kind: string }
}): ReactNode {
  const now = useNow()
  const [older, setOlder] = useState<readonly Notification[]>([])
  const [next, setNext] = useState<number | 'end' | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const shown = new Set(props.first.map((note) => note.id))
  const items = [...props.first, ...older.filter((note) => !shown.has(note.id))]
  const groups = byRequest(props.filter.unread ? items.filter(isNews) : items)
  const before = next === 'end' ? undefined : (next ?? props.next)
  return (
    <>
      {byDay(groups, now).map((day) => (
        <section key={day.day} aria-label={day.label}>
          <h2 className={css.day}>{day.label}</h2>
          <ul className={css.rows}>
            {day.items.map((group) => (
              <li key={group.id}>
                <NoteRow group={group} dated />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {before === undefined ? null : (
        <div className={css.more}>
          <Button
            label={failed ? 'Older ones did not load. Try again' : 'Show older'}
            clickAction={async () => {
              try {
                const page = await readNotifications(props.filter, PAGE, before)
                setOlder((held) => [...held, ...page.items])
                setNext(page.nextBefore ?? 'end')
                setFailed(false)
              } catch {
                setFailed(true)
              }
            }}
          />
        </div>
      )}
    </>
  )
}
