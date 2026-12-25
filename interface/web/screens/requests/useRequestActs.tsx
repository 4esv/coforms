// The actions on requests from the list: on the selected ones, and on one from
// the menu of its row. Each says first what it can do, runs as one call that
// the server answers request by request (POST /bulk, I2), and then shows which
// requests it did not change and why.

import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Link } from '@astryxdesign/core/Link'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useCallback, useState } from 'react'
import {
  appendOperation,
  applyBulk,
  type BulkIntent,
  readFlow,
  readInstance,
} from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf, sentence } from '../../lib/errors.js'
import { changedRequest, INTENT } from '../../lib/intents.js'
import { readOnce, useQuery } from '../../lib/query.js'
import { useSession } from '../../lib/session.js'
import { operationId, operationTime } from '../../lib/sources.js'
import { useToast } from '../../lib/toast.js'
import { count } from '../../lib/words.js'
import { ActionDialog, SideSheet } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { InsetFrame } from '../../ui/inset.js'
import { usePhone } from '../../ui/table.js'
import { placeOf, stepOf } from './columns.js'
import { type ActKind, askOf, doneWord, type Plan, planOf, planWords, resultWords } from './plan.js'
import css from './requests.module.css'

interface Refused {
  readonly row: RequestRow
  readonly reason: string
}

/** Why one request of many did not change, in words for the person who asked. */
function reasonWords(status: number, reason: string | undefined): string {
  if (status === 404) return 'You do not have access to it.'
  if (reason === undefined || /is not an assignee|has already decided/.test(reason)) {
    return 'It is not assigned to you.'
  }
  if (/has no answer approve/.test(reason)) return 'This step asks for another decision.'
  if (/open the request/.test(reason)) return 'This step asks for more than an approval.'
  if (/changed after you read/.test(reason)) return 'It changed since you read the list.'
  if (/waits for nobody/.test(reason)) return 'It is closed.'
  if (/reminded|once in/.test(reason)) return 'A reminder went out in the last 4 hours.'
  if (/is required/.test(reason)) return 'It needs an answer first.'
  return sentence(reason)
}

const formKey = (row: RequestRow): string => `${row.flowSlug}@${row.version}`

export interface RequestActs {
  /** What an action could do with these rows now. */
  readonly plan: (kind: ActKind, rows: readonly RequestRow[]) => Plan
  /** Start an action: it asks what it needs, or runs. */
  readonly start: (kind: ActKind, rows: readonly RequestRow[]) => void
  /** The dialogs; they stand once in the page. */
  readonly dialogs: ReactNode
}

