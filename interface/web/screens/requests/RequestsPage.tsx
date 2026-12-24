// The list of requests (SCREENS.md 3.1): every request that the reader may see,
// as one dense table, or by step for one form. The address holds the view, the
// filters, the order, the page and the open preview.

import { Button } from '@astryxdesign/core/Button'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Icon } from '@astryxdesign/core/Icon'
import { LayoutPanel } from '@astryxdesign/core/Layout'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { exportInstancesUrl } from '../../../client/client.js'
import {
  DUE_FILTERS,
  FILTERS,
  filterOf,
  isNarrowed,
  PAGE_SIZES,
  PAST_FILTERS,
  queryOf,
  type RequestRow,
  STATUS_FILTERS,
  startsDescending,
  useFormDefinition,
  useForms,
  useRequests,
  useSavedCounts,
  useViewCounts,
  VIEWS,
} from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { invalidate } from '../../lib/query.js'
import { navigate, useSearch } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { writeTrail } from '../../lib/trail.js'
import { count, humanize, statusOf } from '../../lib/words.js'
import { type ChoiceFilter, FilterBar, ViewTabs } from '../../ui/filters.js'
import { BoardIcon, DownloadIcon, TableIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { Due, StatusText } from '../../ui/status.js'
import { DataTable, NoResult, TableOptions, usePhone, useTableSettings } from '../../ui/table.js'
import { Board } from './Board.js'
import { BulkActions } from './BulkActions.js'
import {
  Assignees,
  answerFields,
  columnsOf,
  formOf,
  isOpen,
  stepWords,
  waitsFor,
} from './columns.js'
import { exportShown } from './exportRequests.js'
import { Preview } from './Preview.js'
import css from './requests.module.css'
import { addressOf, NO_FILTER, useSavedViews, useViewActs } from './SavedViews.js'
import { useRequestActs } from './useRequestActs.js'
import { useSteady } from './useSteady.js'

const key = (row: RequestRow): string => row.id
/** The most answers that one read of the list gives (VT-7). */
const MOST_FIELDS = 20
const NOTHING: readonly never[] = []
const CLOSED: ReadonlySet<string> = new Set(['done', 'rejected', 'withdrawn', 'cancelled'])

export default function RequestsPage(): ReactNode {
  const [search, change] = useSearch()
  const filter = useMemo(() => filterOf(search), [search])
  const session = useSession()
  const phone = usePhone()
  const toast = useToast()
  const board = filter.layout === 'board'
  const counts = useViewCounts()
  const views = useSavedViews()
  const saved = views.data?.find((entry) => entry.id === filter.saved)
  const savedCounts = useSavedCounts(views.data ?? NOTHING)
  const forms = useForms()
  const definition = useFormDefinition(filter.form)
  const fields = useMemo(() => answerFields(definition.data?.definition), [definition.data])
  const closed =
    filter.status !== '' && filter.status.split(',').every((state) => CLOSED.has(state))
  const columns = useMemo(
    () =>
      columnsOf({ view: filter.view, form: filter.form, fields, closed, saved: saved?.columns }),
    [filter.view, filter.form, fields, closed, saved]
  )
  const settings = useTableSettings(`requests.${saved?.id ?? filter.view}`, columns, {
    density:
      saved === undefined ? undefined : saved.density === 'balanced' ? 'balanced' : 'compact',
  })
  const answers = settings.shown
    .filter((name) => name.startsWith('field:') && filter.form !== '')
    .map((name) => name.slice('field:'.length))
    .slice(0, MOST_FIELDS)
  const list = useRequests(board ? undefined : filter, answers)
  const question = JSON.stringify({ ...filter, saved: '' })
  const steady = useSteady(question, list.data, list.previous)
  const rows = steady.rows

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  // A selection belongs to the rows that show; another question begins another.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the question is what resets it
  useEffect(() => {
    setSelected(new Set())
    setSelecting(false)
  }, [question])
  const chosen = (rows ?? []).filter((row) => selected.has(row.id))
  const previewed = phone ? undefined : rows?.find((row) => row.id === search.get('open'))
  const [menuFor, setMenuFor] = useState<RequestRow | undefined>(undefined)
  const acts = useRequestActs({
    near: chosen.length > 0 ? chosen : menuFor === undefined ? NOTHING : [menuFor],
    seq: list.data?.seq,
    onDone: (refused) => {
      steady.accept()
      setSelected(new Set([...refused].filter((id) => selected.has(id))))
      if (refused.size === 0) setSelecting(false)
    },
  })
  const viewActs = useViewActs({
    filter,
    saved,
    settings,
    onOpen: (id) => change({ saved: id }),
    onReset: (view) => change({ ...NO_FILTER, ...addressOf(view), saved: view.id }),
    onLeave: () => change(NO_FILTER),
  })
  const panel = useResizable({
    defaultSize: 400,
    minSize: 340,
    maxSize: 560,
    autoSaveId: 'coforms.requests.preview',
  })

  const narrowed = isNarrowed(filter)
  const clear = (): void =>
    change({ ...Object.fromEntries(FILTERS.map((name) => [name, null])), layout: null, page: null })
  const builtIn = VIEWS.filter(
    (view) =>
      view.key !== 'no-assignee' || session.can('task.reassign') || (counts['no-assignee'] ?? 0) > 0
  )
  const view = VIEWS.find((entry) => entry.key === filter.view)
  const openView = (next: string): void => {
    const kept = views.data?.find((entry) => entry.id === next)
    change(
      kept === undefined
        ? { ...NO_FILTER, view: next === 'all' ? null : next }
        : { ...NO_FILTER, ...addressOf(kept), saved: kept.id },
      { push: true }
    )
  }
  const tabs = [
    ...builtIn.map((entry) => ({ ...entry, count: counts[entry.key] })),
    ...(views.data ?? []).map((entry) => ({
      key: entry.id,
      label: entry.name,
      count: savedCounts[entry.id],
    })),
  ]
  const shownColumns = settings.shown.flatMap(
    (name) => columns.find((column) => column.key === name) ?? []
  )
  const exportList = async (over?: readonly RequestRow[]): Promise<void> => {
    try {
      const many = await exportShown(over === undefined ? { filter } : { rows: over }, shownColumns)
      toast({ body: `${count(many, 'request')} exported` })
    } catch {
      toast({ body: 'The file was not made. The server did not answer.' })
    }
  }
  useShortcut({ keys: 'e', label: 'Export the list', group: 'List' }, () => void exportList(), {
    when: !board && (rows?.length ?? 0) > 0,
  })
  useEffect(() => {
    // One key for each of the first nine views, in the order of the tabs.
    const open = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement
      if (event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key)) return
      if (target.matches('input:not([type=checkbox]), textarea, select, [contenteditable]')) return
      if (document.querySelector('dialog[open], [popover]:popover-open') !== null) return
      const next = tabs[Number(event.key) - 1]?.key
      if (next !== undefined) openView(next)
    }
    window.addEventListener('keydown', open)
    return () => window.removeEventListener('keydown', open)
  })

  const query = queryOf(filter)
  const everything = exportInstancesUrl(
    query.flow,
    query.step,
    query.state,
    undefined,
    query.starter,
    query.q,
    query.assignee,
    query.dueFrom,
    query.dueTo,
    query.updatedFrom,
    query.updatedTo,
    query.submittedFrom,
    query.submittedTo,
    query.returned === '1' ? '1' : undefined,
    Intl.DateTimeFormat().resolvedOptions().timeZone
  )
  const viewTabs = (
    <ViewTabs
      label="Views"
      value={saved?.id ?? filter.view}
      onChange={openView}
      views={tabs}
      end={board ? null : viewActs.bar}
    />
  )
  const steps = useMemo(
    () =>
      (
        (
          definition.data?.definition as
            | { steps?: readonly { key: string; label?: string }[] }
            | undefined
        )?.steps?.slice(1) ?? []
      ).map((step) => ({ value: step.key, label: stepWords(step) })),
    [definition.data]
  )
  /** The page of a request offers the next one of the list that it was opened from. */
  const leaveTrail = (): void =>
    writeTrail({
      label: saved?.name ?? (narrowed ? 'Requests' : (view?.label ?? 'Requests')),
      items: (rows ?? []).map((row) => row.number),
    })
  const filters = useFilters(filter, {
    forms: (forms.data ?? []).map((form) => ({
      value: form.slug,
      label: form.title ?? humanize(form.slug),
    })),
    steps,
    rows: rows ?? NOTHING,
  })
  const choose =
    board || (rows?.length ?? 0) === 0 ? null : (
      <Button
        label={selecting ? 'Done' : 'Select'}
        variant="ghost"
        onClick={() => {
          setSelecting(!selecting)
          setSelected(new Set())
        }}
        data-select=""
      />
    )
  const selectionBar =
    chosen.length === 0 && !selecting ? null : (
      <BulkActions
        rows={chosen}
        acts={acts}
        onClear={() => {
          setSelected(new Set())
          setSelecting(false)
        }}
        onExport={() => void exportList(chosen)}
      />
    )

  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="Requests"
          actions={
            phone ? (
              choose
            ) : (
              <>
                {/* A board needs the steps of one form. */}
                {filter.form === '' ? null : (
                  <SegmentedControl
                    label="Layout"
                    size="sm"
                    value={filter.layout}
                    onChange={(next) =>
                      change({ layout: next === 'board' ? 'board' : null, page: null, open: null })
                    }
                  >
                    <SegmentedControlItem
                      value="table"
                      label="Table"
                      icon={<Icon icon={TableIcon} size="sm" />}
                    />
                    <SegmentedControlItem
                      value="board"
                      label="Board"
                      icon={<Icon icon={BoardIcon} size="sm" />}
                    />
                  </SegmentedControl>
                )}
                <DropdownMenu
                  button={{
                    label: 'Export',
                    size: 'sm',
                    icon: <Icon icon={DownloadIcon} size="sm" />,
                  }}
                  alignment="end"
                  menuWidth={280}
                  items={[
                    {
                      label: 'This list (CSV)',
                      description: `${count(list.data?.total ?? 0, 'request')} with the columns that show`,
                      isDisabled: board || (list.data?.total ?? 0) === 0,
                      onClick: () => void exportList(),
                    },
                    {
                      label: 'All answers and steps (CSV)',
                      description:
                        filter.form === ''
                          ? 'With a form chosen, also every answer'
                          : 'Every answer, and the times of each step',
                      href: everything,
                    },
                  ]}
                />
                <MoreMenu
                  label="More actions"
                  size="sm"
                  alignment="end"
                  items={[
                    ...viewActs.items,
                    { type: 'divider' },
                    {
                      label: 'Copy link to this view',
                      onClick: () => {
                        void navigator.clipboard
                          .writeText(window.location.href)
                          .then(() => toast({ body: 'Link copied' }))
                      },
                    },
                  ]}
                />
              </>
            )
          }
          {...(phone ? {} : { tabs: viewTabs })}
        />
      }
    >
      {selectionBar !== null && !phone ? (
        selectionBar
      ) : (
        <FilterBar
          search={{
            label: 'Search number, subject or person',
            placeholder: 'Number, subject or person',
            value: filter.q,
            onChange: (q) => change({ q, page: null }),
          }}
          filters={filters}
          onFilter={(name, value) =>
            change({
              [name]: value,
              page: null,
              open: null,
              ...(name === 'form' ? { step: null, layout: null } : {}),
              ...(name === 'form' && filter.sort.startsWith('field:')
                ? { sort: null, order: null }
                : {}),
            })
          }
          onClear={clear}
          end={board ? null : <TableOptions settings={settings} columns={columns} />}
          lead={phone ? viewTabs : undefined}
        />
      )}
      {board ? (
        <Board
          filter={filter}
          steps={steps}
          onStep={(step) => change({ layout: null, step, sort: 'due' })}
        />
      ) : (
        <div className={css.region} onClickCapture={leaveTrail}>
          <div className={css.list}>
            {steady.fresh === 0 ? null : (
              <div className={css.news} role="status">
                <Button
                  label={`${count(steady.fresh, 'new request')}`}
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    steady.accept()
                    invalidate('requests', 'counts')
                  }}
                  data-new-requests={steady.fresh}
                />
              </div>
            )}
            <DataTable
              label="Requests"
              rows={rows}
              rowKey={key}
              rowLabel={(row) => row.number}
              columns={columns}
              settings={settings}
              href={(row) => to.request(row.id)}
              fetching={list.fetching && list.previous}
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
              sort={{ key: filter.sort, descending: filter.descending }}
              onSort={(sort, descending) => {
                // A column that nobody sorted by yet begins the way people expect: the newest first.
                const begins = sort === filter.sort ? descending : startsDescending(sort)
                change({
                  sort: sort === view?.sort ? null : sort,
                  order: begins === startsDescending(sort) ? null : begins ? 'desc' : 'asc',
                  page: null,
                })
              }}
              selected={selected}
              onSelect={setSelected}
              selecting={selecting}
              menu={(row) => (
                <RowMenu row={row} start={acts.start} onOpen={() => setMenuFor(row)} />
              )}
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
              note={
                list.problem !== undefined && rows !== undefined
                  ? `Last updated ${new Date(list.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
                  : undefined
              }
              phone={(row) => ({
                title: row.subject,
                fact:
                  isOpen(row) && row.dueAt !== undefined ? (
                    <Due at={row.dueAt} />
                  ) : (
                    <StatusText status={statusOf(row)} />
                  ),
                detail: (
                  <>
                    <span className="tnum">{row.number}</span>
                    <span className="truncate">{formOf(row)}</span>
                    {isOpen(row) && !waitsFor(row, session.me.id) ? <Assignees row={row} /> : null}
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
                <Preview
                  key={previewed.id}
                  row={previewed}
                  onClose={() => change({ open: null })}
                />
              </LayoutPanel>
            </>
          )}
        </div>
      )}
      {phone ? selectionBar : null}
      {acts.dialogs}
      {viewActs.dialogs}
    </Page>
  )
}

const EMPTY: Readonly<Record<string, string>> = {
  assigned: 'Nothing is assigned to you',
  overdue: 'No overdue requests',
  'no-assignee': 'Every open request has an assignee',
  completed: 'No completed requests',
}

/** The filters that a view leaves open: a view that means "completed" has no status to choose. */
function useFilters(
  filter: ReturnType<typeof filterOf>,
  from: {
    readonly forms: readonly { readonly value: string; readonly label: string }[]
    readonly steps: readonly { readonly value: string; readonly label: string }[]
    readonly rows: readonly RequestRow[]
  }
): readonly ChoiceFilter[] {
  const { me } = useSession()
  const { people } = usePeople()
  const wide = useMediaQuery('(width >= 1360px)')
  const { view } = filter
  // Without a directory to read, the people are those whom the list names.
  const known = useMemo(() => {
    const names = new Map(people.map((person) => [person.id, person.displayName]))
    for (const row of from.rows) {
      for (const person of [row.starter, row.holder, ...row.assignees]) {
        if (person !== undefined && !names.has(person.id)) names.set(person.id, person.displayName)
      }
    }
    names.delete(me.id)
    return [...names]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [people, from.rows, me.id])
  const past = PAST_FILTERS.map(({ value, label }) => ({ value, label }))
  return [
    {
      key: 'status',
      label: 'Status',
      value: filter.status,
      options: STATUS_FILTERS,
      many: true,
      shown: (view === 'all' || view === 'mine') && filter.layout === 'table',
    },
    { key: 'form', label: 'Form', value: filter.form, options: from.forms },
    {
      key: 'step',
      label: 'Step',
      value: filter.step,
      options: from.steps,
      shown: filter.form !== '' && filter.layout === 'table',
    },
    {
      key: 'assignee',
      label: 'Assigned to',
      value: filter.assignee,
      options: [
        { value: 'me', label: 'Me' },
        { value: 'unassigned', label: 'Not claimed' },
        ...known,
      ],
      shown: view !== 'assigned' && view !== 'no-assignee' && view !== 'completed',
    },
    {
      key: 'requester',
      label: 'Requester',
      value: filter.requester,
      options: [{ value: 'me', label: 'Me' }, ...known],
      shown: view !== 'mine',
      more: !wide,
    },
    {
      key: 'due',
      label: 'Due',
      value: filter.due,
      options: DUE_FILTERS.map(({ value, label }) => ({ value, label })),
      days: true,
      shown: view !== 'overdue' && view !== 'completed',
    },
    {
      key: 'submitted',
      label: 'Submitted',
      value: filter.submitted,
      options: past,
      days: true,
      // A chip that is set takes the room of two, so the last one steps back.
      more: !wide || FILTERS.some((name) => name !== 'q' && filter[name] !== ''),
    },
    {
      key: 'updated',
      label: 'Updated',
      value: filter.updated,
      options: past,
      days: true,
      more: true,
    },
    {
      key: 'returned',
      label: 'Returned',
      value: filter.returned,
      options: [{ value: '1', label: 'At least once' }],
      more: true,
    },
  ]
}

/** What one row can do. The dialogs are the page's, so a row costs one button. */
function RowMenu(props: {
  readonly row: RequestRow
  readonly start: ReturnType<typeof useRequestActs>['start']
  readonly onOpen: () => void
}): ReactNode {
  const { row, start } = props
  const { can, me } = useSession()
  const toast = useToast()
  const open = isOpen(row)
  const mine = waitsFor(row, me.id)
  const rows = [row]
  return (
    <MoreMenu
      label={`Actions for ${row.number}`}
      size="sm"
      alignment="end"
      onOpenChange={(next) => next && props.onOpen()}
      items={[
        { label: 'Open', onClick: () => navigate(to.request(row.id)) },
        { label: 'Open in a new tab', href: to.request(row.id), target: '_blank' },
        {
          label: 'Copy link',
          onClick: () => {
            void navigator.clipboard
              .writeText(new URL(to.request(row.number), window.location.origin).href)
              .then(() => toast({ body: `Link to ${row.number} copied` }))
          },
        },
        ...(open && mine && row.holder === undefined
          ? [{ type: 'divider' as const }, { label: 'Claim', onClick: () => start('claim', rows) }]
          : []),
        ...(open && row.holder?.id === me.id
          ? [
              { type: 'divider' as const },
              { label: 'Release', onClick: () => start('release', rows) },
            ]
          : []),
        ...(open && (can('task.reassign', row.flowSlug) || row.starter.id === me.id)
          ? [
              { type: 'divider' as const },
              { label: 'Send reminder', onClick: () => start('remind', rows) },
            ]
          : []),
        ...(open && can('task.reassign', row.flowSlug)
          ? [{ label: 'Reassign', onClick: () => start('reassign', rows) }]
          : []),
        ...(open && can('instance.cancel', row.flowSlug)
          ? [
              {
                label: 'Cancel request',
                variant: 'destructive' as const,
                onClick: () => start('cancel', rows),
              },
            ]
          : []),
      ]}
    />
  )
}
