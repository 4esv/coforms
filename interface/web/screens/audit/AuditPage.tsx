// The audit log (SCREENS.md 3.16): who changed what, when, from what to what.
// The address holds the filters and the open entry, so a link opens the same
// evidence, and the export holds everything that the filters match.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { LayoutPanel } from '@astryxdesign/core/Layout'
import { Link } from '@astryxdesign/core/Link'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { type ReactNode, type UIEvent, useMemo } from 'react'
import type { AuditEntry } from '../../../client/client.js'
import { useAllAgents } from '../../data/agents.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { usePeople } from '../../lib/session.js'
import { count, humanize, through } from '../../lib/words.js'
import { SideSheet } from '../../ui/dialogs.js'
import { FilterBar } from '../../ui/filters.js'
import { DownloadIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  TableOptions,
  usePhone,
  useTableSettings,
} from '../../ui/table.js'
import css from './audit.module.css'
import { Actor, EntryPanel, ObjectLink } from './EntryPanel.js'
import { exportOf, filterOf, useAudit, useEntry, useGrantForms, useNames } from './useAudit.js'
import { AREAS, auditTime, detailOf, EVENTS, objectOf, periodOptions, zoneName } from './words.js'

const CLEAR = {
  q: null,
  person: null,
  area: null,
  event: null,
  object: null,
  agent: null,
  period: null,
  open: null,
} as const
/** What stays in the table beside an open entry. */
const BESIDE = new Set(['time', 'person', 'action', 'object'])

