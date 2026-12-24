// Issue #290, WF-3, WF-4, WF-5, S10, S11, S13, AS-3, AC-5: what else the read
// lets the reader do. Each is a quiet entry of the menu that opens a dialog
// with its reason; the engine still decides each write (A9).

import { type InstanceView, instancePdfUrl } from '../../client/client.js'
import { showRefusal } from '../controls.js'
import { groupOf, humanize, nameOf, remainingLabel } from '../format.js'
import {
  type ButtonKind,
  button,
  type Child,
  dialog,
  field,
  h,
  icon,
  type MenuItem,
  menu,
} from '../ui.js'
import { currentOf, type Desk, type Facts, type Fail, type Intent } from './desk.js'

const STEP_CLAIMED = 'step.claimed@1'
const STEP_SENT_BACK = 'step.sent-back@1'
const STEP_TAKEN_OVER = 'step.taken-over@1'
const TASK_RELEASED = 'task.released@1'
const TASK_REASSIGNED = 'task.reassigned@1'
const INSTANCE_WITHDRAWN = 'instance.withdrawn@1'
const INSTANCE_CANCELLED = 'instance.cancelled@1'

type Dataset = Readonly<Record<string, string | undefined>>

/** A dialog with its fields and one act; a refusal stays in it (FM-4, A4). */
function actDialog(options: {
  readonly title: string
  readonly note?: string
  readonly fields: readonly Child[]
  readonly label: string
  readonly kind?: ButtonKind
  readonly dataset: Dataset
  /** The first control that still needs an answer. */
  readonly missing: () => HTMLElement | undefined
  readonly post: (fail: Fail) => Promise<boolean>
}): void {
  const status = h('p', { class: 'status error', role: 'status' })
  const body = h(
    'div',
    { class: 'act-dialog' },
    options.note === undefined ? null : h('p', { class: 'muted' }, options.note),
    options.fields,
    status
  )
  void dialog({
    title: options.title,
    body,
    actions: [
      { label: 'Not now', kind: 'quiet' },
      {
        label: options.label,
        kind: options.kind ?? 'primary',
        dataset: options.dataset,
        check: async () => {
          const missing = options.missing()
          if (missing !== undefined) {
            status.textContent = 'This needs an answer.'
            missing.focus()
            return false
          }
          return options.post((error) => showRefusal(status, body, error))
        },
      },
    ],
  })
  body.querySelector<HTMLElement>('select, input, textarea')?.focus()
}

function reasonField(
  label: string,
  required: boolean,
  dataset: Dataset
): { readonly row: HTMLElement; readonly control: HTMLTextAreaElement } {
  const control = h('textarea', { name: 'reason', required, rows: 2, dataset })
  return {
    control,
    row: field({ label: required ? label : `${label} (optional)`, control }),
  }
}

const empty = (control: HTMLTextAreaElement | HTMLSelectElement | HTMLInputElement) =>
  control.value.trim() === '' ? control : undefined

/** Give the step back to an earlier one with a comment (S11, WF-3). */
export function sendBackDialog(desk: Desk, facts: Facts, heldVersion: number | undefined): void {
  const { view } = facts
  const to = h(
    'select',
    { name: 'to', dataset: { sendBackStep: '' } },
    view.previousSteps.map((key) => h('option', { value: key }, humanize(key)))
  )
  const comment = reasonField('What should change?', true, { sendBackComment: '' })
  // Set once a claim of this dialog stood while its send back was refused.
  let version = heldVersion
  actDialog({
    title: 'Send back',
    fields: [field({ label: 'To', control: to }), comment.row],
    label: 'Send back',
    dataset: { sendBack: '' },
    missing: () => empty(comment.control),
    post: async (fail) => {
      // The dialog may have opened while a claim was on its way (AS-2): what
      // the page reads now says who holds the task.
      const now = (await desk.settled())?.view ?? view
      if (now.version !== view.version) {
        version = now.status.holder === desk.ctx.actor ? now.version : undefined
      }
      const claims = version === undefined
      const sent = version ?? now.version + 1
      return desk.act({
        intents: [
          ...(claims
            ? [{ type: STEP_CLAIMED, payload: { expectedVersion: now.version } }]
            : ([] as readonly Intent[])),
          {
            type: STEP_SENT_BACK,
            payload: { to: to.value, comment: comment.control.value, version: sent },
          },
        ],
        said: () => `Sent back. ${humanize(to.value)} has it again`,
        onward: true,
        fail: (error) => {
          version = sent
          fail(error)
        },
      })
    },
  })
}

/**
 * The takeover of a task that another person holds (S10, AS-3). It stands on
 * the sheet, because it is what this reader came for; the engine measures the
 * idle period.
 */
