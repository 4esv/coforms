// The systems that forms read from and send to (SCREENS.md 3.14): which of them
// work, which do not, and since when.

import { Banner } from '@astryxdesign/core/Banner'
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useMemo } from 'react'
import { to } from '../../lib/addresses.js'
import { navigate, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count, humanize } from '../../lib/words.js'
import { FilterBar } from '../../ui/filters.js'
import { PlusIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { None, StatusText, When } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  TableOptions,
  useTableSettings,
} from '../../ui/table.js'
import type { Connection } from './api.js'
import css from './connections.module.css'
import { type UsedIn, useConnections, useUses } from './useConnections.js'
import { failedCall, type Health, healthOf, hostOf, PRESETS, type Preset, typeOf } from './words.js'

interface Row {
  readonly connection: Connection
  readonly health: Health
  readonly type: string
  readonly host: string | undefined
  readonly uses: readonly UsedIn[] | undefined
  readonly lastAt: number | undefined
  readonly failed: number
}

/** The ones that need somebody stand first. */
const URGENCY = ['failing', 'secret-missing', 'demo', 'unused', 'working']
const STATES = [
  { value: 'failing', label: 'Failing' },
  { value: 'secret-missing', label: 'Secret missing' },
  { value: 'working', label: 'Working' },
  { value: 'unused', label: 'Not called yet' },
]

const COLUMNS: readonly DataColumn<Row>[] = [
  {
    key: 'name',
    label: 'Name',
    width: proportional(1, { minWidth: 170 }),
    locked: true,
    cell: ({ connection }) => (
      <Link href={to.connections(connection.name)} color="inherit">
        {humanize(connection.name)}
      </Link>
    ),
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(144),
    cell: ({ health }) => (
      <span title={health.reason}>
        <StatusText status={health.state} />
      </span>
    ),
  },
  {
    key: 'since',
    label: 'Since',
    width: pixel(96),
    cell: ({ health }) =>
      health.since === undefined ? <None label="Not known" /> : <When at={health.since} />,
  },
  {
    key: 'purpose',
    label: 'Purpose',
    width: proportional(1.5, { minWidth: 160 }),
    leaves: 1,
    cell: ({ connection }) => connection.purpose ?? <None label="Not written" />,
  },
  { key: 'type', label: 'Type', width: pixel(124), cell: ({ type }) => type },
  {
    key: 'host',
    label: 'Host',
    width: proportional(1, { minWidth: 160 }),
    cell: ({ host }) => host ?? <None label="In the secret" />,
  },
  {
    key: 'uses',
    label: 'Used in',
    leaves: 2,
    width: proportional(1, { minWidth: 140 }),
    cell: ({ uses }) => {
      const [first, ...more] = uses ?? []
      return first === undefined ? (
        <None label={uses === undefined ? 'Not known' : 'No published form'} />
      ) : (
        <span className="truncate" title={uses?.map((form) => form.title).join(', ')}>
          {first.title}
          {more.length === 0 ? '' : ` +${more.length}`}
        </span>
      )
    },
  },
  {
    key: 'last',
    label: 'Last call',
    leaves: 3,
    width: pixel(100),
    cell: ({ lastAt }) => (lastAt === undefined ? <None label="Never" /> : <When at={lastAt} />),
  },
  {
    key: 'failed',
    label: 'Failed (last 10)',
    width: pixel(124),
    align: 'end',
    cell: ({ connection, failed }) =>
      failed === 0 ? (
        <span className={`tnum ${css.quiet}`}>0</span>
      ) : (
        <Link href={`${to.connections(connection.name)}?tab=calls`}>
          <span className={css.error}>{failed}</span>
        </Link>
      ),
  },
]

