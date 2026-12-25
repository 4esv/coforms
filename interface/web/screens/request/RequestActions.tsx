// What else the read lets the reader do with a request (WF-4, WF-5, AS-3):
// each an entry of the menu that opens a dialog with its reason. The read says
// what may be offered; the engine still decides each (A9).

import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView } from '../../../client/client.js'
import { GRANT, useChange } from '../../data/people.js'
import type { RequestRow } from '../../data/requests.js'
import { type Act, INTENT } from '../../lib/intents.js'
import { partName, waitingParts } from '../../lib/parts.js'
import { navigate } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useToast } from '../../lib/toast.js'
import { exactTime } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { useNow } from '../../ui/status.js'
import { stepName } from './names.js'
import css from './request.module.css'

export type Asking = 'reassign' | 'withdraw' | 'cancel' | 'take-over'

export function RequestActions(props: {
  readonly view: InstanceView
  readonly number: string
  readonly act: Act['act']
  /** The form again with these answers, for the person who asked. */
  readonly again: string | undefined
  /** The row of the request, which names its form. */
  readonly form: RequestRow | undefined
  /** The dialog that is open; a banner opens one too. */
  readonly asking: Asking | undefined
  readonly onAsk: (asking: Asking | undefined) => void
}): ReactNode {
  const { view, number, act, again, asking, onAsk: setAsking } = props
  const { me } = useSession()
  const change = useChange()
  const { nameOf } = usePeople()
  const toast = useToast()
  const now = useNow()
  const [reason, setReason] = useState('')
  const [person, setPerson] = useState<string | undefined>(undefined)
  const [chosen, choosePart] = useState<string | undefined>(undefined)
  const step = view.status.currentStep
  const open = step !== undefined && view.status.state !== 'draft'
  const name = stepName(view, step ?? '')
  const tracked = view.tracker.find((entry) => entry.key === step)
  const group = groupOf(tracked)
  // A person joins one part (WF-6): first the one that has too few people.
  const parts = waitingParts(tracked?.parts)
  const part =
    parts.find(({ key }) => key === chosen) ??
    parts.find(({ unroutable }) => unroutable === true) ??
    parts[0]
  const ask = (next: Asking): void => {
    setReason('')
    setPerson(undefined)
    choosePart(undefined)
    setAsking(next)
  }
  const close = (): void => {
    setReason('')
    setPerson(undefined)
    setAsking(undefined)
  }
  // Nobody is assigned, or the reader opened it from the banner without the right yet.
  const assigns = view.status.queue !== undefined
  const mayNot = !view.canReassign
  const from = view.takeoverAvailableAt ?? 0
  const later = from > now
  const items = [
    ...(view.canTakeOver && open
      ? [
          {
            // The form gives the person who holds a task some time with it (AS-3).
            label: later ? `Take over from ${exactTime(from)}` : 'Take over…',
            isDisabled: later,
            onClick: () => ask('take-over'),
          },
        ]
      : []),
    ...(view.canRelease && open && group === undefined
      ? [
          {
            label: 'Release task',
            onClick: () => {
              void act({ type: INTENT.released, payload: { version: view.version } }).then(
                (refused) =>
                  toast({
                    body: refused?.message ?? `${name} is free to claim`,
                    about: view.instanceId,
                  })
              )
            },
          },
        ]
      : []),
    ...(view.canReassign && open
      ? [{ label: assigns ? 'Assign…' : 'Reassign…', onClick: () => ask('reassign') }]
      : []),
    {
      label: 'Copy link',
      onClick: () => {
        void navigator.clipboard
          .writeText(window.location.href)
          .then(() => toast({ body: 'Link copied' }))
      },
    },
    ...(again === undefined
      ? []
      : [{ label: 'Copy to a new request', onClick: () => navigate(again) }]),
    ...((view.canWithdraw || view.canCancel) && open ? [{ type: 'divider' as const }] : []),
    ...(view.canWithdraw && open
      ? [{ label: 'Withdraw…', variant: 'destructive' as const, onClick: () => ask('withdraw') }]
      : []),
    ...(view.canCancel && open
      ? [
          {
            label: 'Cancel request…',
            variant: 'destructive' as const,
            onClick: () => ask('cancel'),
          },
        ]
      : []),
  ]
  const field = (required: boolean, data: Readonly<Record<string, string>>): ReactNode => (
    <TextArea
      label="Reason"
      isRequired={required}
      isOptional={!required}
      rows={3}
      value={reason}
      onChange={setReason}
      {...data}
    />
  )
  const said = (text: string) => (refused: unknown) => {
    if (refused === undefined) toast({ body: text, about: view.instanceId })
  }
  return (
    <>
      <MoreMenu label="More actions" alignment="end" items={items} data-more="" />
      <ActionDialog
        open={asking === 'reassign'}
        title={assigns ? `Assign ${number}` : `Reassign ${number}`}
        description={
          view.status.holder === undefined
            ? `The person you choose decides on ${part === undefined ? name : `${name}, ${partName(part)}`}. They are told by email.`
            : `${nameOf(view.status.holder, view.names)} has it now. The person you choose is told by email.`
        }
        onClose={close}
        action={{
          label: mayNot ? 'Give me access and assign' : assigns ? 'Assign' : 'Reassign',
          disabled: person === undefined || reason.trim() === '',
          onAction: async () => {
            if (mayNot && props.form !== undefined) {
              // A right of its own on the log, with the reason (I14); the server checks both (A9).
              const kept = await change(GRANT, {
                change: 'added',
                principal: me.id,
                scopes: ['task.reassign'],
                resource: `flow:${props.form.flowSlug}`,
                reason: `To assign ${number}: ${reason.trim()}`,
              })
              if (kept !== undefined) return kept
            }
            const refused = await act({
              type: INTENT.reassigned,
              payload: {
                version: view.version,
                to: person,
                reason: reason.trim(),
                ...(part === undefined ? {} : { part: part.key }),
              },
            })
            said(`${number} is assigned to ${nameOf(person, view.names)}`)(refused)
            return refused
          },
        }}
      >
        {parts.length < 2 ? null : (
          <RadioList
            label="Part"
            value={part?.key ?? ''}
            onChange={choosePart}
            data-reassign-part=""
          >
            {parts.map((one) => (
              <RadioListItem
                key={one.key}
                value={one.key}
                label={partName(one)}
                {...(one.unroutable === true ? { description: 'Too few people' } : {})}
              />
            ))}
          </RadioList>
        )}
        <PersonField
          label="Assign to"
          isRequired
          value={person}
          onChange={setPerson}
          {...(view.status.holder === undefined ? {} : { without: [view.status.holder] })}
        />
        {field(true, { 'data-reassign-reason': '' })}
        {mayNot ? (
          <p className={css.quiet} data-gives-access="">
            {`You also get the right to reassign requests of ${props.form?.flowTitle ?? 'this form'}. The audit log keeps both. You can remove it under Roles and access.`}
          </p>
        ) : null}
      </ActionDialog>
      <ActionDialog
        open={asking === 'take-over'}
        title={`Take over ${name}`}
        {...(view.status.holder === undefined
          ? {}
          : { description: `${nameOf(view.status.holder, view.names)} has it now and is told.` })}
        onClose={close}
        action={{
          label: 'Take over',
          disabled: reason.trim() === '',
          onAction: async () => {
            const refused = await act({
              type: INTENT.takenOver,
              payload: { reason: reason.trim(), version: view.version },
            })
            said(`${number} is assigned to you`)(refused)
            return refused
          },
        }}
      >
        {field(true, { 'data-takeover-reason': '' })}
      </ActionDialog>
      <ActionDialog
        open={asking === 'withdraw' || asking === 'cancel'}
        title={asking === 'withdraw' ? `Withdraw ${number}` : `Cancel ${number}`}
        description={
          asking === 'withdraw'
            ? 'Nobody can decide on it any more, and it leaves every inbox. You can undo this afterwards.'
            : 'The request ends without a decision, and who has it now is told by email. You can undo this afterwards.'
        }
        cancelLabel="Keep request"
        onClose={close}
        action={{
          label: asking === 'withdraw' ? 'Withdraw request' : 'Cancel request',
          destructive: true,
          disabled: asking === 'cancel' && reason.trim() === '',
          onAction: async () => {
            const refused = await act({
              type: asking === 'withdraw' ? INTENT.withdrawn : INTENT.cancelled,
              payload: { reason: reason.trim(), version: view.version },
            })
            said(`${number} was ${asking === 'withdraw' ? 'withdrawn' : 'cancelled'}`)(refused)
            return refused
          },
        }}
      >
        {field(
          asking === 'cancel',
          asking === 'withdraw' ? { 'data-withdraw-reason': '' } : { 'data-cancel-reason': '' }
        )}
      </ActionDialog>
    </>
  )
}
