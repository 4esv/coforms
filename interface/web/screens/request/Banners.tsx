// What the reader must know before the form: why it stands where it stands.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import type { ReactNode } from 'react'
import type { InstanceView } from '../../../client/client.js'
import { list } from '../../lib/conditions.js'
import { type Act, INTENT } from '../../lib/intents.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, exactTime, humanize } from '../../lib/words.js'
import { usePhone } from '../../ui/phone.js'
import { useNow } from '../../ui/status.js'
import type { Revision } from './history.js'
import { stepName } from './names.js'
import type { PanelKey } from './RequestView.js'

export function Banners(props: {
  readonly view: InstanceView
  readonly act: Act
  readonly revisions: readonly Revision[]
  readonly labelOf: (field: string) => string
  readonly onShow: (panel: PanelKey) => void
  /** The form again with these answers, for the person who asked. */
  readonly again: string | undefined
}): ReactNode {
  const { view, act, revisions } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const phone = usePhone()
  const who = (id: string): string => (id === me.id ? 'you' : nameOf(id, view.names))
  const banners: ReactNode[] = []
  const { ended, status } = view
  const step = view.tracker.find((entry) => entry.key === status.currentStep)
  if (ended !== undefined) {
    const words = ended.result === 'rejected' ? 'Rejected' : humanize(ended.result)
    banners.push(
      <Banner
        key="ended"
        container="section"
        status={ended.result === 'rejected' ? 'error' : 'info'}
        title={`${words}${ended.by === undefined ? '' : `, decided by ${who(ended.by)}`} at ${stepName(view, ended.step)}, ${exactTime(ended.at)}`}
        {...(ended.comment === undefined ? {} : { description: ended.comment })}
        {...(props.again === undefined || ended.result !== 'rejected'
          ? {}
          : {
              endContent: (
                <Button label="Copy to a new request" size="sm" href={props.again} data-again="" />
              ),
            })}
      />
    )
  }
  if (view.withdrawal !== undefined) {
    const undoable = view.closedBy === me.id && view.undoUntil !== undefined && view.undoUntil > now
    const reason = view.closeReason ?? ''
    banners.push(
      <Banner
        key="closed"
        container="section"
        status="info"
        title={`${view.withdrawal === 'cancelled' ? 'Cancelled' : 'Withdrawn'}${view.closedBy === undefined ? '' : ` by ${who(view.closedBy)}`}${view.closedAt === undefined ? '' : `, ${exactTime(view.closedAt)}`}`}
        {...(reason === '' && !undoable
          ? {}
          : {
              description: [
                reason,
                undoable ? `You can undo this until ${exactTime(view.undoUntil ?? 0)}.` : '',
              ]
                .filter(Boolean)
                .join(' · '),
            })}
        {...(undoable
          ? {
              endContent: (
                <Button
                  label="Undo"
                  size="sm"
                  data-undo=""
                  clickAction={async () => {
                    await act.act({ type: INTENT.reopened, payload: { version: view.version } })
                  }}
                />
              ),
            }
          : {})}
      />
    )
  }
  if (status.queue !== undefined) {
    banners.push(
      <Banner
        key="nobody"
        container="section"
        status="error"
        title={`No assignee for ${stepName(view, status.currentStep ?? 'this step')}`}
        description={
          view.canReassign
            ? 'Choose Reassign under More actions to name a person.'
            : 'The owner of the form was told by email and can assign it.'
        }
      />
    )
  }
  if (step?.state === 'sent-back' && step.comment !== undefined) {
    banners.push(
      <Banner
        key="returned"
        container="section"
        status="warning"
        title="Returned for changes"
        description={step.comment}
      />
    )
  }
  const last = revisions.at(-1)
  if (last !== undefined && view.status.currentStep !== undefined) {
    const readable = new Set(view.fields.map((field) => field.key))
    const names = last.changes
      .filter((change) => readable.has(change.key))
      .map((change) => change.key)
    const shown = names.slice(0, 3).map(props.labelOf)
    const more = names.length - shown.length
    banners.push(
      <Banner
        key="changed"
        container="section"
        status="info"
        title={`${names.length === 0 ? 'No answers changed' : `${count(names.length, 'answer')} changed`} after ${last.returned.by === undefined ? 'the last return' : `${who(last.returned.by)} returned it`}${names.length === 0 || phone ? '' : `: ${list(more > 0 ? [...shown, `${more} more`] : shown)}`}`}
        endContent={
          <Button label="Show changes" size="sm" onClick={() => props.onShow('activity')} />
        }
      />
    )
  }
  return banners.slice(0, 2)
}
