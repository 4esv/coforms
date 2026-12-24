// What else the read lets the reader do with a request (WF-4, WF-5, AS-3):
// each an entry of the menu that opens a dialog with its reason. The read says
// what may be offered; the engine still decides each (A9).

import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { TextArea } from '@astryxdesign/core/TextArea'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView } from '../../../client/client.js'
import { type Act, INTENT } from '../../lib/intents.js'
import { navigate } from '../../lib/router.js'
import { usePeople } from '../../lib/session.js'
import { exactTime } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { useNow } from '../../ui/status.js'
import { stepName } from './names.js'

type Asking = 'reassign' | 'withdraw' | 'cancel' | 'take-over'

export function RequestActions(props: {
  readonly view: InstanceView
  readonly number: string
  readonly act: Act['act']
  /** The form again with these answers, for the person who asked. */
  readonly again: string | undefined
}): ReactNode {
  const { view, number, act, again } = props
  const { nameOf } = usePeople()
  const toast = useToast()
  const now = useNow()
  const [asking, setAsking] = useState<Asking | undefined>(undefined)
  const [reason, setReason] = useState('')
  const [person, setPerson] = useState<string | undefined>(undefined)
  const step = view.status.currentStep
  const open = step !== undefined && view.status.state !== 'draft'
  const name = stepName(view, step ?? '')
  const group = groupOf(view.tracker.find((entry) => entry.key === step))
  const ask = (next: Asking): void => {
    setReason('')
    setPerson(undefined)
    setAsking(next)
  }
  const close = (): void => setAsking(undefined)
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
                (refused) => toast({ body: refused?.message ?? `${name} is free to claim` })
              )
            },
          },
        ]
      : []),
    ...(view.canReassign && open ? [{ label: 'Reassign…', onClick: () => ask('reassign') }] : []),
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
    if (refused === undefined) toast({ body: text })
  }
  return (
    <>
      <MoreMenu label="More actions" alignment="end" items={items} data-more="" />
      <ActionDialog
        open={asking === 'reassign'}
        title={`Reassign ${name}`}
        description={
          view.status.holder === undefined
            ? 'Only the person you choose can act on this step then. They are told by email.'
            : `${nameOf(view.status.holder, view.names)} has it now. The person you choose is told by email.`
        }
        onClose={close}
        action={{
          label: 'Reassign',
          disabled: person === undefined || reason.trim() === '',
          onAction: async () => {
            const refused = await act({
              type: INTENT.reassigned,
              payload: { version: view.version, to: person, reason: reason.trim() },
            })
            said(`${number} is assigned to ${nameOf(person, view.names)}`)(refused)
            return refused
          },
        }}
      >
        <PersonField
          label="Assign to"
          isRequired
          value={person}
          onChange={setPerson}
          {...(view.status.holder === undefined ? {} : { without: [view.status.holder] })}
        />
        {field(true, { 'data-reassign-reason': '' })}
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
