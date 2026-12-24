// Did it arrive? Every message of every request, the failed ones first, with
// what went wrong and a way to send it again.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { DateRangeInput } from '@astryxdesign/core/DateRangeInput'
import { Link } from '@astryxdesign/core/Link'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { listMailTemplates } from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { invalidate, useQuery } from '../../lib/query.js'
import { useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count, humanize } from '../../lib/words.js'
import { FilterBar } from '../../ui/filters.js'
import { EmptyState } from '../../ui/page.js'
import { None, StatusText, useNow, When } from '../../ui/status.js'
import {
  type DataColumn,
  DataTable,
  NoResult,
  pixel,
  proportional,
  SelectionBar,
  TableOptions,
  usePhone,
  useTableSettings,
} from '../../ui/table.js'
import { isoDay, periods } from '../audit/words.js'
import { type Mail, type MailFilter, type MailPage, readMail, resend } from './api.js'
import css from './email.module.css'
import { failedFirst, MAIL_STATUS, templateWords } from './words.js'

type Range = NonNullable<Parameters<typeof DateRangeInput>[0]['value']>

const personOf = (mail: Mail): string => mail.to?.displayName ?? mail.to?.email ?? 'Unknown person'

const COLUMNS: readonly DataColumn<Mail>[] = [
  {
    key: 'created',
    label: 'Time',
    width: pixel(96),
    locked: true,
    cell: (mail) => <When at={mail.sentAt ?? mail.createdAt} />,
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(132),
    locked: true,
    cell: (mail) => <StatusText status={MAIL_STATUS[mail.status]} />,
  },
  {
    key: 'to',
    label: 'To',
    width: proportional(1, { minWidth: 180 }),
    locked: true,
    cell: (mail) => (
      <span className="truncate" title={mail.to?.email}>
        {personOf(mail)}
      </span>
    ),
  },
  {
    key: 'template',
    label: 'Email',
    width: proportional(1, { minWidth: 160 }),
    cell: (mail) => templateWords(mail.template).name,
  },
  {
    key: 'request',
    label: 'Request',
    width: pixel(104),
    cell: (mail) =>
      mail.request === undefined ? (
        <None label="No request" />
      ) : (
        <Link href={to.request(mail.request.number)}>
          <span className="tnum">{mail.request.number}</span>
        </Link>
      ),
  },
  {
    key: 'form',
    label: 'Form',
    width: proportional(1, { minWidth: 140 }),
    hidden: true,
    cell: (mail) => mail.request?.flowTitle ?? <None label="No form" />,
  },
  {
    key: 'attempts',
    label: 'Attempts',
    width: pixel(84),
    align: 'end',
    cell: (mail) => <span className="tnum">{mail.attempts}</span>,
  },
  {
    key: 'error',
    label: 'Error',
    width: proportional(1.6, { minWidth: 200 }),
    cell: (mail) =>
      mail.lastError === undefined ? (
        <None />
      ) : (
        <span className="truncate" title={mail.lastError}>
          {mail.lastError}
        </span>
      ),
  },
]

