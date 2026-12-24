// DF-2, DF-6, S03, S04: the versions of a form: which is live, who published
// each and when, what two of them do differently, in sentences and in the
// source, and the way back to one. A version never changes; to restore one is
// to put its content into the draft, which still has to be published.

import { Button } from '@astryxdesign/core/Button'
import { CodeDiff } from '@astryxdesign/core/CodeDiff'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo, useState } from 'react'
import { type BuilderModel, readModel } from '../../../../app/builder/model.js'
import { readFlow, readFlowDiff } from '../../../../client/client.js'
import { to } from '../../../lib/addresses.js'
import { problemOf } from '../../../lib/errors.js'
import { useQuery } from '../../../lib/query.js'
import { useSearch } from '../../../lib/router.js'
import { usePeople } from '../../../lib/session.js'
import { count } from '../../../lib/words.js'
import { Confirm } from '../../../ui/dialogs.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../../ui/page.js'
import { None, Person, StatusText, When } from '../../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  pixel,
  proportional,
  SelectionBar,
  usePhone,
  useTableSettings,
} from '../../../ui/table.js'
import { ChangeList } from '../publish/ChangeList.js'
import { sentencesOf, sourceText } from '../publish/changes.js'
import { useBuilder } from '../state/builder.js'
import { useVersions, type VersionRow } from './versions.js'
import css from './versions.module.css'

const nameOfPoint = (point: string): string => (point === 'draft' ? 'Draft' : `Version ${point}`)

