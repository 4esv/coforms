// The bell: what happened on the requests of the reader, newest first, with the
// number that they did not read. It follows the reader's own channel (VT-11),
// so the bell, the inbox and the navigation move together.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Popover } from '@astryxdesign/core/Popover'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { type ReactNode, useState } from 'react'
import { byRequest, isNews, markRead, useNotifications, useUnread } from '../data/notifications.js'
import { to } from '../lib/addresses.js'
import { changedRequest } from '../lib/intents.js'
import { useLive } from '../lib/live.js'
import { invalidate } from '../lib/query.js'
import { usePath } from '../lib/router.js'
import { count } from '../lib/words.js'
import { NoteRow } from '../screens/notifications/NoteRow.js'
import css from '../screens/notifications/notifications.module.css'
import { BellIcon } from '../ui/icons.js'
import { EmptyState, ErrorState, TextSkeleton } from '../ui/page.js'
import shell from './shell.module.css'

const SHOWN = 20
const ME = { person: 'me' } as const

export function Notifications(): ReactNode {
  const path = usePath()
  const [openAt, setOpenAt] = useState<string | undefined>(undefined)
  const [show, setShow] = useState<'all' | 'unread'>('all')
  const open = openAt === path
  const unread = useUnread()
  useLive(ME, (change) => {
    if (change.eventType === 'notifications.read') invalidate('notifications')
    else changedRequest()
  })
  const list = useNotifications({ unread: show === 'unread', kind: '' }, SHOWN, open)
  const items = list.data?.items
  const groups = byRequest((items ?? []).filter((note) => show === 'all' || isNews(note)))
  const close = (): void => setOpenAt(undefined)
  const label =
    unread === 0 ? 'Notifications' : `Notifications: news on ${count(unread, 'request')}`
  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => setOpenAt(next ? path : undefined)}
      alignment="end"
      width={420}
      padding={0}
      label="Notifications"
      content={
        <div className={css.bell}>
          <div className={css.bellHead}>
            <strong>Notifications</strong>
            {unread === 0 || items?.[0] === undefined ? null : (
              <Button
                label="Mark all as read"
                size="sm"
                variant="ghost"
                clickAction={() => markRead({ through: items[0]?.seq ?? 0 })}
              />
            )}
          </div>
          <div className={css.bellTabs}>
            <TabList
              value={show}
              onChange={(next) => setShow(next === 'unread' ? 'unread' : 'all')}
              aria-label="Which notifications"
              size="sm"
            >
              <Tab value="all" label="All" />
              <Tab
                value="unread"
                label="Unread"
                endContent={
                  unread === 0 ? null : (
                    <span className={shell.count} data-unread-count="">
                      {unread}
                    </span>
                  )
                }
              />
            </TabList>
          </div>
          <div className={css.bellList}>
            {items === undefined ? (
              list.problem !== undefined ? (
                <ErrorState
                  problem={list.problem}
                  what="The notifications"
                  onRetry={() => void list.reload()}
                  compact
                />
              ) : (
                <div className={css.waiting}>
                  <TextSkeleton lines={6} />
                </div>
              )
            ) : groups.length === 0 ? (
              <EmptyState
                compact
                title={show === 'unread' ? 'No unread notifications' : 'No notifications'}
              />
            ) : (
              <ul className={css.rows}>
                {groups.map((group) => (
                  <li key={group.id}>
                    <NoteRow group={group} onOpen={close} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className={css.bellEnd}>
            <Button
              label="All notifications"
              size="sm"
              variant="ghost"
              href={to.notifications()}
              onClick={close}
            />
            <Button
              label="Settings"
              size="sm"
              variant="ghost"
              href={to.preferences()}
              onClick={close}
            />
          </div>
        </div>
      }
    >
      <span
        className={shell.unread}
        data-count={unread === 0 ? undefined : unread > 99 ? '99+' : unread}
      >
        <IconButton
          label={label}
          tooltip={label}
          variant="ghost"
          icon={<Icon icon={BellIcon} size="md" />}
        />
      </span>
    </Popover>
  )
}
