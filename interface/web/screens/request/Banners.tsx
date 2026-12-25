// What the reader must know before the form: why it stands where it stands.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import type { ReactNode } from 'react'
import type { InstanceView, TimelineEntry } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { forWhom } from '../../lib/away.js'
import { list } from '../../lib/conditions.js'
import { type Act, INTENT } from '../../lib/intents.js'
import { partNames } from '../../lib/parts.js'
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
  /** Who finished each step last. */
  readonly acts: ReadonlyMap<string, TimelineEntry>
  /** The newest return for changes. */
  readonly back: TimelineEntry | undefined
  readonly form: RequestRow | undefined
  /** Name a person for the open step. */
  readonly onAssign: () => void
}): ReactNode {
  const { view, act, revisions } = props
  const { me, can } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const phone = usePhone()
  const who = (id: string): string => (id === me.id ? 'you' : nameOf(id, view.names))
  const inPlace = (id: string | undefined): string =>
    forWhom(id === undefined ? undefined : who(id))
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
        title={`${words}${ended.by === undefined ? '' : ` by ${who(ended.by)}${inPlace(ended.standsFor)}`}, ${exactTime(ended.at)}`}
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
  // An administrator who may give rights away gives this one to themselves in the same step.
  const assigns = view.canReassign || (props.form !== undefined && can('org.grants'))
  if (status.queue !== undefined) {
    // One part of a step can have too few people while the others go on (WF-6, I10).
    const short = (step?.parts ?? []).filter((part) => part.unroutable === true)
    banners.push(
      <Banner
        key="nobody"
        container="section"
        status="error"
        title={
          short.length === 0
            ? 'Nobody is assigned'
            : `Too few people are assigned to ${partNames(short)}`
        }
        description={
          !assigns
            ? 'The owner of the form was told by email and can assign it.'
            : short.length === 0
              ? `${stepName(view, status.currentStep ?? '')} waits until a person is assigned to it.`
              : `${stepName(view, status.currentStep ?? '')} waits until a person is assigned. The other parts can go on.`
        }
        {...(assigns
          ? {
              endContent: (
                <Button
                  label={view.canReassign ? 'Assign' : 'Give me access and assign'}
                  size="sm"
                  variant="primary"
                  data-assign=""
                  onClick={props.onAssign}
                />
              ),
            }
          : {})}
      />
    )
  }
  const returned = props.back
  if (step?.state === 'sent-back' && step.comment !== undefined) {
    banners.push(
      <Banner
        key="returned"
        container="section"
        status="warning"
        title={
          returned?.actor === undefined
            ? 'Returned for changes'
            : `${sentenceStart(who(returned.actor))} returned this for changes${inPlace(returned.standsFor)}, ${exactTime(returned.at)}`
        }
        description={step.comment}
      />
    )
  }
  // "Approved with conditions" binds whoever reads it, so the conditions stand on the page (ADR 0021).
  for (const [key, act] of props.acts) {
    if (act.comment === undefined || !(act.outcome ?? '').includes('condition')) continue
    banners.push(
      <Banner
        key={`conditions ${key}`}
        container="section"
        status="info"
        title={`${act.actor === undefined ? 'Approved' : `${sentenceStart(who(act.actor))} approved this`}${inPlace(act.standsFor)} with conditions`}
        description={act.comment}
        data-conditions={key}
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
  return banners.slice(0, 3)
}

const sentenceStart = (name: string): string => (name === 'you' ? 'You' : name)