export function useRequestActs(options: {
  /** The rows that somebody may act on: their forms are read ahead. */
  readonly near: readonly RequestRow[]
  /** The position that the list answered: a request that moved since is refused, not overwritten. */
  readonly seq: number | undefined
  /** It ran: these requests did not change. */
  readonly onDone: (refused: ReadonlySet<string>) => void
}): RequestActs {
  const { near, seq, onDone } = options
  const { me, can } = useSession()
  const toast = useToast()
  const phone = usePhone()
  const [asking, setAsking] = useState<{ kind: ActKind; rows: readonly RequestRow[] } | undefined>(
    undefined
  )
  const [person, setPerson] = useState<string | undefined>(undefined)
  const [words, setWords] = useState('')
  const [result, setResult] = useState<
    { kind: ActKind; stood: number; refused: readonly Refused[] } | undefined
  >(undefined)

  const wanted = [...new Map(near.map((row) => [formKey(row), row])).values()]
  const forms = useQuery(
    wanted.length === 0 ? null : ['forms', 'asked', wanted.map(formKey).sort().join(' ')],
    async () =>
      new Map(
        await Promise.all(
          wanted.map(async (row) => {
            const read = (): ReturnType<typeof readFlow> => readFlow(row.flowSlug, row.version)
            // A form that the reader may not read is left to the server.
            const form = await readOnce(['forms', 'version', formKey(row)], read).catch(
              () => undefined
            )
            return [formKey(row), form?.definition] as const
          })
        )
      ),
    { staleMs: 300_000, keep: true }
  ).data
  const plan = useCallback(
    (kind: ActKind, rows: readonly RequestRow[]) =>
      planOf(kind, rows, {
        me: me.id,
        can,
        ask: (row) => askOf(forms?.get(formKey(row)), row.currentStep),
      }),
    [me.id, can, forms]
  )

  const finish = (kind: ActKind, stood: number, refused: readonly Refused[]): undefined => {
    changedRequest()
    setWords('')
    setPerson(undefined)
    onDone(new Set(refused.map((entry) => entry.row.id)))
    if (refused.length > 0) setResult({ kind, stood, refused })
    else toast({ body: `${count(stood, 'request')} ${doneWord(kind)}` })
    return undefined
  }
  const left = (rest: Plan): readonly Refused[] =>
    rest.left.map(({ row, reason }) => ({
      row,
      reason:
        reason === 'no-approval'
          ? `${stepOf(row) ?? 'The step'} has no approval. Open the request to decide.`
          : LEFT[reason],
    }))
  /** One call for all of them: the server answers each and says why it refused one. */
  const run = async (
    kind: Exclude<ActKind, 'cancel'>,
    intent: BulkIntent,
    over: Plan
  ): Promise<Problem | undefined> => {
    try {
      const answer = await applyBulk({
        id: operationId(),
        requests: over.can.map((row) => row.id),
        intent,
        ...(seq === undefined ? {} : { seq }),
      })
      const refused = answer.results.flatMap((entry, index) => {
        const row = over.can[index]
        return entry.ok || row === undefined
          ? []
          : [{ row, reason: reasonWords(entry.status, entry.errors?.[0]?.message ?? entry.error) }]
      })
      return finish(kind, answer.applied, [...refused, ...left(over)])
    } catch (error: unknown) {
      return problemOf(error)
    }
  }
  /** A cancel is not a bulk action of the server, so each is an intent of its own. */
  const cancel = async (over: Plan): Promise<undefined> => {
    const refused: Refused[] = [...left(over)]
    let stood = 0
    for (const row of over.can) {
      try {
        const { version } = await readInstance(row.id)
        await appendOperation({
          id: operationId(),
          type: INTENT.cancelled,
          at: operationTime(),
          actor: me.id,
          payload: { instanceId: row.id, version, reason: words.trim() },
        })
        stood += 1
      } catch (error: unknown) {
        refused.push({ row, reason: problemOf(error).message })
      }
    }
    return finish('cancel', stood, refused)
  }

  const start = (kind: ActKind, rows: readonly RequestRow[]): void => {
    if (kind !== 'claim' && kind !== 'release') {
      setWords('')
      setPerson(undefined)
      setAsking({ kind, rows })
      return
    }
    void run(kind, { type: kind }, plan(kind, rows)).then((problem) => {
      if (problem !== undefined) toast({ body: problem.message })
    })
  }

  const now = asking === undefined ? undefined : plan(asking.kind, asking.rows)
  const only = asking?.rows.length === 1 ? asking.rows[0] : undefined
  const what = (plan: Plan): string => only?.number ?? count(plan.can.length, 'request')
  const close = (): void => setAsking(undefined)
  const comment = words.trim() === '' ? {} : { comment: words.trim() }
  const reason = <TextArea label="Reason" isRequired rows={3} value={words} onChange={setWords} />
  const names = <Subjects rows={now?.can ?? []} />

  const dialogs = (
    <>
      {asking === undefined || now === undefined ? null : asking.kind === 'approve' ? (
        <ActionDialog
          open
          title={`Approve ${what(now)}`}
          description={
            planWords('approve', now) ??
            (only === undefined
              ? 'Each goes to its next step. The requesters see your comment.'
              : 'It goes to its next step. The requester sees your comment.')
          }
          onClose={close}
          action={{
            label: `Approve ${what(now)}`,
            disabled: now.can.length === 0,
            onAction: () => run('approve', { type: 'approve', ...comment }, now),
          }}
        >
          {names}
          <TextArea label="Comment" isOptional rows={3} value={words} onChange={setWords} />
        </ActionDialog>
      ) : asking.kind === 'remind' ? (
        <ActionDialog
          open
          title={`Send a reminder about ${what(now)}`}
          description={
            planWords('remind', now) ??
            'Everyone who the open step waits for gets an email and a notification.'
          }
          onClose={close}
          action={{
            label: now.can.length === 1 ? 'Send reminder' : `Send ${now.can.length} reminders`,
            disabled: now.can.length === 0,
            onAction: () => run('remind', { type: 'remind', ...comment }, now),
          }}
        >
          <TextArea label="Message" isOptional rows={3} value={words} onChange={setWords} />
        </ActionDialog>
      ) : asking.kind === 'reassign' ? (
        <ActionDialog
          open
          title={`Reassign ${what(now)}`}
          description={
            planWords('reassign', now) ??
            'The person gets the open step and an email with your reason.'
          }
          onClose={close}
          action={{
            label: `Reassign ${what(now)}`,
            disabled: person === undefined || words.trim() === '' || now.can.length === 0,
            onAction: () =>
              run('reassign', { type: 'reassign', to: person ?? '', reason: words.trim() }, now),
          }}
        >
          <PersonField
            label="Assign to"
            isRequired
            value={person}
            onChange={setPerson}
            without={only?.holder === undefined ? [] : [only.holder.id]}
          />
          {reason}
        </ActionDialog>
      ) : (
        <ActionDialog
          open
          title={`Cancel ${what(now)}`}
          description={
            planWords('cancel', now) ??
            (only === undefined
              ? 'They leave every inbox, and the requesters get your reason.'
              : 'It leaves every inbox, and the requester gets your reason.')
          }
          onClose={close}
          cancelLabel="Go back"
          action={{
            label: `Cancel ${what(now)}`,
            destructive: true,
            disabled: words.trim() === '' || now.can.length === 0,
            onAction: () => cancel(now),
          }}
        >
          {names}
          {reason}
        </ActionDialog>
      )}
      {result === undefined ? null : phone ? (
        <SideSheet
          open
          title={resultWords(result.kind, result.stood, result.refused.length)}
          onClose={() => setResult(undefined)}
        >
          <h2 className={css.resultTitle}>
            {resultWords(result.kind, result.stood, result.refused.length)}
          </h2>
          <RefusedTable refused={result.refused} />
        </SideSheet>
      ) : (
        <Dialog
          isOpen
          onOpenChange={(next) => !next && setResult(undefined)}
          width={640}
          padding={5}
        >
          <DialogHeader
            title={resultWords(result.kind, result.stood, result.refused.length)}
            onOpenChange={(next) => !next && setResult(undefined)}
          />
          <RefusedTable refused={result.refused} />
          <div className={css.resultEnd}>
            <Button label="Close" onClick={() => setResult(undefined)} />
          </div>
        </Dialog>
      )}
    </>
  )
  return { plan, start, dialogs }
}

