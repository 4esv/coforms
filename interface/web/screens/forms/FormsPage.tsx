// The forms (SCREENS.md 3.6). Somebody who looks for a form gets a catalog to
// start from; somebody who runs forms gets a table with what each one is doing.
// The scopes choose the depth, and the server answers for what they may read.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useMemo, useState } from 'react'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { duration } from '../../lib/words.js'
import { FilterBar } from '../../ui/filters.js'
import { PlusIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { None, Person, type State, StatusText, When } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  TableOptions,
  useTableSettings,
} from '../../ui/table.js'
import { Catalog } from './Catalog.js'
import {
  type FormRow,
  type OpenWork,
  type Owner,
  type Publication,
  titleOf,
  useOpenWork,
  useOwners,
  usePerformance,
  usePublications,
  useUnpublished,
} from './data.js'
import { DuplicateDialog, FormMenu, useMayChange, useMayCreate } from './FormActions.js'
import css from './forms.module.css'

export default function FormsPage(): ReactNode {
  const session = useSession()
  const runs = session.can('flow.build') || session.can('flow.edit')
  return runs ? <FormTable /> : <Catalog />
}

/** One row with every fact that came so far. */
interface Row {
  readonly form: FormRow
  readonly title: string
  readonly state: State
  readonly work: OpenWork | undefined
  readonly medianMs: number | undefined
  readonly owners: readonly Owner[]
  readonly publication: Publication | undefined
}

const STATES = [
  { value: 'published', label: 'Published' },
  { value: 'changed', label: 'Unpublished changes' },
  { value: 'draft', label: 'Draft' },
]

function stateOf(form: FormRow, changes: number | undefined): State {
  if (form.publishedVersion === undefined) return { key: 'draft', label: 'Draft', tone: 'neutral' }
  if (changes !== undefined && changes > 0) {
    return {
      key: 'changed',
      label: `${changes} unpublished ${changes === 1 ? 'change' : 'changes'}`,
      tone: 'warning',
    }
  }
  return { key: 'published', label: 'Published', tone: 'success' }
}

type SortKey = 'form' | 'status' | 'open' | 'overdue' | 'time' | 'published'
const ORDERS: Readonly<Record<SortKey, (row: Row) => string | number | undefined>> = {
  form: (row) => row.title.toLocaleLowerCase(),
  status: (row) => row.state.key,
  open: (row) => row.work?.open,
  overdue: (row) => row.work?.overdue,
  time: (row) => row.medianMs,
  published: (row) => row.publication?.at,
}
const NUMBERS = new Set<string>(['open', 'overdue', 'time', 'published'])

/** Sorted by one column; a form without the value stands last in both directions. */
export function sorted(rows: readonly Row[], key: SortKey, descending: boolean): Row[] {
  const value = ORDERS[key]
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1
    const by = typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)
    return (descending ? -by : by) || a.title.localeCompare(b.title)
  })
}