export function Delivery(): ReactNode {
  const [search, change] = useSearch()
  const phone = usePhone()
  const now = useNow()
  const toast = useToast()
  const { session } = useSession()
  const forms = useForms()
  const templates = useQuery(['email', 'templates'], listMailTemplates, { staleMs: 600_000 })
  const settings = useTableSettings('email', COLUMNS)
  const filter = useMemo<MailFilter>(
    () => ({
      status: search.get('status') ?? '',
      template: search.get('template') ?? '',
      form: search.get('form') ?? '',
      q: search.get('q') ?? '',
      from: search.get('from') ?? '',
      to: search.get('to') ?? '',
    }),
    [search]
  )
  const name = JSON.stringify(filter)
  // The failed ones have a read of their own, so an old one is not lost behind a page of new ones.
  const list = useQuery(['email', 'delivery', name], () => readMail(filter), {
    keep: true,
    pollMs: 30_000,
  })
  const failed = useQuery(
    filter.status === '' ? ['email', 'delivery', 'failed', name] : null,
    () => readMail({ ...filter, status: 'failed' }),
    { keep: true, pollMs: 30_000 }
  )
  const [older, setOlder] = useState<MailPage | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sending, setSending] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another filter begins another list
  useEffect(() => {
    setOlder(undefined)
    setSelected(new Set())
    setProblem(undefined)
  }, [name])

  const rows = useMemo(() => {
    if (list.data === undefined) return undefined
    const all = [...(failed.data?.items ?? []), ...list.data.items, ...(older?.items ?? [])]
    return failedFirst([...new Map(all.map((mail) => [mail.id, mail])).values()])
  }, [list.data, failed.data, older])
  const next = older === undefined ? list.data?.nextBefore : older.nextBefore
  const more = async (): Promise<void> => {
    setLoading(true)
    setProblem(undefined)
    try {
      const page = await readMail(filter, next)
      setOlder({ ...page, items: [...(older?.items ?? []), ...page.items] })
    } catch (error: unknown) {
      setProblem(problemOf(error))
    }
    setLoading(false)
  }

  const chosen = (rows ?? []).filter((mail) => selected.has(mail.id))
  const sendable = chosen.filter((mail) => mail.canResend)
  const send = async (): Promise<void> => {
    setSending(true)
    setProblem(undefined)
    const refused: Mail[] = []
    let reason: Problem | undefined
    for (const mail of sendable) {
      const why = await resend(mail.id)
      if (why === undefined) continue
      refused.push(mail)
      reason = why
    }
    setSending(false)
    setSelected(new Set(refused.map((mail) => mail.id)))
    setProblem(reason)
    const sent = sendable.length - refused.length
    if (sent > 0) toast({ body: `${count(sent, 'email')} queued again` })
    invalidate('email', 'delivery')
  }

  const range =
    filter.from === '' && filter.to === ''
      ? null
      : { start: filter.from || '2000-01-01', end: filter.to || isoDay(now) }
  const narrowed = Object.values(filter).some((value) => value !== '')
  const clear = (): void =>
    change({ status: null, template: null, form: null, q: null, from: null, to: null })
  const counts = list.data?.counts
  const off =
    (session as { readonly features?: { readonly mail?: boolean } }).features?.mail === false

  return (
    <>
      {off ? (
        <Banner
          status="warning"
          container="section"
          title="Email is not set up. No messages are sent."
        />
      ) : null}
      {chosen.length > 0 ? (
        <SelectionBar count={chosen.length} onClear={() => setSelected(new Set())}>
          <Button
            label={
              sendable.length === chosen.length ? 'Send again' : `Send ${sendable.length} again`
            }
            size="sm"
            isDisabled={sendable.length === 0}
            isLoading={sending}
            onClick={() => void send()}
            {...{ 'data-send-again': '' }}
          />
        </SelectionBar>
      ) : (
        <FilterBar
          search={{
            label: 'Search person, address or request',
            value: filter.q,
            onChange: (q) => change({ q }),
          }}
          filters={[
            {
              key: 'status',
              label: 'Status',
              value: filter.status,
              options: Object.values(MAIL_STATUS).map((status) => {
                const held = counts?.[status.key as keyof typeof counts]
                return {
                  value: status.key,
                  label:
                    held === undefined
                      ? status.label
                      : `${status.label} (${held.toLocaleString()})`,
                }
              }),
            },
            {
              key: 'template',
              label: 'Email',
              value: filter.template,
              options: (templates.data ?? []).map((one) => ({
                value: one.effect,
                label: templateWords(one.effect, one.label).name,
              })),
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
          ]}
          onFilter={(key, value) => change({ [key]: value })}
          onClear={clear}
          extraSet={range !== null}
          extra={
            <div className={css.period}>
              <DateRangeInput
                label="Period"
                isLabelHidden={!phone}
                placeholder="Any time"
                size={phone ? 'md' : 'sm'}
                value={range as Range | null}
                max={isoDay(now) as Range['end']}
                onChange={(picked) =>
                  change({ from: picked?.start ?? null, to: picked?.end ?? null })
                }
                presets={periods(now).map((period) => ({
                  label: period.label,
                  getRange: () => period.range as Range,
                }))}
              />
            </div>
          }
          end={<TableOptions settings={settings} columns={COLUMNS} />}
        />
      )}
      {problem === undefined ? null : (
        <div role="alert">
          <Banner status="error" container="section" title={problem.message} />
        </div>
      )}
      <DataTable
        label="Email delivery"
        rows={rows}
        rowKey={(mail) => mail.id}
        rowLabel={(mail) => `${templateWords(mail.template).name} to ${personOf(mail)}`}
        columns={COLUMNS}
        settings={settings}
        href={(mail) => (mail.request === undefined ? to.email() : to.request(mail.request.number))}
        fetching={list.fetching && rows !== undefined}
        problem={list.problem}
        onRetry={() => void list.reload()}
        empty={
          narrowed ? (
            <NoResult what="emails" onClear={clear} />
          ) : (
            <EmptyState
              title="No email"
              description="Each message that a request causes is listed here."
            />
          )
        }
        selected={selected}
        onSelect={setSelected}
        page={1}
        size={rows?.length ?? 0}
        total={rows?.length}
        onPage={() => undefined}
        footer={
          <>
            <span className="tnum">
              {count(rows?.length ?? 0, 'email')}
              {counts === undefined || counts.failed === 0 || filter.status !== ''
                ? ''
                : `, ${counts.failed.toLocaleString()} failed`}
            </span>
            {next === undefined ? null : (
              <span className={css.end}>
                <Button
                  label="Load older"
                  size="sm"
                  variant="ghost"
                  isLoading={loading}
                  onClick={() => void more()}
                />
              </span>
            )}
          </>
        }
        phone={(mail) => ({
          title: personOf(mail),
          fact: <StatusText status={MAIL_STATUS[mail.status]} />,
          detail: (
            <>
              <span>{templateWords(mail.template).name}</span>
              <span className="tnum">{mail.request?.number}</span>
              <When at={mail.sentAt ?? mail.createdAt} />
            </>
          ),
        })}
      />
    </>
  )
}