export default function AuditPage(): ReactNode {
  const [search, change] = useSearch()
  const filter = useMemo(() => filterOf(search), [search])
  const phone = usePhone()
  const now = useNow()
  const names = useNames()
  const { people } = usePeople()
  const forms = useForms()
  const agents = useAllAgents()
  const audit = useAudit(filter)
  const grantForms = useGrantForms(audit.rows)
  const opened = Number(search.get('open')) || undefined
  const { entry, missing } = useEntry(opened, audit.rows)
  const panel = useResizable({
    defaultSize: 480,
    minSize: 380,
    maxSize: 720,
    autoSaveId: 'coforms.audit.entry',
  })

  const columns = useMemo<readonly DataColumn<AuditEntry>[]>(() => {
    const open = (row: AuditEntry): string => {
      const query = new URLSearchParams(search)
      query.set('open', String(row.seq))
      return `/audit?${query}`
    }
    return [
      {
        key: 'time',
        label: `Time (${zoneName(now)})`,
        width: pixel(172),
        locked: true,
        cell: (row) => (
          <time className="tnum" dateTime={new Date(row.at).toISOString()}>
            {auditTime(row.at, now)}
          </time>
        ),
      },
      {
        key: 'person',
        label: 'Person',
        width: pixel(160),
        cell: (row) => <Actor entry={row} />,
      },
      {
        key: 'action',
        label: 'Action',
        width: pixel(208),
        cell: (row) => (
          <Link href={open(row)} color="inherit" data-open-entry={row.seq}>
            {row.action}
          </Link>
        ),
      },
      {
        key: 'object',
        label: 'Object',
        width: pixel(184),
        cell: (row) => <ObjectLink entry={row} names={names} />,
      },
      {
        key: 'details',
        label: 'Details',
        width: proportional(1, { minWidth: 200 }),
        cell: (row) => {
          const slug = grantForms.get(row.seq)
          const words = detailOf(row, names, slug === undefined ? undefined : (names[slug] ?? slug))
          return (
            <span className={`truncate ${css.quiet}`} title={words}>
              {words}
            </span>
          )
        },
      },
      {
        key: 'sequence',
        label: 'Sequence',
        width: pixel(112),
        hidden: true,
        align: 'end',
        cell: (row) => <span className={`tnum ${css.quiet}`}>{row.seq.toLocaleString()}</span>,
      },
    ]
  }, [names, grantForms, now, search])
  const settings = useTableSettings('audit', columns)
  const beside = entry !== undefined && !phone
  const shown = useMemo(
    () =>
      beside
        ? columns
            .filter((column) => BESIDE.has(column.key))
            .map((column) =>
              column.key === 'object'
                ? { ...column, width: proportional(1, { minWidth: 120 }) }
                : column
            )
        : columns,
    [columns, beside]
  )

  const narrowed = Object.values(filter).some((value) => value !== '')
  const formOptions = (forms.data ?? []).map((form) => ({
    value: form.slug,
    label: form.title ?? humanize(form.slug),
  }))
  const aboutForm = formOptions.some((option) => option.value === filter.object)
  // An object that is no form came from an entry, which knows its name.
  const about = audit.rows?.find((row) => row.target.id === filter.object)
  const objects =
    filter.object === '' || aboutForm
      ? formOptions
      : [
          {
            value: filter.object,
            label: about === undefined ? 'One object' : objectOf(about, names).label,
          },
          ...formOptions,
        ]
  const agentOptions = (agents.data?.agents ?? []).map((agent) => ({
    value: agent.id,
    label: `${agent.name} (${agent.person.displayName})`,
  }))
  const clear = (): void => change(CLEAR)

  /** The next rows load before the reader reaches the end of the ones there are. */
  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const box = event.target as HTMLElement
    if (
      box.scrollHeight - box.scrollTop - box.clientHeight < 600 &&
      audit.moreProblem === undefined
    ) {
      audit.more()
    }
  }
  const last = audit.rows?.at(-1)

  const details =
    entry === undefined ? null : (
      <EntryPanel
        entry={entry}
        claimed={audit.claims.get(entry.seq)}
        names={names}
        form={grantForms.get(entry.seq)}
        onObject={(object) => change({ ...CLEAR, object }, { push: true })}
        onPerson={(person) => change({ ...CLEAR, person }, { push: true })}
        onAgent={(agent) => change({ ...CLEAR, agent }, { push: true })}
      />
    )

  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="Audit log"
          acts={[
            {
              label: 'Export CSV',
              icon: DownloadIcon,
              href: exportOf(filter),
              download: true,
              mark: 'data-export-audit',
            },
          ]}
        />
      }
    >
      {missing ? (
        <Banner
          status="warning"
          container="section"
          title="The event of this link does not exist, or you may not read it."
          endContent={<Button label="Show the log" size="sm" href={to.audit()} />}
        />
      ) : null}
      <FilterBar
        search={{
          label: 'Filter events',
          by: 'action, person or object',
          value: filter.q,
          onChange: (q) => change({ q, open: null }),
        }}
        filters={[
          {
            key: 'person',
            label: 'Person',
            value: filter.person,
            options: people.map((person) => ({ value: person.id, label: person.displayName })),
          },
          { key: 'area', label: 'Area', value: filter.area, options: AREAS },
          {
            key: 'event',
            label: 'Event',
            value: filter.event,
            options: EVENTS.filter((event) => filter.area === '' || event.area === filter.area),
          },
          { key: 'object', label: 'Form', value: filter.object, options: objects },
          // A server where nobody made an agent has nothing to choose from here.
          ...(agentOptions.length === 0
            ? []
            : [
                {
                  key: 'agent',
                  label: 'Agent',
                  value: filter.agent,
                  options: agentOptions,
                  more: true,
                },
              ]),
          {
            key: 'period',
            label: 'Period',
            value: filter.period,
            options: periodOptions(now),
            days: true,
          },
        ]}
        onFilter={(name, value) =>
          change({ [name]: value, open: null, ...(name === 'area' ? { event: null } : {}) })
        }
        onClear={clear}
        end={<TableOptions settings={settings} columns={columns} />}
      />
      {audit.fresh === 0 ? null : (
        <div className={css.fresh}>
          <Button
            label={`Show ${audit.fresh === 50 ? '50 or more' : ''} ${
              audit.fresh === 50 ? 'new events' : count(audit.fresh, 'new event')
            }`.replace(/ +/g, ' ')}
            size="sm"
            variant="ghost"
            onClick={audit.reload}
          />
        </div>
      )}
      <div className={css.region}>
        <div className={css.list} onScrollCapture={onScroll}>
          <DataTable
            label="Audit log"
            rows={audit.rows}
            rowKey={(row) => String(row.seq)}
            rowLabel={(row) => row.action}
            columns={shown}
            settings={settings}
            href={(row) => {
              const query = new URLSearchParams(search)
              query.set('open', String(row.seq))
              return `/audit?${query}`
            }}
            fetching={audit.fetching || audit.loadingMore}
            problem={audit.problem}
            onRetry={audit.reload}
            empty={
              narrowed ? (
                <NoResult what="events" onClear={clear} />
              ) : (
                <EmptyState
                  title="No events"
                  description="Every change of a request, a form, a person or a setting is recorded here."
                />
              )
            }
            previewed={beside ? String(entry.seq) : undefined}
            onPreview={(row) => change({ open: row === undefined ? null : String(row.seq) })}
            page={1}
            size={audit.rows?.length ?? 0}
            total={undefined}
            onPage={() => undefined}
            footer={
              <>
                <span className="tnum" data-loaded={audit.rows?.length ?? 0}>
                  {audit.hasMore
                    ? `Newest ${count(audit.rows?.length ?? 0, 'event')}${
                        last === undefined ? '' : `, back to ${auditTime(last.at, now)}`
                      }`
                    : count(audit.rows?.length ?? 0, 'event')}
                  {filter.period === '' || phone ? '' : '. A period counts days in UTC.'}
                </span>
                {audit.moreProblem === undefined ? null : (
                  <span className={css.error} role="alert">
                    {audit.moreProblem.message}
                  </span>
                )}
                {audit.hasMore ? (
                  <span className={css.end}>
                    <Button
                      label={audit.moreProblem === undefined ? 'Load older' : 'Try again'}
                      size="sm"
                      variant="ghost"
                      isLoading={audit.loadingMore}
                      onClick={audit.more}
                    />
                  </span>
                ) : null}
              </>
            }
            phone={(row) => ({
              title: row.action,
              fact: <span className={`tnum ${css.quiet}`}>{auditTime(row.at, now)}</span>,
              detail: (
                <>
                  <span>{through(row.actor?.displayName ?? 'System', row.agent)}</span>
                  {/* Who changed their own profile is not said twice. */}
                  {objectOf(row, names).label === row.actor?.displayName ? null : (
                    <span>{objectOf(row, names).label}</span>
                  )}
                </>
              ),
            })}
          />
        </div>
        {!beside || details === null ? null : (
          <>
            <ResizeHandle
              direction="horizontal"
              hasDivider
              isAlwaysVisible={false}
              resizable={panel.props}
              label="Resize the event"
            />
            <LayoutPanel width={panel.size} padding={0} role="complementary" label="Event">
              <div className={css.panelHead}>
                <h2>{entry.action}</h2>
                <IconButton
                  label="Close the event"
                  size="sm"
                  variant="ghost"
                  icon={<Icon icon="close" size="sm" />}
                  onClick={() => change({ open: null })}
                />
              </div>
              {details}
            </LayoutPanel>
          </>
        )}
      </div>
      {phone && entry !== undefined ? (
        <SideSheet open title={entry.action} onClose={() => change({ open: null })}>
          <h2 className={css.sheetTitle}>{entry.action}</h2>
          {details}
        </SideSheet>
      ) : null}
    </Page>
  )
}
