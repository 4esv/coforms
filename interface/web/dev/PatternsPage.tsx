// The patterns of the product with made-up data, for people who build screens:
// /dev/patterns in a development build. PATTERNS.md explains each.

import { Button } from '@astryxdesign/core/Button'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import type { Control, FormField, JsonValue } from '../../app/form.js'
import { Problem } from '../lib/errors.js'
import { useSearch } from '../lib/router.js'
import { STATUS } from '../lib/words.js'
import { Answers } from '../ui/answers.js'
import { DecisionBar } from '../ui/detail.js'
import { ActionDialog, Confirm, SideSheet } from '../ui/dialogs.js'
import { Field, Fields } from '../ui/fields.js'
import { FilterBar, ViewTabs } from '../ui/filters.js'
import {
  EmptyState,
  ErrorState,
  NoAccess,
  Page,
  PageHeader,
  PageSection,
  TextSkeleton,
} from '../ui/page.js'
import { Due, None, Person, StatusBadge, StatusText, When } from '../ui/status.js'
import {
  type DataColumn,
  DataTable,
  pixel,
  proportional,
  SelectionBar,
  TableOptions,
  useTableSettings,
} from '../ui/table.js'
import { Timeline } from '../ui/timeline.js'

const HOUR = 3_600_000
const now = Date.now()

interface Sample {
  readonly id: string
  readonly subject: string
  readonly owner: string
  readonly status: keyof typeof STATUS
  readonly dueAt: number | undefined
}

const LONG =
  'Replacement of the air handling units in the east wing, including the removal of the present units, the certification of the new ones and a week of supervised running'
const OWNERS = ['Ana Whitfield-Montgomery Castellanos de la Vega', 'Jon Ek', 'Mia Osei']
const SAMPLES: readonly Sample[] = Array.from({ length: 240 }, (_, index) => ({
  id: `REQ-${1001 + index}`,
  subject:
    index % 7 === 0
      ? LONG
      : (['Laptop for a new colleague', 'Travel to Leeds', 'Room B4'][index % 3] ?? ''),
  owner: OWNERS[index % 3] ?? '',
  status: (Object.keys(STATUS) as (keyof typeof STATUS)[])[index % 10] ?? 'waiting',
  dueAt: index % 5 === 0 ? undefined : now + (index % 9) * 14 * HOUR - 40 * HOUR,
}))

const SAMPLE_COLUMNS: readonly DataColumn<Sample>[] = [
  {
    key: 'id',
    label: 'Number',
    width: pixel(110),
    locked: true,
    sort: 'id',
    cell: (row) => <a href="/dev/patterns">{row.id}</a>,
  },
  {
    key: 'subject',
    label: 'Subject',
    width: proportional(3, { minWidth: 200 }),
    cell: (row) => row.subject,
  },
  {
    key: 'owner',
    label: 'Owner',
    width: proportional(1.5, { minWidth: 140 }),
    cell: (row) => <Person name={row.owner} />,
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(130),
    cell: (row) => <StatusText status={STATUS[row.status]} />,
  },
  {
    key: 'due',
    label: 'Due',
    width: pixel(140),
    sort: 'due',
    cell: (row) => <Due at={row.dueAt} />,
  },
]

const CONTROLS: readonly (readonly [Control, string, JsonValue | undefined])[] = [
  ['text', 'Text', 'Laptop for a new colleague'],
  ['long-text', 'Long text', LONG],
  ['number', 'Number', 12],
  ['money', 'Amount', 1849.5],
  ['date', 'Date', '2027-01-14'],
  ['select', 'One of several', 'Second'],
  ['multi-select', 'Several of several', ['First', 'Third']],
  ['radio', 'One of a few', 'First'],
  ['yes-no', 'Yes or no', 'yes'],
  ['checkbox', 'I have read the policy', true],
  ['email', 'Email', 'ana@example.org'],
  ['phone', 'Phone', '+44 20 7946 0000'],
  ['file', 'File', 'quote.pdf'],
  ['user', 'Person', undefined],
  [
    'repeating',
    'Rows',
    [
      { item: 'Laptop', price: 1699.5 },
      { item: 'Dock', price: 150 },
    ],
  ],
  ['signature', 'Signature', undefined],
  ['static', 'Text that asks nothing', 'Requests over 5,000 go to the director.'],
]
const FIELDS: readonly FormField[] = CONTROLS.map(([control, label, value], index) => ({
  key: control,
  control,
  label,
  options: ['First', 'Second', 'Third'],
  required: index % 3 === 0,
  editable: true,
  ...(value === undefined ? {} : { value }),
}))