export default function VersionsTab(): ReactNode {
  const builder = useBuilder()
  const { slug, publishedVersion, changes, may, nameOf } = builder
  const [search, change] = useSearch()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [restoring, setRestoring] = useState<number | undefined>(undefined)
  const people = usePeople()
  const phone = usePhone()
  const { rows, log } = useVersions(slug, publishedVersion, changes?.length)
  const from = search.get('from')
  const until = search.get('to')

  const compare = (one: string, two: string): void => {
    const order = (point: string): number =>
      point === 'draft' ? Number.POSITIVE_INFINITY : Number(point)
    const [first, second] = order(one) < order(two) ? [one, two] : [two, one]
    change({ from: first, to: second }, { push: true })
  }
  const restore = async (version: number): Promise<void> => {
    try {
      const { definition } = await readFlow(slug, version)
      builder.edit('versions/restore', (model: BuilderModel) => {
        Object.assign(model, readModel(definition))
      })
      builder.say(`The draft now holds version ${version}. Publish it to make it live.`, {
        undo: true,
      })
      change({ from: null, to: null })
    } catch (error: unknown) {
      builder.say(`Version ${version} was not restored: ${problemOf(error).message}`)
    }
  }
  const acts = (row: VersionRow): ReactNode => (
    <MoreMenu
      size="sm"
      alignment="end"
      label={`Actions for ${nameOfPoint(row.point)}`}
      items={[
        ...(row.number === undefined
          ? publishedVersion === undefined
            ? []
            : [
                {
                  label: `Compare with version ${publishedVersion}`,
                  onClick: () => compare(String(publishedVersion), 'draft'),
                },
              ]
          : [
              ...(row.number > 1
                ? [
                    {
                      label: `Compare with version ${row.number - 1}`,
                      onClick: () => compare(String((row.number ?? 0) - 1), row.point),
                    },
                  ]
                : []),
              { label: 'Compare with the draft', onClick: () => compare(row.point, 'draft') },
              ...(may.build
                ? [{ label: 'Restore as draft', onClick: () => setRestoring(row.number) }]
                : []),
              { label: 'Download definition', onClick: () => void download(slug, row.number ?? 0) },
            ]),
      ]}
    />
  )
  const columns: readonly DataColumn<VersionRow>[] = [
    {
      key: 'version',
      label: 'Version',
      locked: true,
      width: pixel(140),
      cell: (row) => (
        <a href={compareHref(slug, row, publishedVersion)} className={css.version}>
          {nameOfPoint(row.point)}
        </a>
      ),
    },
    { key: 'status', label: 'Status', width: pixel(150), cell: (row) => <Standing row={row} /> },
    {
      key: 'published',
      label: 'Published',
      width: pixel(130),
      cell: (row) => (row.at === undefined ? <None label="Not known" /> : <When at={row.at} />),
    },
    {
      key: 'by',
      label: 'By',
      width: proportional(1, { minWidth: 160 }),
      cell: (row) =>
        row.by === undefined ? <None /> : <Person id={row.by} name={people.nameOf(row.by)} />,
    },
    {
      key: 'changes',
      label: 'Changes',
      width: proportional(2, { minWidth: 200 }),
      cell: (row) =>
        row.point === 'draft' ? (
          changes === undefined ? (
            'Not published'
          ) : (
            count(changes.length, 'unpublished change')
          )
        ) : (
          <Summary slug={slug} version={row.number ?? 0} />
        ),
    },
    {
      key: 'requests',
      label: 'Requests',
      align: 'end',
      width: pixel(110),
      cell: (row) =>
        row.requests === undefined ? (
          <None />
        ) : (
          <span className="tnum">{row.requests.toLocaleString()}</span>
        ),
    },
    { key: 'acts', label: 'Actions', locked: true, align: 'end', width: pixel(90), cell: acts },
  ]
  const settings = useTableSettings('versions', columns)
  const confirm = (
    <Confirm
      open={restoring !== undefined}
      title={`Restore version ${restoring} as the draft`}
      description={`The draft is replaced by the content of version ${restoring}. ${changes === undefined || changes.length === 0 ? '' : `It has ${count(changes.length, 'unpublished change')}. `}Nothing goes live before you publish, and Undo brings the present draft back.`}
      actionLabel="Restore as draft"
      destructive={false}
      onAction={() => restoring !== undefined && void restore(restoring)}
      onClose={() => setRestoring(undefined)}
    />
  )
  if (from !== null && until !== null) {
    return (
      <>
        <Compare
          key={slug}
          from={from}
          until={until}
          points={[
            'draft',
            ...rows.filter((row) => row.number !== undefined).map((row) => row.point),
          ]}
          onChange={compare}
          onClose={() => change({ from: null, to: null })}
          onRestore={(version) => setRestoring(version)}
        />
        {confirm}
      </>
    )
  }
  const two = [...selected]
  return (
    <div className={css.page}>
      {selected.size === 0 ? (
        <p className={css.hint}>
          Requests finish on the version they were submitted with.{' '}
          {phone || rows.filter((row) => row.number !== undefined).length < 2
            ? 'Open a version to see what it changed.'
            : 'Select two versions to compare them.'}
        </p>
      ) : (
        <SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
          <Button
            label="Compare"
            size="sm"
            isDisabled={two.length !== 2}
            {...(two.length === 2 ? {} : { tooltip: 'Select two versions' })}
            data-compare=""
            onClick={() => {
              const [one, other] = two
              if (one !== undefined && other !== undefined) compare(one, other)
              setSelected(new Set())
            }}
          />
        </SelectionBar>
      )}
      <DataTable
        label="Versions"
        rows={rows}
        fetching={log.fetching}
        rowKey={(row) => row.point}
        rowLabel={(row) => nameOfPoint(row.point)}
        columns={columns}
        settings={settings}
        href={(row) => compareHref(slug, row, publishedVersion)}
        selected={selected}
        onSelect={setSelected}
        empty={
          <EmptyState title="No versions" description="Publish the form to make the first one." />
        }
        page={1}
        size={500}
        total={rows.length}
        onPage={() => undefined}
        phone={(row) => ({
          title: nameOfPoint(row.point),
          fact: <Standing row={row} />,
          detail:
            row.by === undefined ? (
              row.point === 'draft' ? (
                count(changes?.length ?? 0, 'unpublished change')
              ) : (
                ''
              )
            ) : (
              <>
                {nameOf(row.by)}, <When at={row.at} />
              </>
            ),
        })}
      />
      {confirm}
    </div>
  )
}

/** Where a row leads: what it changed. */
function compareHref(slug: string, row: VersionRow, newest: number | undefined): string {
  const from = row.number === undefined ? newest : row.number > 1 ? row.number - 1 : undefined
  const base = to.editForm(slug, 'versions')
  return from === undefined ? base : `${base}?from=${from}&to=${row.point}`
}

function Standing({ row }: { readonly row: VersionRow }): ReactNode {
  if (row.point === 'draft')
    return <StatusText status={{ key: 'draft', label: 'Draft', tone: 'neutral' }} />
  return row.live ? (
    <StatusText status={{ key: 'completed', label: 'Live', tone: 'success' }} />
  ) : (
    <span className={css.quiet}>Replaced</span>
  )
}

/** What a version changed, in one line. */
function Summary(props: { readonly slug: string; readonly version: number }): ReactNode {
  const { slug, version } = props
  const { targetWords } = useBuilder()
  const compared = useComparison(
    slug,
    version > 1 ? String(version - 1) : undefined,
    String(version)
  )
  if (version === 1) return <span className={css.quiet}>First version</span>
  if (compared.data === undefined) return <span className={css.quiet}>…</span>
  const { diff, before, after } = compared.data
  const sentences = sentencesOf(diff.changes, before, after, targetWords)
  const [first] = sentences
  if (first === undefined) return <span className={css.quiet}>No visible change</span>
  return (
    <span title={sentences.map((entry) => entry.words).join('\n')}>
      {first.words}
      {sentences.length > 1 ? (
        <span className={css.quiet}> and {sentences.length - 1} more</span>
      ) : null}
    </span>
  )
}