function FormTable(): ReactNode {
  const [search, change] = useSearch()
  const session = useSession()
  const forms = useForms()
  const mayChange = useMayChange()
  const mayCreate = useMayCreate()
  const admin = session.can('org.grants')
  const [copied, setCopied] = useState<FormRow | undefined>(undefined)

  const list = forms.data as readonly FormRow[] | undefined
  const running = useMemo(
    () => (list ?? []).filter((form) => form.publishedVersion !== undefined).map((f) => f.slug),
    [list]
  )
  const mine = useMemo(() => (list ?? []).filter((form) => mayChange(form.slug)), [list, mayChange])
  const work = useOpenWork(true)
  const performance = usePerformance(running)
  const unpublished = useUnpublished(mine)
  const publications = usePublications(true)
  const owners = useOwners(admin)

  const rows = useMemo<readonly Row[] | undefined>(
    () =>
      list?.map((form) => ({
        form,
        title: titleOf(form),
        state: stateOf(form, unpublished.data?.get(form.slug)),
        work:
          form.publishedVersion === undefined || work.data === undefined
            ? undefined
            : (work.data.get(form.slug) ?? { open: 0, overdue: 0 }),
        medianMs: performance.data?.get(form.slug)?.totals.endToEnd.medianMs,
        owners: owners.data?.get(form.slug) ?? [],
        publication: publications.data?.get(form.slug),
      })),
    [list, work.data, performance.data, unpublished.data, publications.data, owners.data]
  )

  const columns = useMemo<readonly DataColumn<Row>[]>(() => {
    const number = (value: number | undefined, href: string, late = false): ReactNode =>
      value === undefined ? (
        <None label="Not counted" />
      ) : value === 0 ? (
        <span className={`tnum ${css.quiet}`}>0</span>
      ) : (
        <Link href={href}>
          <span className={late ? css.late : 'tnum'}>{value.toLocaleString()}</span>
        </Link>
      )
    const all: readonly (DataColumn<Row> | undefined)[] = [
      {
        key: 'form',
        label: 'Form',
        width: proportional(1, { minWidth: 220 }),
        locked: true,
        sort: 'form',
        cell: ({ form, title }) => (
          <span className={css.name}>
            <Link
              href={mayChange(form.slug) ? to.editForm(form.slug) : to.newRequest(form.slug)}
              color="inherit"
              data-form={form.slug}
            >
              {title}
            </Link>
            {form.description === undefined ? null : (
              <span className={`truncate ${css.quiet}`}>{form.description}</span>
            )}
          </span>
        ),
      },
      {
        key: 'status',
        label: 'Status',
        width: pixel(178),
        sort: 'status',
        cell: ({ state }) => <StatusText status={state} />,
      },
      {
        key: 'version',
        label: 'Version',
        width: pixel(72),
        align: 'end',
        cell: ({ form }) =>
          form.publishedVersion === undefined ? (
            <None label="Never published" />
          ) : (
            <span className="tnum">{form.publishedVersion}</span>
          ),
      },
      {
        key: 'open',
        label: 'Open',
        width: pixel(72),
        align: 'end',
        sort: 'open',
        cell: ({ form, work: held }) =>
          number(held?.open, to.requests({ form: form.slug, status: 'waiting' })),
      },
      {
        key: 'overdue',
        label: 'Overdue',
        width: pixel(88),
        align: 'end',
        sort: 'overdue',
        cell: ({ form, work: held }) =>
          number(held?.overdue, to.requests({ form: form.slug, view: 'overdue' }), true),
      },
      {
        key: 'time',
        label: 'Typical time',
        width: pixel(112),
        align: 'end',
        sort: 'time',
        cell: ({ medianMs }) =>
          medianMs === undefined ? (
            <None label="Fewer than five were completed" />
          ) : (
            <span className="tnum" title="Half of the requests of the last 12 weeks took less">
              {duration(medianMs)}
            </span>
          ),
      },
      admin
        ? {
            key: 'owner',
            label: 'Owner',
            width: pixel(178),
            cell: ({ owners: held }) => {
              const [first, ...more] = held
              return first === undefined ? (
                <None label="Administrators only" />
              ) : (
                <span className={css.several}>
                  <Person id={first.id} name={first.name} />
                  {more.length === 0 ? null : (
                    <span className={css.quiet}>{`+${more.length}`}</span>
                  )}
                </span>
              )
            },
          }
        : undefined,
      {
        key: 'published',
        label: 'Last published',
        width: pixel(126),
        sort: 'published',
        cell: ({ publication }) =>
          publication === undefined ? <None label="Never" /> : <When at={publication.at} />,
      },
      {
        key: 'publisher',
        label: 'Published by',
        width: pixel(168),
        hidden: true,
        cell: ({ publication }) =>
          publication === undefined ? (
            <None label="Nobody" />
          ) : (
            <Person id={publication.by} name={publication.name ?? 'Unknown person'} />
          ),
      },
      {
        key: 'actions',
        label: 'Actions',
        width: pixel(80),
        align: 'end',
        locked: true,
        cell: ({ form }) => <FormMenu form={form} onDuplicate={setCopied} />,
      },
    ]
    return all.filter((column) => column !== undefined)
  }, [admin, mayChange])
  const settings = useTableSettings('forms', columns)

  const q = search.get('q') ?? ''
  const status = search.get('status') ?? ''
  const owner = search.get('owner') ?? ''
  const category = search.get('category') ?? ''
  const sort =
    (Object.keys(ORDERS) as SortKey[]).find((key) => key === search.get('sort')) ?? 'form'
  const descending =
    search.get('order') === null ? NUMBERS.has(sort) : search.get('order') === 'desc'
  const words = q.toLocaleLowerCase()
  const matching = rows?.filter(
    (row) =>
      `${row.title}\n${row.form.slug}\n${row.form.description ?? ''}`
        .toLocaleLowerCase()
        .includes(words) &&
      (status === '' || row.state.key === status) &&
      (owner === '' || row.owners.some((one) => one.id === owner)) &&
      (category === '' || row.form.category === category)
  )
  const everyone = new Map((rows ?? []).flatMap((row) => row.owners.map((o) => [o.id, o.name])))
  const categories = [...new Set((list ?? []).flatMap((form) => form.category ?? []))].sort()
  const clear = (): void => change({ q: null, status: null, owner: null, category: null })
  const page = Math.max(1, Number(search.get('page')) || 1)
  const SIZE = 100

  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="Forms"
          actions={
            mayCreate ? (
              <Button
                label="New form"
                variant="primary"
                size="sm"
                icon={<Icon icon={PlusIcon} size="sm" />}
                href={to.newForm()}
                {...{ 'data-new-form': '' }}
              />
            ) : null
          }
        />
      }
    >
      <FilterBar
        search={{ label: 'Search forms', value: q, onChange: (text) => change({ q: text }) }}
        filters={[
          { key: 'status', label: 'Status', value: status, options: STATES },
          {
            key: 'category',
            label: 'Category',
            value: category,
            options: categories.map((name) => ({ value: name, label: name })),
            shown: categories.length > 0,
          },
          {
            key: 'owner',
            label: 'Owner',
            value: owner,
            options: [...everyone]
              .map(([value, label]) => ({ value, label }))
              .sort((a, b) => a.label.localeCompare(b.label)),
            shown: admin,
          },
        ]}
        onFilter={(name, value) => change({ [name]: value, page: null })}
        onClear={clear}
        end={<TableOptions settings={settings} columns={columns} />}
      />
      <DataTable
        label="Forms"
        rows={
          matching === undefined
            ? undefined
            : sorted(matching, sort, descending).slice((page - 1) * SIZE, page * SIZE)
        }
        rowKey={(row) => row.form.slug}
        rowLabel={(row) => row.title}
        columns={columns}
        settings={settings}
        href={(row) =>
          mayChange(row.form.slug) ? to.editForm(row.form.slug) : to.newRequest(row.form.slug)
        }
        fetching={forms.fetching && rows !== undefined}
        problem={forms.problem}
        onRetry={() => void forms.reload()}
        empty={
          (list ?? []).length > 0 ? (
            <NoResult what="forms" onClear={clear} />
          ) : (
            <EmptyState
              title="No forms yet"
              description="A form holds the questions of a request and the steps that it goes through."
              {...(mayCreate ? { action: <Button label="New form" href={to.newForm()} /> } : {})}
            />
          )
        }
        sort={{ key: sort, descending }}
        onSort={(key, down) =>
          change({
            sort: key === 'form' ? null : key,
            order: down === NUMBERS.has(key) ? null : down ? 'desc' : 'asc',
          })
        }
        page={page}
        size={SIZE}
        sizes={[SIZE]}
        total={matching?.length}
        onPage={(next) => change({ page: next === 1 ? null : String(next) })}
        phone={(row) => ({
          title: row.title,
          fact: <StatusText status={row.state} />,
          detail: (
            <>
              {row.work === undefined ? null : <span>{`${row.work.open} open`}</span>}
              {row.work === undefined || row.work.overdue === 0 ? null : (
                <span className={css.late}>{`${row.work.overdue} overdue`}</span>
              )}
              {row.medianMs === undefined ? null : (
                <span>{`typically ${duration(row.medianMs)}`}</span>
              )}
            </>
          ),
        })}
      />
      <DuplicateDialog
        form={copied}
        taken={(list ?? []).map((form) => form.slug)}
        onClose={() => setCopied(undefined)}
      />
    </Page>
  )
}
