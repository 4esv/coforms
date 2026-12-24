// `/drafts`: what the reader began and did not submit. A request that came back
// stands first, with what must change in full; the drafts follow in a table.

import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import type { Submission } from '../../../client/client.js'
import { useDrafts, useDraftView, useOpenForm, useWaiting } from '../../data/drafts.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useOnline } from '../../lib/live.js'
import { invalidate } from '../../lib/query.js'
import { RouterLink } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, humanize, STATUS } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { formState } from '../../ui/form/index.js'
import { PlusIcon } from '../../ui/icons.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'
import { None, StatusText, When } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  pixel,
  proportional,
  usePhone,
  useTableSettings,
} from '../../ui/table.js'
import { discardDraft } from '../new-request/useFill.js'
import css from './drafts.module.css'

/** One draft of the list, from the server or from this device alone. */
interface DraftRow {
  readonly id: string
  readonly slug: string
  readonly form: string
  readonly version: number | undefined
  readonly number: string | undefined
  readonly subject: string
  readonly at: number | undefined
  /** `device`: the server does not know it. `changed`: the newest change waits here. */
  readonly where: 'server' | 'changed' | 'device'
  readonly values?: Readonly<Record<string, unknown>>
}

const NO_SUBJECT = 'No subject yet'

export default function DraftsPage(): ReactNode {
  const drafts = useDrafts()
  const waiting = useWaiting()
  const forms = useForms()
  const phone = usePhone()
  const { sync } = useSession()
  const [asking, setAsking] = useState<DraftRow | undefined>(undefined)
  // What waited for a connection goes out when somebody looks (RT-5).
  useEffect(() => {
    const send = (): void => {
      void sync.flush().then((sent) => {
        invalidate('drafts')
        if (sent) invalidate('requests')
      })
    }
    void sync.store?.pending().then((queue) => queue.length > 0 && send())
  }, [sync])

  const titleOf = (slug: string): string =>
    forms.data?.find((entry) => entry.slug === slug)?.title ?? humanize(slug)
  const items = drafts.data?.items ?? []
  const returned = items.filter((row) => row.revisions > 0)
  const known = new Set(items.map((row) => row.id))
  const rows: DraftRow[] = [
    ...(waiting.data?.begun ?? [])
      .filter((draft) => !known.has(draft.id))
      .map(
        (draft): DraftRow => ({
          id: draft.id,
          slug: draft.slug,
          form: titleOf(draft.slug),
          version: undefined,
          number: undefined,
          subject: firstText(draft.values),
          at: draft.at,
          where: 'device',
          values: draft.values,
        })
      ),
    ...items
      .filter((row) => row.revisions === 0)
      .map((row): DraftRow => {
        const form = row.flowTitle ?? titleOf(row.flowSlug)
        return {
          id: row.id,
          slug: row.flowSlug,
          form,
          version: row.version,
          number: row.number,
          // A draft without a word of its own has the title of its form as its subject.
          subject: row.subject === form ? NO_SUBJECT : row.subject,
          at: row.updatedAt,
          where: waiting.data?.changed.has(row.id) === true ? 'changed' : 'server',
        }
      }),
  ]
  const online = useOnline()
  const columns = useMemo(() => columnsFor(setAsking, online), [online])
  const settings = useTableSettings('drafts', columns)
  const ready = drafts.data !== undefined || (drafts.problem !== undefined && rows.length > 0)
  const nothing = ready && rows.length === 0
  return (
    <Page
      body={phone ? 'scroll' : 'fill'}
      header={
        <PageHeader
          title="Drafts"
          description="Requests that you began. Nobody else sees them until you submit."
          actions={
            phone ? undefined : (
              <Button
                label="New request"
                href={to.newRequest()}
                icon={<Icon icon={PlusIcon} size="sm" />}
              />
            )
          }
        />
      }
    >
      {returned.length === 0 ? null : (
        <section className={css.returned} aria-label="Returned to you">
          <div className={css.head}>
            <Heading level={2}>Returned to you</Heading>
            <span className={css.quiet}>{count(returned.length, 'request')}</span>
          </div>
          <ul>
            {returned.map((row) => (
              <Returned key={row.id} row={row} title={row.flowTitle ?? titleOf(row.flowSlug)} />
            ))}
          </ul>
        </section>
      )}
      {nothing && returned.length > 0 ? null : (
        <>
          {returned.length === 0 ? null : (
            <div className={`${css.head} ${css.tableHead}`}>
              <Heading level={2}>Not submitted</Heading>
              <span className={css.quiet}>{count(rows.length, 'draft')}</span>
            </div>
          )}
          <DataTable
            label="Drafts"
            rows={ready ? rows : undefined}
            problem={drafts.problem}
            fetching={drafts.fetching && drafts.data !== undefined}
            onRetry={() => void drafts.reload()}
            rowKey={(row) => row.id}
            rowLabel={(row) => row.subject}
            columns={columns}
            settings={settings}
            href={(row) => to.draft(row.id)}
            empty={
              <EmptyState
                title="No drafts"
                description="A request that you start and do not submit is kept here."
                action={<Button label="New request" href={to.newRequest()} />}
              />
            }
            page={1}
            size={200}
            total={rows.length}
            onPage={() => undefined}
            phone={(row) => ({
              title: row.subject,
              fact: <When at={row.at} />,
              detail: (
                <>
                  {row.form}, <AnswersOf row={row} />
                  {row.where === 'server' ? null : ', on this device only'}
                </>
              ),
            })}
          />
        </>
      )}
      <Discard row={asking} onClose={() => setAsking(undefined)} />
    </Page>
  )
}