export default function ConnectionsPage(): ReactNode {
  const [search, change] = useSearch()
  const { demoPeople } = useSession()
  const connections = useConnections()
  const uses = useUses(connections.data)
  const settings = useTableSettings('connections', COLUMNS)
  const demo = demoPeople !== undefined

  const rows = useMemo<readonly Row[] | undefined>(
    () =>
      connections.data
        ?.map((connection) => ({
          connection,
          health: healthOf(connection),
          type: typeOf(connection),
          host: hostOf(connection.definition),
          uses: uses?.get(connection.name),
          lastAt: connection.calls?.reduce((last, call) => Math.max(last, call.at), 0) || undefined,
          failed: (connection.calls ?? []).filter(failedCall).length,
        }))
        .sort(
          (a, b) =>
            URGENCY.indexOf(a.health.state.key) - URGENCY.indexOf(b.health.state.key) ||
            a.connection.name.localeCompare(b.connection.name)
        ),
    [connections.data, uses]
  )
  const q = search.get('q') ?? ''
  const status = search.get('status') ?? ''
  const type = search.get('type') ?? ''
  const words = q.toLocaleLowerCase()
  const shown = rows?.filter(
    (row) =>
      `${humanize(row.connection.name)}\n${row.connection.purpose ?? ''}\n${row.host ?? ''}`
        .toLocaleLowerCase()
        .includes(words) &&
      (status === '' || row.health.state.key === status) &&
      (type === '' || row.type === type)
  )
  const clear = (): void => change({ q: null, status: null, type: null })
  const add = (
    <DropdownMenu
      button={{
        label: 'New connection',
        variant: 'primary',
        size: 'sm',
        icon: <Icon icon={PlusIcon} size="sm" />,
      }}
      alignment="end"
      menuWidth={320}
    >
      {(Object.entries(PRESETS) as [Preset, (typeof PRESETS)[Preset]][]).map(([key, preset]) => (
        <DropdownMenuItem
          key={key}
          label={preset.label}
          description={preset.description}
          onClick={() => navigate(`/connections/new?type=${key}`)}
        />
      ))}
    </DropdownMenu>
  )
  return (
    <Page body="fill" header={<PageHeader title="Connections" actions={demo ? null : add} />}>
      {demo ? (
        <Banner
          status="info"
          container="section"
          title="This is a demo. No other system is called, and connections cannot be changed."
        />
      ) : null}
      <FilterBar
        search={{
          label: 'Search connections',
          value: q,
          onChange: (text) => change({ q: text }),
        }}
        filters={[
          { key: 'status', label: 'Status', value: status, options: STATES },
          {
            key: 'type',
            label: 'Type',
            value: type,
            options: [...new Set((rows ?? []).map((row) => row.type))]
              .sort()
              .map((one) => ({ value: one, label: one })),
          },
        ]}
        onFilter={(name, value) => change({ [name]: value })}
        onClear={clear}
        end={<TableOptions settings={settings} columns={COLUMNS} />}
      />
      <DataTable
        label="Connections"
        rows={shown}
        rowKey={(row) => row.connection.name}
        rowLabel={(row) => humanize(row.connection.name)}
        columns={COLUMNS}
        settings={settings}
        href={(row) => to.connections(row.connection.name)}
        fetching={connections.fetching && rows !== undefined}
        problem={connections.problem}
        onRetry={() => void connections.reload()}
        empty={
          (rows ?? []).length > 0 ? (
            <NoResult what="connections" onClear={clear} />
          ) : (
            <EmptyState
              title="No connections"
              description="A connection lets a form read lists from another system and send it data."
              action={demo ? undefined : add}
            />
          )
        }
        page={1}
        size={Math.max(1, shown?.length ?? 1)}
        total={shown?.length}
        onPage={() => undefined}
        footer={<span className="tnum">{count(shown?.length ?? 0, 'connection')}</span>}
        phone={(row) => ({
          title: humanize(row.connection.name),
          fact: <StatusText status={row.health.state} />,
          detail: (
            <>
              <span>{row.type}</span>
              {row.health.since === undefined ? null : (
                <span>
                  since <When at={row.health.since} />
                </span>
              )}
            </>
          ),
        })}
      />
    </Page>
  )
}
