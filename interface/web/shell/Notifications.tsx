// The bell. Until the server keeps notifications (GET /notifications), it shows
// what waits on the reader, which every server answers.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { List, ListItem } from '@astryxdesign/core/List'
import { Popover } from '@astryxdesign/core/Popover'
import { type ReactNode, useState } from 'react'
import { useInboxItems } from '../data/requests.js'
import { to } from '../lib/addresses.js'
import { usePath } from '../lib/router.js'
import { humanize } from '../lib/words.js'
import { BellIcon } from '../ui/icons.js'
import { EmptyState } from '../ui/page.js'
import { Due } from '../ui/status.js'
import css from './shell.module.css'

const SHOWN = 6

export function Notifications(): ReactNode {
  const items = useInboxItems() ?? []
  const path = usePath()
  const [openAt, setOpenAt] = useState<string | undefined>(undefined)
  const open = openAt === path
  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => setOpenAt(next ? path : undefined)}
      alignment="end"
      width={360}
      padding={0}
      label="Notifications"
      content={
        items.length === 0 ? (
          <EmptyState compact title="Nothing waits on you" />
        ) : (
          <List hasDividers density="compact" header="Waiting on you">
            {items.slice(0, SHOWN).map((item) => (
              <ListItem
                key={`${item.instanceId}/${item.step}`}
                href={to.request(item.instanceId)}
                label={humanize(item.flowSlug)}
                description={humanize(item.step)}
                endContent={<Due at={item.dueAt} />}
              />
            ))}
            <ListItem href={to.inbox()} label="Open Inbox" />
          </List>
        )
      }
    >
      <span
        className={css.unread}
        data-count={items.length === 0 ? undefined : items.length > 99 ? '99+' : items.length}
      >
        <IconButton
          label={
            items.length === 0 ? 'Notifications' : `Notifications: ${items.length} waiting on you`
          }
          variant="ghost"
          icon={<Icon icon={BellIcon} size="md" />}
        />
      </span>
    </Popover>
  )
}
