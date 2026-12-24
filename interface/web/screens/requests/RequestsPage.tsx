// The list of requests (SCREENS.md 3.1): every request that the reader may see,
// as one dense table. The address holds the view, the filters, the order, the
// page and the open preview.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { LayoutPanel } from '@astryxdesign/core/Layout'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { exportInstancesUrl } from '../../../client/client.js'
import {
  filterOf,
  PAGE_SIZES,
  type RequestRow,
  STATUS_FILTERS,
  useForms,
  useRequests,
  useViewCounts,
  VIEWS,
} from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { humanize, statusOf } from '../../lib/words.js'
import { FilterBar, ViewTabs } from '../../ui/filters.js'
import { DownloadIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { Due, StatusText } from '../../ui/status.js'
import { DataTable, NoResult, TableOptions, usePhone, useTableSettings } from '../../ui/table.js'
import { BulkActions } from './BulkActions.js'
import { Assignees, COLUMNS, formOf, isOpen } from './columns.js'
import { Preview } from './Preview.js'
import css from './requests.module.css'

const key = (row: RequestRow): string => row.id

export default function RequestsPage(): ReactNode {
  const [search, change] = useSearch()
  const filter = useMemo(() => filterOf(search), [search])
  const session = useSession()
  const phone = usePhone()
  const toast = useToast()
  const list = useRequests(filter)
  const counts = useViewCounts()
  const forms = useForms()
  const settings = useTableSettings('requests', COLUMNS)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const panel = useResizable({
    defaultSize: 400,
    minSize: 340,
    maxSize: 560,
    autoSaveId: 'coforms.requests.preview',
  })

  const rows = list.data?.items as readonly RequestRow[] | undefined
  // A selection belongs to the rows that show; another filter begins another.
  const scope = `${filter.view} ${filter.q} ${filter.form} ${filter.status} ${filter.step} ${filter.page}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scope is what resets it
  useEffect(() => setSelected(new Set()), [scope])
  const chosen = (rows ?? []).filter((row) => selected.has(row.id))
  const previewed = phone ? undefined : rows?.find((row) => row.id === search.get('open'))

  const narrowed =
    filter.q !== '' || filter.form !== '' || filter.status !== '' || filter.step !== ''
  const clear = (): void => change({ q: null, form: null, status: null, step: null, page: null })
  const views = VIEWS.filter(
    (view) =>
      view.key !== 'no-assignee' || session.can('task.reassign') || (counts['no-assignee'] ?? 0) > 0
  )
  const steps = useMemo(
    () => [...new Set((rows ?? []).flatMap((row) => row.steps.map((step) => step.key)))],
    [rows]
  )
  const view = VIEWS.find((entry) => entry.key === filter.view)
  const columns = useMemo(
    () => (filter.form === '' ? COLUMNS : COLUMNS.filter((column) => column.key !== 'form')),
    [filter.form]
  )
  const without = rows?.every((row) => row.subject === undefined) === true
  const shownColumns = useMemo(
    // A server that names no subject leaves the column out rather than repeat the form.
    () => (without ? columns.filter((column) => column.key !== 'subject') : columns),
    [columns, without]
  )

  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="Requests"
          actions={
            phone ? null : (
              <>
                <Button
                  label="Export"
                  size="sm"
                  icon={<Icon icon={DownloadIcon} size="sm" />}
                  href={exportInstancesUrl(
                    filter.form || undefined,
                    filter.step || undefined,
                    filter.status || undefined,
                    undefined,
                    filter.view === 'mine' ? 'me' : undefined,
                    filter.q || undefined
                  )}
                  {...{ download: '' }}
                />
                <MoreMenu
                  label="More actions"
                  size="sm"
                  alignment="end"
                  items={[
                    {
                      label: 'Copy link to this view',
                      onClick: () => {
                        void navigator.clipboard
                          .writeText(window.location.href)
                          .then(() => toast({ body: 'Link copied' }))
                      },
                    },
                    { label: 'Print list', onClick: () => window.print() },
                  ]}
                />
              </>
            )
          }
          tabs={
            <ViewTabs
              label="Views"
              value={filter.view}
              onChange={(next) =>
                change(
                  {
                    view: next === 'all' ? null : next,
                    sort: null,
                    status: null,
                    page: null,
                    open: null,
                  },
                  { push: true }
                )
              }
              views={views.map((entry) => ({ ...entry, count: counts[entry.key] }))}
            />
          }
        />
      }
    >
      {chosen.length > 0 ? (
        <BulkActions rows={chosen} onDone={(stay) => setSelected(new Set(stay))} />
      ) : (
        <FilterBar
          search={{
            label: 'Search number or person',
            value: filter.q,
            onChange: (q) => change({ q, page: null }),
          }}
          filters={[
            {
              key: 'status',
              label: 'Status',
              value: filter.status,
              options: STATUS_FILTERS,
              shown: ['all', 'mine'].includes(filter.view),
            },
            {
              key: 'form',
              label: 'Form',
              value: filter.form,
              options: (forms.data ?? []).map((form) => ({
                value: form.slug,
                label: form.title ?? humanize(form.slug),
              })),
            },
            {
              key: 'step',
              label: 'Step',
              value: filter.step,
              options: steps.map((step) => ({ value: step, label: humanize(step) })),
              shown: filter.form !== '',
            },
          ]}
          onFilter={(name, value) =>
            change({ [name]: value, page: null, ...(name === 'form' ? { step: null } : {}) })
          }
          onClear={clear}
          end={<TableOptions settings={settings} columns={shownColumns} />}
        />
      )}
      <div className={css.region}>
        <div className={css.list}>
          <DataTable
            label="Requests"
            rows={rows}
            rowKey={key}
            rowLabel={(row) => row.number}
            columns={shownColumns}
            settings={settings}
            href={(row) => to.request(row.id)}
            fetching={list.fetching && rows !== undefined}
            problem={list.problem}
            onRetry={() => void list.reload()}
            empty={
              narrowed ? (
                <NoResult what="requests" onClear={clear} />
              ) : filter.view === 'all' || filter.view === 'mine' ? (
                <EmptyState
                  title="No requests"
                  description="Requests that you submit or work on are listed here."
                  action={<Button label="New request" href={to.newRequest()} />}
                />
              ) : (
                <EmptyState
                  title={EMPTY[filter.view] ?? `No requests in ${view?.label ?? 'this view'}`}
                />
              )
            }
            sort={{ key: filter.sort, descending: filter.sort === 'submitted' }}
            onSort={(sort) => change({ sort: sort === view?.sort ? null : sort, page: null })}
            selected={selected}
            onSelect={setSelected}
            previewed={previewed?.id}
            onPreview={(row) => change({ open: row?.id ?? null })}
            page={filter.page}
            size={filter.size}
            sizes={PAGE_SIZES}
            total={list.data?.total}
            onPage={(page) =>
              change({ page: page === 1 ? null : String(page), open: null }, { push: true })
            }
            onSize={(size) => change({ size: size === 50 ? null : String(size), page: null })}
            phone={(row) => ({
              title: row.subject ?? formOf(row),
              fact:
                isOpen(row) && row.dueAt !== undefined ? (
                  <Due at={row.dueAt} />
                ) : (
                  <StatusText status={statusOf(row)} />
                ),
              detail: (
                <>
                  <span className="tnum">{row.number}</span>
                  <span>{row.subject === undefined ? row.starter.displayName : formOf(row)}</span>
                  {isOpen(row) ? <Assignees row={row} /> : null}
                </>
              ),
            })}
          />
        </div>
        {previewed === undefined ? null : (
          <>
            <ResizeHandle
              direction="horizontal"
              hasDivider
              isAlwaysVisible={false}
              resizable={panel.props}
              label="Resize the preview"
            />
            <LayoutPanel width={panel.size} padding={0} role="complementary" label="Preview">
              <Preview key={previewed.id} row={previewed} onClose={() => change({ open: null })} />
            </LayoutPanel>
          </>
        )}
      </div>
    </Page>
  )
}

const EMPTY: Readonly<Record<string, string>> = {
  assigned: 'Nothing is assigned to you',
  overdue: 'No overdue requests',
  'no-assignee': 'Every open request has an assignee',
  completed: 'No completed requests',
}
