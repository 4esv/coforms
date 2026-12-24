// What a selection of requests can do. Each request is one intent of its own
// and the engine answers each (I2); what it refused stays selected with the
// reason. `POST /bulk` takes the place of the loop when the server has it.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { TextArea } from '@astryxdesign/core/TextArea'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import { appendOperation, readInstance } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { changedRequest, INTENT } from '../../lib/intents.js'
import { useSession } from '../../lib/session.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { SelectionBar } from '../../ui/table.js'
import { isOpen } from './columns.js'

type Kind = 'claim' | 'reassign' | 'cancel'

export function BulkActions(props: {
  readonly rows: readonly RequestRow[]
  readonly onDone: (stay: ReadonlySet<string>) => void
}): ReactNode {
  const { rows } = props
  const session = useSession()
  const toast = useToast()
  const [asking, setAsking] = useState<Kind | undefined>(undefined)
  const [person, setPerson] = useState<string | undefined>(undefined)
  const [reason, setReason] = useState('')
  const [refused, setRefused] = useState<readonly { row: RequestRow; problem: Problem }[]>([])
  const open = rows.filter(isOpen)
  const free = open.filter((row) => row.holder === undefined)
  const reassignable = open.filter((row) => session.can('task.reassign', row.flowSlug))
  const cancellable = open.filter((row) => session.can('instance.cancel', row.flowSlug))

  const run = async (kind: Kind, over: readonly RequestRow[], done: string): Promise<undefined> => {
    const failed: { row: RequestRow; problem: Problem }[] = []
    for (const row of over) {
      try {
        const { version } = await readInstance(row.id)
        await appendOperation({
          id: crypto.randomUUID(),
          type:
            kind === 'claim'
              ? INTENT.claimed
              : kind === 'cancel'
                ? INTENT.cancelled
                : INTENT.reassigned,
          at: Date.now(),
          actor: session.me.id,
          payload:
            kind === 'claim'
              ? { instanceId: row.id, expectedVersion: version }
              : kind === 'cancel'
                ? { instanceId: row.id, version, reason }
                : { instanceId: row.id, version, to: person, reason },
        })
      } catch (error: unknown) {
        failed.push({ row, problem: problemOf(error) })
      }
    }
    changedRequest()
    setReason('')
    setPerson(undefined)
    setRefused(failed)
    props.onDone(new Set(failed.map((entry) => entry.row.id)))
    const stood = over.length - failed.length
    if (stood > 0) toast({ body: `${count(stood, 'request')} ${done}` })
    return undefined
  }
  /** Say what an action leaves out, before it runs. */
  const partly = (part: readonly RequestRow[], can: string): string | undefined =>
    part.length === rows.length
      ? undefined
      : `${part.length} of ${rows.length} can be ${can}. The others are closed or not yours to change.`
  const reasonField = (
    <TextArea label="Reason" isRequired rows={3} value={reason} onChange={setReason} />
  )
  return (
    <>
      <SelectionBar count={rows.length} onClear={() => props.onDone(new Set())}>
        <Button
          label="Claim"
          size="sm"
          variant="ghost"
          isDisabled={free.length === 0}
          clickAction={() => run('claim', free, 'claimed')}
        />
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
        open={asking === 'reassign'}
        title={`Reassign ${count(reassignable.length, 'request')}`}
        description={partly(reassignable, 'reassigned')}
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Reassign',
          disabled: person === undefined || reason.trim() === '',
          onAction: () => run('reassign', reassignable, 'reassigned'),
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
          disabled: reason.trim() === '',
          onAction: () => run('cancel', cancellable, 'cancelled'),
        }}
      >
        {reasonField}
      </ActionDialog>
    </>
  )
}