/** The first words of a draft that only this device holds. */
function firstText(values: Readonly<Record<string, unknown>>): string {
  const found = Object.values(values).find(
    (value) => typeof value === 'string' && value.trim() !== ''
  )
  return typeof found === 'string' ? found : NO_SUBJECT
}

function columnsFor(
  discard: (row: DraftRow) => void,
  online: boolean
): readonly DataColumn<DraftRow>[] {
  return [
    {
      key: 'subject',
      label: 'Subject',
      width: proportional(3),
      locked: true,
      cell: (row) => (
        <RouterLink
          href={to.draft(row.id)}
          className={css.link}
          data-quiet={row.subject === NO_SUBJECT ? '' : undefined}
        >
          {row.subject}
        </RouterLink>
      ),
    },
    { key: 'form', label: 'Form', width: proportional(2), cell: (row) => row.form },
    {
      key: 'answers',
      label: 'Required answers',
      width: pixel(148),
      cell: (row) => <AnswersOf row={row} />,
    },
    {
      key: 'state',
      label: 'State',
      width: pixel(170),
      cell: (row) =>
        row.where === 'server' ? (
          <StatusText status={{ ...STATUS.draft, label: 'Saved' }} />
        ) : (
          <span data-where={row.where}>
            <StatusText
              status={{ ...STATUS.draft, tone: 'warning', label: 'On this device only' }}
            />
          </span>
        ),
    },
    {
      key: 'at',
      label: 'Last changed',
      width: pixel(120),
      cell: (row) => <When at={row.at} />,
    },
    {
      key: 'more',
      label: 'Actions',
      width: pixel(72),
      align: 'end',
      locked: true,
      cell: (row) => (
        <MoreMenu
          label={`More about ${row.subject}`}
          size="sm"
          alignment="end"
          items={[
            { label: 'Open', href: to.draft(row.id) },
            { type: 'divider' },
            {
              label: 'Discard draft',
              isDisabled: !online || row.where === 'device',
              onClick: () => discard(row),
            },
          ]}
        />
      ),
    },
  ]
}

/** How far a draft is: the required answers that it has, of all that its rules ask for now. */
function AnswersOf({ row }: { readonly row: DraftRow }): ReactNode {
  const { me } = useSession()
  const view = useDraftView(row.where === 'device' ? null : row.id)
  const form = useOpenForm(row.slug, row.version)
  const values = row.values ?? view.data?.values
  if (form.data === undefined || values === undefined) {
    return view.problem === undefined && form.problem === undefined ? null : <None />
  }
  const state = formState(form.data.definition, form.data.stepKey, values as never, { me: me.id })
  const all = state.required.length
  return (
    <span className="tnum" data-answered={all - state.missing.length}>
      {all === 0 ? 'None required' : `${all - state.missing.length} of ${all}`}
    </span>
  )
}

/** A request that came back: what to change, in the words of who returned it. */
function Returned(props: { readonly row: Submission; readonly title: string }): ReactNode {
  const { row } = props
  const { nameOf } = usePeople()
  const view = useDraftView(row.id).data
  const step = view?.tracker.find((entry) => entry.key === view.status.currentStep)
  const note = view?.notes.findLast((entry) => entry.step === step?.key)
  return (
    <li data-returned={row.id}>
      <div className={css.what}>
        <RouterLink href={to.draft(row.id)} className={css.link}>
          {row.subject}
        </RouterLink>
        <span className={css.quiet}>
          {`${row.number}, ${props.title}`}
          {step?.startAt === undefined ? null : (
            <>
              {note === undefined
                ? '. Returned '
                : `. Returned by ${nameOf(note.actor, view?.names)} `}
              <When at={step.startAt} />
            </>
          )}
        </span>
        {step?.comment === undefined ? null : <p className={css.ask}>{step.comment}</p>}
      </div>
      <Button label="Make changes" size="sm" href={to.draft(row.id)} />
    </li>
  )
}

function Discard(props: {
  readonly row: DraftRow | undefined
  readonly onClose: () => void
}): ReactNode {
  const { row, onClose } = props
  const { me, sync } = useSession()
  const toast = useToast()
  return (
    <ActionDialog
      open={row !== undefined}
      title={`Discard the draft of ${row?.form ?? ''}`}
      description={`“${row?.subject ?? ''}” leaves your drafts. Nobody else has seen it.`}
      onClose={onClose}
      action={{
        label: 'Discard draft',
        destructive: true,
        onAction: async () => {
          if (row === undefined) return undefined
          const refused = await discardDraft(
            { id: row.id, version: 0, reason: 'Draft discarded' },
            me.id
          )
          if (refused !== undefined) return refused
          await sync.store?.forgetDraft(row.id)
          toast({ body: 'Draft discarded' })
          return undefined
        },
      }}
    />
  )
}