/** Both definitions and the difference that the server found. A version never changes, so it is read once. */
function useComparison(slug: string, from: string | undefined, until: string) {
  const { save } = useBuilder()
  const draft = from === 'draft' || until === 'draft'
  return useQuery(
    from === undefined
      ? null
      : ['forms', slug, 'compare', from, until, draft ? String(save.at) : ''],
    async () => {
      const read = async (point: string): Promise<Record<string, unknown> | undefined> =>
        point === 'draft' ? undefined : (await readFlow(slug, Number(point))).definition
      const [diff, before, after] = await Promise.all([
        readFlowDiff(slug, from, until),
        read(from ?? ''),
        read(until),
      ])
      return { diff, before, after }
    },
    { staleMs: draft ? 0 : Number.POSITIVE_INFINITY, keep: true }
  )
}

/** Two versions beside each other: as sentences with both values, or as the source. */
function Compare(props: {
  readonly from: string
  readonly until: string
  readonly points: readonly string[]
  readonly onChange: (from: string, until: string) => void
  readonly onClose: () => void
  readonly onRestore: (version: number) => void
}): ReactNode {
  const { from, until, points } = props
  const { slug, definition, nameOf, targetWords, may, publishedVersion } = useBuilder()
  const phone = usePhone()
  const [view, setView] = useState('words')
  const compared = useComparison(slug, from, until)
  const before = compared.data?.before ?? (from === 'draft' ? definition : undefined)
  const after = compared.data?.after ?? (until === 'draft' ? definition : undefined)
  const sentences = useMemo(
    () =>
      compared.data === undefined
        ? undefined
        : sentencesOf(compared.data.diff.changes, before, after, targetWords),
    [compared.data, before, after, targetWords]
  )
  const options = points.map((point) => ({
    value: point,
    label: point === String(publishedVersion) ? `${nameOfPoint(point)}, live` : nameOfPoint(point),
  }))
  return (
    <div className={css.page} data-comparison={`${from} ${until}`}>
      <div className={css.compareBar}>
        <Button label="All versions" size="sm" variant="ghost" onClick={props.onClose} />
        <Selector
          label="From"
          isLabelHidden
          size="sm"
          width={160}
          value={from}
          options={options.filter((option) => option.value !== until)}
          onChange={(value: string | null) => value !== null && props.onChange(value, until)}
        />
        <span className={css.quiet}>to</span>
        <Selector
          label="To"
          isLabelHidden
          size="sm"
          width={160}
          value={until}
          options={options.filter((option) => option.value !== from)}
          onChange={(value: string | null) => value !== null && props.onChange(from, value)}
        />
        <SegmentedControl label="Show the changes as" size="sm" value={view} onChange={setView}>
          <SegmentedControlItem value="words" label="In words" />
          <SegmentedControlItem value="source" label="Source" />
        </SegmentedControl>
        {may.build && from !== 'draft' ? (
          <span className={css.end}>
            <Button
              label={`Restore version ${from}`}
              size="sm"
              variant="secondary"
              data-restore={from}
              onClick={() => props.onRestore(Number(from))}
            />
          </span>
        ) : null}
      </div>
      <div className={css.compared} data-view={view}>
        {compared.problem !== undefined && compared.data === undefined ? (
          <ErrorState
            problem={compared.problem}
            what="The comparison"
            onRetry={() => void compared.reload()}
          />
        ) : sentences === undefined ? (
          <TextSkeleton lines={6} />
        ) : sentences.length === 0 && view === 'words' ? (
          <EmptyState title={`${nameOfPoint(from)} and ${nameOfPoint(until)} say the same`} />
        ) : view === 'words' ? (
          <>
            <h2>{count(sentences.length, 'change')}</h2>
            <ChangeList
              sentences={sentences}
              nameOf={nameOf}
              sides
              from={nameOfPoint(from)}
              to={nameOfPoint(until)}
            />
          </>
        ) : (
          <CodeDiff
            source={{
              before: sourceText(before),
              after: sourceText(after),
              path: `${slug}.flow.json`,
              contextLines: 3,
            }}
            language="json"
            viewMode={phone ? 'unified' : 'split'}
          />
        )}
      </div>
    </div>
  )
}

/** Keep the definition of a version as a file. */
async function download(slug: string, version: number): Promise<void> {
  const { definition } = await readFlow(slug, version)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([sourceText(definition)], { type: 'application/json' }))
  link.download = `${slug}.v${version}.flow.json`
  link.click()
  URL.revokeObjectURL(link.href)
}
