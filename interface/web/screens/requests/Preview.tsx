// The panel beside the list: enough of a request to decide whether to open it.

import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import type { ReactNode } from 'react'
import { answersOf, useRequest } from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { statusOf } from '../../lib/words.js'
import { Answers } from '../../ui/answers.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { Due, Person, StatusBadge, When } from '../../ui/status.js'
import { Approvals } from '../request/Approvals.js'
import { Assignees, formOf, isOpen } from './columns.js'
import css from './requests.module.css'

const SHOWN = 6

export function Preview(props: {
  readonly row: RequestRow
  readonly onClose: () => void
}): ReactNode {
  const { row } = props
  const { view, form, formLoading, timeline } = useRequest(row.id)
  const answers =
    view.data === undefined || formLoading
      ? []
      : answersOf(view.data, form)
          .filter((answer) => (answer.value ?? '') !== '')
          .slice(0, SHOWN)
  return (
    <div className={css.preview} data-preview={row.id}>
      <div className={css.previewTitle}>
        <div className={css.previewHead} style={{ alignSelf: 'stretch' }}>
          <span className="tnum">{row.number}</span>
          <StatusBadge status={statusOf(row)} />
          <span className={css.previewOpen}>
            <Button label="Open request" size="sm" href={to.request(row.id)} />
          </span>
          <IconButton
            label="Close the preview"
            size="sm"
            variant="ghost"
            icon={<Icon icon="close" size="sm" />}
            onClick={props.onClose}
          />
        </div>
        <Heading level={2}>{row.subject}</Heading>
      </div>
      <MetadataList columns="single" label={{ position: 'start', width: 104 }}>
        <MetadataListItem label="Form">{formOf(row)}</MetadataListItem>
        <MetadataListItem label="Requester">
          <Person id={row.starter.id} name={row.starter.displayName} />
        </MetadataListItem>
        <MetadataListItem label="Submitted">
          <When at={row.submittedAt} />
        </MetadataListItem>
        {isOpen(row) ? (
          <>
            <MetadataListItem label="Assigned to">
              <Assignees row={row} />
            </MetadataListItem>
            <MetadataListItem label="Due">
              <Due at={row.dueAt} />
            </MetadataListItem>
          </>
        ) : (
          <MetadataListItem label="Closed">
            <When at={row.doneAt} />
          </MetadataListItem>
        )}
      </MetadataList>
      {view.problem !== undefined ? (
        <ErrorState problem={view.problem} what="The request" compact />
      ) : view.data === undefined ? (
        <TextSkeleton lines={6} />
      ) : (
        <>
          <section>
            <h3>Approvals</h3>
            <Approvals view={view.data} row={row} timeline={timeline.data} compact />
          </section>
          {answers.length === 0 ? null : (
            <section>
              <h3>Answers</h3>
              <Answers answers={answers} names={view.data.names} />
            </section>
          )}
        </>
      )}
    </div>
  )
}