export function takeover(desk: Desk, view: InstanceView): HTMLElement | null {
  if (!view.canTakeOver) return null
  const remaining =
    view.takeoverAvailableAt === undefined ? 0 : view.takeoverAvailableAt - desk.ctx.now()
  const { row, control } = reasonField('Why do you take it over?', true, { takeoverReason: '' })
  const status = h('p', { class: 'status error', role: 'status' })
  return h(
    'div',
    { class: 'takeover', dataset: { takeoverSection: '' } },
    remaining > 0
      ? h(
          'p',
          { class: 'small muted', dataset: { takeoverWait: '' } },
          `You can take it over if nothing happens for a while: ${remainingLabel(remaining)} left.`
        )
      : null,
    remaining > 0 ? null : row,
    button({
      label: 'Take over',
      disabled: remaining > 0,
      dataset: { takeover: '' },
      onClick: () => {
        const why = control.value.trim()
        if (why === '') {
          status.textContent = 'A takeover needs a reason.'
          control.focus()
          return
        }
        void desk.act({
          intents: [{ type: STEP_TAKEN_OVER, payload: { reason: why, version: view.version } }],
          said: () => `Taken over: ${why}`,
          fail: (error) => showRefusal(status, status, error),
        })
      },
    }),
    status
  )
}

/** A flow owner gives the task to a person, with a reason (WF-5). */
function reassignDialog(desk: Desk, facts: Facts): void {
  const { people, view, names } = facts
  const to =
    people.length === 0
      ? h('input', { type: 'text', name: 'reassign-to', dataset: { reassignTo: '' } })
      : h(
          'select',
          { name: 'reassign-to', dataset: { reassignTo: '' } },
          h('option', { value: '' }, 'Choose a person'),
          people.map((person) => h('option', { value: person.id }, person.displayName))
        )
  const reason = reasonField('Reason', true, { reassignReason: '' })
  actDialog({
    title: `Give the ${humanize(view.status.currentStep ?? 'open').toLowerCase()} step to someone else`,
    fields: [
      field({
        label: 'To',
        control: to,
        ...(people.length === 0 ? { hint: 'A principal id, such as user:ana' } : {}),
      }),
      reason.row,
    ],
    label: 'Reassign',
    dataset: { reassign: '' },
    missing: () => empty(to) ?? empty(reason.control),
    post: (fail) => {
      const target = to.value.trim()
      return desk.act({
        intents: [
          {
            type: TASK_REASSIGNED,
            payload: { version: view.version, to: target, reason: reason.control.value.trim() },
          },
        ],
        said: () => `Reassigned to ${nameOf(target, names)}`,
        fail,
      })
    },
  })
}

/**
 * The starter withdraws, with an optional reason; a holder of
 * `instance.cancel` cancels, with a required one (S13, WF-4, AC-5).
 */
function closeDialog(desk: Desk, facts: Facts, action: 'withdraw' | 'cancel'): void {
  const withdraws = action === 'withdraw'
  const reason = reasonField(
    'Reason',
    !withdraws,
    withdraws ? { withdrawReason: '' } : { cancelReason: '' }
  )
  actDialog({
    title: withdraws ? 'Withdraw this submission?' : 'Cancel this submission?',
    note: 'It leaves every inbox. You can undo it for a while.',
    fields: [reason.row],
    label: withdraws ? 'Withdraw' : 'Cancel it',
    kind: 'danger',
    dataset: withdraws ? { withdraw: '' } : { cancel: '' },
    missing: () => (withdraws ? undefined : empty(reason.control)),
    post: async (fail) => {
      const taken = await desk.act({
        intents: [
          {
            type: withdraws ? INSTANCE_WITHDRAWN : INSTANCE_CANCELLED,
            payload: { reason: reason.control.value, version: facts.view.version },
          },
        ],
        said: () => (withdraws ? 'Withdrawn' : 'Cancelled'),
        fail,
      })
      if (taken) void desk.ctx.sync.store?.forgetDraft(desk.id)
      return taken
    },
  })
}

/** Print, and the menu of everything that is not the decision itself. */
export function headActions(desk: Desk, facts: Facts): HTMLElement {
  const { view } = facts
  const items: MenuItem[] = []
  const entry = (
    open: string,
    label: string,
    onSelect: () => void,
    more: Partial<MenuItem> = {}
  ): void => {
    items.push({ label, onSelect, dataset: { open }, ...more })
  }
  const open = view.status.currentStep !== undefined
  // The holder, or a flow owner, returns the task to the pool (WF-5, AS-2).
  if (open && view.canRelease && groupOf(currentOf(view)) === undefined) {
    entry('release', 'Release it to the others', () => {
      void desk.act({
        intents: [{ type: TASK_RELEASED, payload: { version: view.version } }],
        said: () => 'Released',
        fail: (error) => void desk.render(error instanceof Error ? error.message : undefined),
      })
    })
  }
  if (open && view.canReassign) {
    entry('reassign', 'Give it to someone else', () => reassignDialog(desk, facts))
  }
  if (open && view.canWithdraw) {
    entry('withdraw', 'Withdraw', () => closeDialog(desk, facts, 'withdraw'), { kind: 'danger' })
  }
  if (open && view.canCancel) {
    entry('cancel', 'Cancel the submission', () => closeDialog(desk, facts, 'cancel'), {
      kind: 'danger',
    })
  }
  return h(
    'div',
    { class: 'head-actions' },
    h(
      'a',
      {
        class: 'btn btn-quiet print-pdf',
        href: instancePdfUrl(desk.id),
        target: '_blank',
        rel: 'noopener',
        dataset: { printPdf: '' },
      },
      icon('print'),
      h('span', null, 'Print / PDF')
    ),
    items.length === 0
      ? null
      : menu(
          button({
            label: 'More actions',
            icon: 'more',
            iconOnly: true,
            kind: 'quiet',
            dataset: { more: '' },
          }),
          items
        )
  )
}