export default function PatternsPage(): ReactNode {
  const [search, change] = useSearch()
  const [values, setValues] = useState<Record<string, JsonValue | undefined>>(() =>
    Object.fromEntries(FIELDS.map((field) => [field.key, field.value]))
  )
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<'dialog' | 'confirm' | 'sheet' | undefined>(undefined)
  const [reason, setReason] = useState('')
  const settings = useTableSettings('dev', SAMPLE_COLUMNS)
  const page = Number(search.get('page') ?? 1)
  const table = search.get('state') ?? 'rows'
  const rows = SAMPLES.slice((page - 1) * 25, page * 25)
  return (
    <Page
      header={
        <PageHeader
          title="Patterns"
          description="Every pattern of interface/web/ui with made-up data."
          badge={<StatusBadge status={STATUS['in-review']} />}
          parent={{ label: 'Inbox', href: '/inbox' }}
          facts={['One fact', 'Another fact']}
          acts={[{ label: 'Secondary' }, { label: 'Primary', primary: true }]}
          more={[{ label: 'What seldom happens' }]}
          tabs={
            <ViewTabs
              label="State of the table"
              value={table}
              onChange={(state) => change({ state: state === 'rows' ? null : state })}
              views={['rows', 'one', 'loading', 'empty', 'error'].map((key) => ({
                key,
                label: key,
                count: key === 'rows' ? 240 : undefined,
              }))}
            />
          }
        />
      }
    >
      {selected.size > 0 ? (
        <SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
          <Button label="Reassign" size="sm" variant="ghost" />
        </SelectionBar>
      ) : (
        <FilterBar
          search={{
            label: 'Search subject',
            value: search.get('q') ?? '',
            onChange: (q) => change({ q }),
          }}
          filters={[
            {
              key: 'status',
              label: 'Status',
              value: search.get('status') ?? '',
              options: Object.values(STATUS).map((entry) => ({
                value: entry.key,
                label: entry.label,
              })),
            },
          ]}
          onFilter={(key, value) => change({ [key]: value })}
          onClear={() => change({ q: null, status: null })}
          end={<TableOptions settings={settings} columns={SAMPLE_COLUMNS} />}
        />
      )}
      <div style={{ blockSize: 420, display: 'flex' }}>
        <DataTable
          label="Samples"
          rows={
            table === 'loading'
              ? undefined
              : table === 'empty'
                ? []
                : table === 'error'
                  ? undefined
                  : table === 'one'
                    ? rows.slice(0, 1)
                    : rows
          }
          problem={table === 'error' ? new Problem('server', 'The server is busy.') : undefined}
          onRetry={() => change({ state: null })}
          rowKey={(row) => row.id}
          rowLabel={(row) => row.id}
          columns={SAMPLE_COLUMNS}
          settings={settings}
          href={() => '/dev/patterns'}
          empty={<EmptyState title="No samples" />}
          sort={{ key: 'id' }}
          onSort={() => undefined}
          selected={selected}
          onSelect={setSelected}
          page={page}
          size={25}
          total={table === 'one' ? 1 : 240}
          onPage={(next) => change({ page: String(next) })}
          phone={(row) => ({ title: row.subject, fact: <Due at={row.dueAt} />, detail: row.id })}
        />
      </div>
      <div style={{ padding: 24, maxInlineSize: 840 }}>
        <PageSection title="Values">
          <Answers
            answers={FIELDS.map((field) => ({
              key: field.key,
              label: field.label ?? '',
              control: field.control,
              value: field.value,
            }))}
          />
        </PageSection>
        <PageSection title="Fields" note="An error stands at its field.">
          <Fields>
            {FIELDS.map((field, index) => (
              <Field
                key={field.key}
                field={field}
                value={values[field.key]}
                onChange={(value) => setValues((held) => ({ ...held, [field.key]: value }))}
                error={index === 2 ? 'Must be at most 10.' : undefined}
              />
            ))}
          </Fields>
        </PageSection>
        <PageSection title="People and times">
          <p>
            <Person name={OWNERS[0] ?? ''} /> <When at={now - 90 * HOUR} />{' '}
            <Due at={now - 50 * HOUR} /> <Due at={now + 3 * HOUR} /> <None />
          </p>
        </PageSection>
        <PageSection title="Timeline">
          <Timeline
            items={[
              {
                key: 3,
                at: now - HOUR,
                who: 'Jon Ek',
                what: 'approved Budget check',
                tone: 'success',
                quote: 'Within the budget of this year.',
              },
              {
                key: 2,
                at: now - 30 * HOUR,
                who: 'Mia Osei',
                what: 'returned the request at Manager',
                tone: 'warning',
                quote: 'The quote is out of date.',
              },
              { key: 1, at: now - 31 * HOUR, who: 'You', what: 'submitted the request' },
            ]}
          />
        </PageSection>
        <PageSection title="Dialogs">
          <Button label="Dialog" onClick={() => setOpen('dialog')} />{' '}
          <Button label="Confirmation" onClick={() => setOpen('confirm')} />{' '}
          <Button label="Side sheet" onClick={() => setOpen('sheet')} />
        </PageSection>
        <PageSection title="States">
          <TextSkeleton />
          <NoAccess compact />
          <ErrorState compact problem={new Problem('offline', '')} />
          <DecisionBar note="Your decision on Budget check">
            <Button label="Return for changes" />
            <Button label="Approve" variant="primary" />
          </DecisionBar>
        </PageSection>
      </div>
      <ActionDialog
        open={open === 'dialog'}
        title="Withdraw REQ-1042"
        description="It leaves every inbox."
        onClose={() => setOpen(undefined)}
        action={{
          label: 'Withdraw request',
          destructive: true,
          onAction: async () => new Problem('conflict', 'Somebody approved it a moment ago.'),
        }}
      >
        <TextArea label="Reason" value={reason} onChange={setReason} />
      </ActionDialog>
      <Confirm
        open={open === 'confirm'}
        title="Delete the view?"
        description="The requests are not affected."
        actionLabel="Delete view"
        onAction={() => undefined}
        onClose={() => setOpen(undefined)}
      />
      <SideSheet open={open === 'sheet'} title="Details" onClose={() => setOpen(undefined)}>
        <TextSkeleton lines={8} />
      </SideSheet>
    </Page>
  )
}
