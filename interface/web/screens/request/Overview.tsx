// The panel beside a request: its approvals and its details, and its files.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { useToast } from '@astryxdesign/core/Toast'
import type { ReactNode } from 'react'
import type { InstanceView, TimelineEntry } from '../../../client/client.js'
import type { Answer, RequestReads } from '../../data/request.js'
import { to } from '../../lib/addresses.js'
import { usePeople } from '../../lib/session.js'
import { count, exactTime, humanize } from '../../lib/words.js'
import { CopyIcon, FileIcon } from '../../ui/icons.js'
import { EmptyState } from '../../ui/page.js'
import { When } from '../../ui/status.js'
import { Approvals } from './Approvals.js'
import css from './request.module.css'

export function Overview(props: {
  readonly view: InstanceView
  readonly reads: RequestReads
  readonly number: string
}): ReactNode {
  const { view, reads } = props
  const { row } = reads
  const toast = useToast()
  const dueAt = view.tracker.find((entry) => entry.key === view.status.currentStep)?.dueAt
  return (
    <div className={css.overview}>
      <section aria-label="Approvals">
        <h3>Approvals</h3>
        <Approvals view={view} row={row} form={reads.form} timeline={reads.timeline.data} />
      </section>
      {row === undefined ? null : (
        <section aria-label="Details">
          <h3>Details</h3>
          <MetadataList columns="single" label={{ position: 'start', width: 112 }}>
            <MetadataListItem label="Number">
              <span className={css.copyable}>
                <span className="tnum">{props.number}</span>
                <IconButton
                  label="Copy the link to this request"
                  tooltip="Copy link"
                  size="sm"
                  variant="ghost"
                  icon={<Icon icon={CopyIcon} size="xsm" color="secondary" />}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(new URL(to.request(props.number), window.location.href).href)
                      .then(() => toast({ body: 'Link copied' }))
                  }}
                />
              </span>
            </MetadataListItem>
            <MetadataListItem label="Form">
              <Link href={to.form(row.flowSlug)}>
                {`${row.flowTitle ?? humanize(row.flowSlug)}, version ${row.version}`}
              </Link>
            </MetadataListItem>
            <MetadataListItem label="Submitted">
              {row.submittedAt === undefined ? <When at={undefined} /> : exactTime(row.submittedAt)}
            </MetadataListItem>
            {dueAt === undefined ? null : (
              <MetadataListItem label="Due">{exactTime(dueAt)}</MetadataListItem>
            )}
            {row.revisions === 0 ? null : (
              <MetadataListItem label="Returned">{count(row.revisions, 'time')}</MetadataListItem>
            )}
            {row.doneAt === undefined ? null : (
              <MetadataListItem label="Closed">{exactTime(row.doneAt)}</MetadataListItem>
            )}
          </MetadataList>
        </section>
      )}
    </div>
  )
}

/** The files that the answers name, with the question, the person and the time. */
export function Files(props: {
  readonly files: readonly Answer[]
  readonly view: InstanceView
  readonly acts: ReadonlyMap<string, TimelineEntry>
}): ReactNode {
  const { files, view } = props
  const { nameOf } = usePeople()
  if (files.length === 0) return <EmptyState compact title="No files" />
  return (
    <div className={css.fileList}>
      <ul className={css.files}>
        {files.map((file) => {
          const by = props.acts.get(file.step ?? '')
          return (
            <li key={file.key} data-file={file.key}>
              <Icon icon={FileIcon} size="sm" color="secondary" />
              <div>
                <p className={css.fileName}>{String(file.value)}</p>
                <p className={css.quiet}>{file.label}</p>
                {by === undefined ? null : (
                  <p className={css.quiet}>
                    {by.actor === undefined ? null : `${nameOf(by.actor, view.names)}, `}
                    <When at={by.at} />
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <p className={css.quiet}>The request keeps the name of a file, not its content.</p>
    </div>
  )
}
