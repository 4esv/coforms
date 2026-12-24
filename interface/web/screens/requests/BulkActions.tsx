// What a selection of requests can do. The server answers each request on its
// own (POST /bulk, I2); what it refused stays selected with the reason.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { TextArea } from '@astryxdesign/core/TextArea'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import {
  appendOperation,
  applyBulk,
  type BulkIntent,
  readInstance,
} from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { Problem, problemOf, sentence } from '../../lib/errors.js'
import { changedRequest, INTENT } from '../../lib/intents.js'
import { useSession } from '../../lib/session.js'
import { operationId, operationTime } from '../../lib/sources.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { SelectionBar } from '../../ui/table.js'
import { isOpen } from './columns.js'

type Kind = 'approve' | 'remind' | 'reassign' | 'cancel'

/** Why one request of many did not change, in words for the person who asked. */
function refusedAs(status: number, reason: string | undefined): Problem {
  const words =
    status === 404
      ? 'You do not have access to it.'
      : reason === undefined || /is not an assignee|has already decided/.test(reason)
        ? 'It is not assigned to you.'
        : /open the request/.test(reason)
          ? 'This step asks for more than an approval. Open the request.'
          : sentence(reason)
  return new Problem(status === 403 ? 'no-access' : 'refused', words, {}, status)
}

export function BulkActions(props: {
  readonly rows: readonly RequestRow[]
  readonly onDone: (stay: ReadonlySet<string>) => void
}): ReactNode {
  const { rows } = props
  const session = useSession()
  const toast = useToast()
  const [asking, setAsking] = useState<Kind | undefined>(undefined)
  const [person, setPerson] = useState<string | undefined>(undefined)
  const [words, setWords] = useState('')
  const [refused, setRefused] = useState<readonly { row: RequestRow; problem: Problem }[]>([])
  const open = rows.filter(isOpen)
  const free = open.filter((row) => row.holder === undefined)
  const reassignable = open.filter((row) => session.can('task.reassign', row.flowSlug))
  const cancellable = open.filter((row) => session.can('instance.cancel', row.flowSlug))

  const finish = (
    stood: number,
    failed: readonly { row: RequestRow; problem: Problem }[],
    done: string
  ): undefined => {
    changedRequest()
    setWords('')
    setPerson(undefined)
    setRefused(failed)
    props.onDone(new Set(failed.map((entry) => entry.row.id)))
    if (stood > 0) toast({ body: `${count(stood, 'request')} ${done}` })
    return undefined
  }
  /** One call for all of them: the server answers each and says why it refused one. */
  const run = async (
    intent: BulkIntent,
    over: readonly RequestRow[],
    done: string
  ): Promise<Problem | undefined> => {
    try {
      const answer = await applyBulk({
        id: operationId(),
        requests: over.map((row) => row.id),
        intent,
      })
      const failed = answer.results.flatMap((result, index) => {
        const row = over[index]
        return result.ok || row === undefined
          ? []
          : [{ row, problem: refusedAs(result.status, result.error) }]
      })
      return finish(answer.applied, failed, done)
    } catch (error: unknown) {
      return problemOf(error)
    }
  }
  /** A cancel is not a bulk action of the server, so each is an intent of its own. */
  const cancelAll = async (): Promise<undefined> => {
    const failed: { row: RequestRow; problem: Problem }[] = []
    for (const row of cancellable) {
      try {
        const { version } = await readInstance(row.id)
        await appendOperation({
          id: operationId(),
          type: INTENT.cancelled,
          at: operationTime(),
          actor: session.me.id,
          payload: { instanceId: row.id, version, reason: words },
        })
      } catch (error: unknown) {
        failed.push({ row, problem: problemOf(error) })
      }
    }
    return finish(cancellable.length - failed.length, failed, 'cancelled')
  }
  const comment = words.trim() === '' ? {} : { comment: words.trim() }
  /** Say what an action leaves out, before it runs. */
  const partly = (part: readonly RequestRow[], can: string): string | undefined =>
    part.length === rows.length
      ? undefined
      : `${part.length} of ${rows.length} can be ${can}. The others are closed or not yours to change.`
  const reasonField = (
    <TextArea label="Reason" isRequired rows={3} value={words} onChange={setWords} />
  )
  return (
    <>
      <SelectionBar count={rows.length} onClear={() => props.onDone(new Set())}>
        <Button
          label="Claim"
          size="sm"
          variant="ghost"
          isDisabled={free.length === 0}
          clickAction={async () => {
            const problem = await run({ type: 'claim' }, free, 'claimed')
            if (problem !== undefined) toast({ body: problem.message })
          }}
        />
        <Button
          label="Approve"
          size="sm"
          variant="ghost"
          isDisabled={open.length === 0}
          onClick={() => setAsking('approve')}
        />
        {reassignable.length === 0 ? null : (
          <Button label="Remind" size="sm" variant="ghost" onClick={() => setAsking('remind')} />
        )}
        {reassignable.length === 0 ? null : (
          <Button
            label="Reassign"
            size="sm"
            variant="ghost"
            onClick={() => setAsking('reassign')}
          />
        )}
        {cancellable.length === 0 ? null : (
          <Button
            label="Cancel requests"
            size="sm"
            variant="ghost"
            onClick={() => setAsking('cancel')}
          />
        )}
      </SelectionBar>
      {refused.length === 0 ? null : (
        <Banner
          status="error"
          container="section"
          title={`${count(refused.length, 'request')} did not change`}
          isDismissable
          onDismiss={() => setRefused([])}
          collapsible={{ defaultIsOpen: true }}
        >
          <ul>
            {refused.map(({ row, problem }) => (
              <li key={row.id}>{`${row.number}: ${problem.message}`}</li>
            ))}
          </ul>
        </Banner>
      )}
      <ActionDialog
        open={asking === 'approve'}
        title={`Approve ${count(open.length, 'request')}`}
        description={
          partly(open, 'approved') ??
          'A request with fields to fill in is not approved here. Open it to answer them.'
        }
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Approve',
          onAction: () => run({ type: 'approve', ...comment }, open, 'approved'),
        }}
      >
        <TextArea label="Comment" isOptional rows={3} value={words} onChange={setWords} />
      </ActionDialog>
      <ActionDialog
        open={asking === 'remind'}
        title={`Remind the assignees of ${count(reassignable.length, 'request')}`}
        description={partly(reassignable, 'reminded')}
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Send reminders',
          onAction: () => run({ type: 'remind', ...comment }, reassignable, 'reminded'),
        }}
      >
        <TextArea label="Message" isOptional rows={3} value={words} onChange={setWords} />
      </ActionDialog>
      <ActionDialog
        open={asking === 'reassign'}
        title={`Reassign ${count(reassignable.length, 'request')}`}
        description={partly(reassignable, 'reassigned')}
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Reassign',
          disabled: person === undefined || words.trim() === '',
          onAction: () =>
            run(
              { type: 'reassign', to: person ?? '', reason: words.trim() },
              reassignable,
              'reassigned'
            ),
        }}
      >
        <PersonField label="Assign to" isRequired value={person} onChange={setPerson} />
        {reasonField}
      </ActionDialog>
      <ActionDialog
        open={asking === 'cancel'}
        title={`Cancel ${count(cancellable.length, 'request')}`}
        description={partly(cancellable, 'cancelled') ?? 'They leave every inbox.'}
        onClose={() => setAsking(undefined)}
        cancelLabel="Keep them"
        action={{
          label: 'Cancel requests',
          destructive: true,
          disabled: words.trim() === '',
          onAction: cancelAll,
        }}
      >
        {reasonField}
      </ActionDialog>
    </>
  )
}