const LEFT = {
  closed: 'It is closed.',
  'not-mine': 'It is not assigned to you.',
  claimed: 'Somebody has claimed it.',
  'not-held': 'You have not claimed it.',
  'no-approval': 'This step asks for another decision.',
  'needs-answer': 'It needs an answer first.',
  'two-parts': 'You are in two parts of it. Open it and decide on each.',
  'no-right': 'You may not change it.',
} as const

/** Which requests an action is about, when they are few enough to read. */
function Subjects({ rows }: { readonly rows: readonly RequestRow[] }): ReactNode {
  const phone = usePhone()
  if (rows.length === 0) return null
  const shown = rows.slice(0, rows.length > 6 ? 5 : 6)
  return (
    <ul className={css.about}>
      {shown.map((row) => (
        <li key={row.id}>
          {phone ? null : <span className="tnum">{row.number}</span>}
          <span className="truncate" title={row.subject}>
            {row.subject}
          </span>
          {row.currentStep === undefined ? null : (
            <span className={css.quiet}>
              {phone ? `${row.number} · ${placeOf(row)}` : placeOf(row)}
            </span>
          )}
        </li>
      ))}
      {rows.length > shown.length ? (
        <li className={css.quiet}>{`and ${rows.length - shown.length} more`}</li>
      ) : null}
    </ul>
  )
}

function RefusedTable({ refused }: { readonly refused: readonly Refused[] }): ReactNode {
  return (
    <div className={css.refusedBox}>
      <InsetFrame lines>
        <table data-refused={refused.length}>
          <thead>
            <tr>
              <th scope="col">Number</th>
              <th scope="col">Subject</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {refused.map(({ row, reason }) => (
              <tr key={row.id}>
                <td className="tnum">
                  <Link href={to.request(row.id)}>{row.number}</Link>
                </td>
                <td>{row.subject}</td>
                <td>{reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </InsetFrame>
    </div>
  )
}
